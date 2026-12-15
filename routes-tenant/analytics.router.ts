import express from 'express';
import WebsiteEvent from '../library/models/tenancy/websiteEvent.model.js';
import WebsiteVisitor from '../library/models/tenancy/websiteVisitor.model.js';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { tenantPermissions } from '../library/functions/tenantPermissions.function.js';

/**
 * /tenant/api/p/:projectId/analytics — a website project's reports
 * (docs/multi-tenancy WO-19), over the events /public/track.js collects.
 * Inside the project's scope, so every aggregate only sees its events.
 *
 *   GET /summary?from&to          page views, visitors, sessions, pages per session, bounce rate, average visit — and the previous period's
 *   GET /timeseries?from&to       page views and visitors per day
 *   GET /top?dim=…&from&to&limit  top paths | referrers | devices | browsers | os | countries | clicks | events, and (WO-56)
 *                                 channels | sources | campaigns | entries (counted per visit) | cities | regions | isps | languages | screens | models
 *   GET /visitors?from&to&q&channel&country&known&sort&page&limit
 *                                 the people: each visitor's summary (WebsiteVisitor), last seen in the range
 *   GET /visitors/:visitorId      one visitor and their journey — every visit, page by page, with clicks and events
 *   GET /live                     who is on the site now (the last 5 minutes) and the page they're on
 *   GET /hosts                    the sites visits came from (30 days) — offered as the project's domains
 *   GET /bots?from&to             (WO-61) bots: hits by kind and per day, each bot (verified or not), the pages
 *                                 search engines crawled (indexing) and the pages bots ask for most
 *   GET /bots/hits?from&to&bot&kind&page&limit   bots' visits one by one, newest first
 *
 * Bots (WO-61, botDetect.function.ts) are left out of every report but the two above; /summary says how many
 * page views were bots'.
 *
 * `from`/`to` are dates (YYYY-MM-DD or ISO); the default is the last 30 days.
 * Reading needs view-analytics — records:view (WO-21) or *.
 */
const router = express.Router();
router.use(tenantPermissions(['view-analytics']));

const DAY = 24 * 60 * 60 * 1000;
/** People only: events without a bot (WO-61). */
const HUMAN = { 'bot.kind': { $exists: false } };
const BOTS = { 'bot.kind': { $type: 'string' } };

const range = (q: any) => {
	const to = q.to ? new Date(q.to) : new Date();
	const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * DAY);
	if (isNaN(+from) || isNaN(+to) || from > to) throw new TenancyError(400, 'Choose a valid date range');
	if (to.getTime() - from.getTime() > 400 * DAY) throw new TenancyError(400, 'At most 400 days at a time');
	// A bare date for `to` means the whole of that day.
	if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(String(q.to))) to.setUTCHours(23, 59, 59, 999);
	return { from, to };
};

const totals = async (from: Date, to: Date) => {
	const [row]: any[] = await WebsiteEvent.aggregate([
		{ $match: { type: 'pageview', createdAt: { $gte: from, $lte: to }, ...HUMAN } },
		{
			$facet: {
				views: [{ $count: 'n' }],
				visitors: [{ $group: { _id: '$visitorId' } }, { $count: 'n' }],
				sessions: [
					{ $group: { _id: '$sessionId', views: { $sum: 1 }, time: { $sum: { $ifNull: ['$duration', 0] } } } },
					{
						$group: {
							_id: null,
							n: { $sum: 1 },
							single: { $sum: { $cond: [{ $eq: ['$views', 1] }, 1, 0] } },
							// Visits timed by the tracker (WO-56): older ones have no time on page.
							timed: { $sum: { $cond: [{ $gt: ['$time', 0] }, 1, 0] } },
							time: { $sum: '$time' },
						},
					},
				],
			},
		},
	]);
	const views = row?.views?.[0]?.n || 0;
	const sessions = row?.sessions?.[0]?.n || 0;
	const timed = row?.sessions?.[0]?.timed || 0;
	return {
		/** Seconds. */
		avgDuration: timed ? Math.round((row.sessions[0].time || 0) / timed / 1000) : 0,
		pageviews: views,
		visitors: row?.visitors?.[0]?.n || 0,
		sessions,
		pagesPerSession: sessions ? Math.round((views / sessions) * 10) / 10 : 0,
		bounceRate: sessions ? Math.round(((row?.sessions?.[0]?.single || 0) / sessions) * 1000) / 10 : 0,
	};
};

router.get(
	'/summary',
	handle(async req => {
		const { from, to } = range(req.query);
		const span = to.getTime() - from.getTime();
		const [current, previous, bots] = await Promise.all([
			totals(from, to),
			totals(new Date(from.getTime() - span), new Date(from.getTime() - 1)),
			WebsiteEvent.countDocuments({ type: 'pageview', createdAt: { $gte: from, $lte: to }, ...BOTS }),
		]);
		/** `bots`: page views by bots in the range — left out of the rest (WO-61). */
		return { from, to, current, previous, bots };
	})
);

router.get(
	'/timeseries',
	handle(async req => {
		const { from, to } = range(req.query);
		const rows: any[] = await WebsiteEvent.aggregate([
			{ $match: { type: 'pageview', createdAt: { $gte: from, $lte: to }, ...HUMAN } },
			{ $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, pageviews: { $sum: 1 }, visitors: { $addToSet: '$visitorId' } } },
			{ $project: { _id: 0, date: '$_id', pageviews: 1, visitors: { $size: '$visitors' } } },
			{ $sort: { date: 1 } },
		]);
		// Every day in the range, zero when nothing happened.
		const byDate = new Map(rows.map(r => [r.date, r]));
		const days: any[] = [];
		for (let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); t <= to.getTime(); t += DAY) {
			const date = new Date(t).toISOString().slice(0, 10);
			days.push(byDate.get(date) || { date, pageviews: 0, visitors: 0 });
		}
		return { from, to, days };
	})
);

type Dim = { type: string; key: any; entry?: boolean; extra?: Record<string, any> };

/** "Dhaka, Bangladesh" from a row's city and country. */
const cityKey = { $cond: [{ $ifNull: ['$city', false] }, { $concat: ['$city', { $cond: [{ $ifNull: ['$country', false] }, { $concat: [', ', '$country'] }, ''] }] }, null] };

const DIMENSIONS: Record<string, Dim> = {
	paths: { type: 'pageview', key: '$path', extra: { avgDuration: { $avg: '$duration' } } },
	referrers: { type: 'pageview', key: '$referrerHost' },
	devices: { type: 'pageview', key: '$device' },
	browsers: { type: 'pageview', key: '$browser' },
	os: { type: 'pageview', key: '$os' },
	countries: { type: 'pageview', key: '$country', extra: { code: { $first: '$countryCode' } } },
	clicks: { type: 'click', key: '$name' },
	events: { type: 'event', key: '$name' },
	// WO-56. These four count visits — a visit's entry page view carries where it came from.
	channels: { type: 'pageview', key: '$channel', entry: true },
	sources: { type: 'pageview', key: '$source', entry: true },
	campaigns: { type: 'pageview', key: '$utmCampaign', entry: true },
	entries: { type: 'pageview', key: '$path', entry: true },
	cities: { type: 'pageview', key: cityKey, extra: { code: { $first: '$countryCode' } } },
	regions: { type: 'pageview', key: '$region' },
	isps: { type: 'pageview', key: '$isp' },
	languages: { type: 'pageview', key: '$language' },
	screens: { type: 'pageview', key: '$screen' },
	models: { type: 'pageview', key: '$deviceModel' },
};

router.get(
	'/top',
	handle(async req => {
		const dim = DIMENSIONS[String(req.query.dim || 'paths')];
		if (!dim) throw new TenancyError(400, `dim is one of ${Object.keys(DIMENSIONS).join(', ')}`);
		const { from, to } = range(req.query);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
		const rows: any[] = await WebsiteEvent.aggregate([
			{ $match: { type: dim.type, createdAt: { $gte: from, $lte: to }, ...HUMAN, ...(dim.entry && { entry: true }) } },
			{ $group: { _id: dim.key, count: { $sum: 1 }, visitors: { $addToSet: '$visitorId' }, ...dim.extra } },
			{
				$project: {
					_id: 0,
					value: { $ifNull: ['$_id', ''] },
					count: 1,
					visitors: { $size: '$visitors' },
					...Object.fromEntries(Object.keys(dim.extra || {}).map(k => [k, 1])),
				},
			},
			{ $sort: { count: -1, value: 1 } },
			{ $limit: limit },
		]);
		// Seconds, for time on page.
		for (const r of rows) if (typeof r.avgDuration === 'number') r.avgDuration = Math.round(r.avgDuration / 1000);
		return { dim: req.query.dim || 'paths', from, to, rows };
	})
);

/* ------------------------------------------------------------ visitors */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SORTS: Record<string, any> = {
	lastSeen: { lastSeen: -1 },
	firstSeen: { firstSeen: -1 },
	visits: { visits: -1, lastSeen: -1 },
	pageviews: { pageviews: -1, lastSeen: -1 },
};

router.get(
	'/visitors',
	handle(async req => {
		const { from, to } = range(req.query);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
		const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
		const filter: any = { lastSeen: { $gte: from, $lte: to }, ...HUMAN };
		const q = String(req.query.q || '').trim().slice(0, 100);
		if (q) {
			const re = new RegExp(escape(q), 'i');
			filter.$or = ['visitorId', 'name', 'email', 'userId', 'place.ip', 'place.city', 'place.country', 'place.isp', 'place.org'].map(k => ({ [k]: re }));
		}
		if (req.query.channel) filter.$and = [{ $or: [{ 'first.channel': String(req.query.channel) }, { lastChannel: String(req.query.channel) }] }];
		if (req.query.country) filter['place.countryCode'] = String(req.query.country).toUpperCase().slice(0, 4);
		if (req.query.known === 'true') filter.$and = [...(filter.$and || []), { $or: [{ customer: { $exists: true } }, { email: { $exists: true } }, { userId: { $exists: true } }] }];
		const [rows, total] = await Promise.all([
			WebsiteVisitor.find(filter)
				.sort(SORTS[String(req.query.sort)] || SORTS.lastSeen)
				.skip((page - 1) * limit)
				.limit(limit)
				.lean(),
			WebsiteVisitor.countDocuments(filter),
		]);
		return { rows, total, page, pages: Math.max(Math.ceil(total / limit), 1), from, to };
	})
);

/** Steps of a visit, in order: page views with their time on page, and the clicks and events between them. */
const step = (e: any) => ({
	type: e.type,
	at: e.createdAt,
	path: e.path,
	title: e.title,
	name: e.name,
	duration: typeof e.duration === 'number' ? Math.round(e.duration / 1000) : undefined,
	scroll: e.scroll,
	element: e.element,
	props: e.props,
});

router.get(
	'/visitors/:visitorId',
	handle(async req => {
		const visitorId = String(req.params.visitorId).slice(0, 64);
		const visitor: any = await WebsiteVisitor.findOne({ visitorId }).lean();
		const events: any[] = await WebsiteEvent.find({ visitorId }).sort({ createdAt: -1 }).limit(2000).lean();
		if (!visitor && !events.length) throw new TenancyError(404, 'No visitor with that id');
		const bySession = new Map<string, any[]>();
		for (const e of events.reverse()) {
			const key = e.sessionId || `day:${new Date(e.createdAt).toISOString().slice(0, 10)}`;
			if (!bySession.has(key)) bySession.set(key, []);
			bySession.get(key)!.push(e);
		}
		const visits = [...bySession.entries()]
			.map(([sessionId, list]) => {
				const views = list.filter(e => e.type === 'pageview');
				const entry = list.find(e => e.entry) || views[0] || list[0];
				const start = new Date(list[0].createdAt).getTime();
				const end = new Date(list[list.length - 1].createdAt).getTime();
				const lastView = views[views.length - 1];
				return {
					sessionId,
					start: list[0].createdAt,
					/** Seconds: first event to last plus the time on the last page — or the pages' own times added up, when that's more. */
					duration: Math.round(Math.max(end - start + (lastView?.duration || 0), views.reduce((n, e) => n + (e.duration || 0), 0)) / 1000),
					pageviews: views.length,
					channel: entry?.channel,
					source: entry?.source,
					referrer: entry?.referrer,
					utmCampaign: entry?.utmCampaign,
					landing: entry?.path,
					exit: lastView?.path,
					city: entry?.city,
					country: entry?.country,
					countryCode: entry?.countryCode,
					ip: entry?.ip,
					isp: entry?.isp,
					device: entry?.device,
					browser: entry?.browser,
					os: entry?.os,
					steps: list.map(step),
				};
			})
			.reverse();
		const latest = events[events.length - 1];
		return {
			visitor: visitor || {
				visitorId,
				firstSeen: events[0].createdAt,
				lastSeen: latest.createdAt,
				visits: visits.length,
				pageviews: events.filter(e => e.type === 'pageview').length,
				device: latest.device,
				os: latest.os,
				browser: latest.browser,
				place: { country: latest.country, countryCode: latest.countryCode, city: latest.city },
			},
			visits,
			/** The journey stops at the latest 2000 events. */
			truncated: events.length >= 2000,
		};
	})
);

/**
 * The sites the visits came from (the page's host on each event) in the last 30 days, most visited first —
 * Analytics offers them as the project's domains (`added` = already one). localhost and bare IPs are left out.
 */
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|\d+\.\d+\.\d+\.\d+)(:\d+)?$/;
router.get(
	'/hosts',
	handle(async (req: any) => {
		const rows: any[] = await WebsiteEvent.aggregate([
			{ $match: { type: 'pageview', createdAt: { $gte: new Date(Date.now() - 30 * DAY) }, host: { $type: 'string', $ne: '' }, ...HUMAN } },
			{ $group: { _id: '$host', pageviews: { $sum: 1 }, lastSeen: { $max: '$createdAt' } } },
			{ $sort: { pageviews: -1 } },
			{ $limit: 25 },
		]);
		const domains: string[] = (req.project?.domains || []).map((d: string) => d.toLowerCase().replace(/^www\./, ''));
		const hosts = rows
			.filter(r => !LOCAL_HOST.test(r._id))
			.slice(0, 10)
			.map(r => {
				const bare = String(r._id).replace(/:\d+$/, '').replace(/^www\./, '');
				return { host: String(r._id), pageviews: r.pageviews, lastSeen: r.lastSeen, added: domains.some(d => bare === d || bare.endsWith(`.${d}`)) };
			});
		return { hosts };
	})
);

const LIVE_MS = 5 * 60 * 1000;

router.get(
	'/live',
	handle(async () => {
		const rows: any[] = await WebsiteEvent.aggregate([
			{ $match: { createdAt: { $gte: new Date(Date.now() - LIVE_MS) }, ...HUMAN } },
			{ $sort: { createdAt: -1 } },
			{
				$group: {
					_id: '$visitorId',
					lastSeen: { $first: '$createdAt' },
					path: { $first: '$path' },
					title: { $first: '$title' },
					city: { $first: '$city' },
					country: { $first: '$country' },
					countryCode: { $first: '$countryCode' },
					device: { $first: '$device' },
					browser: { $first: '$browser' },
					events: { $sum: 1 },
				},
			},
			{ $sort: { lastSeen: -1 } },
			{ $limit: 100 },
			{ $project: { _id: 0, visitorId: '$_id', lastSeen: 1, path: 1, title: 1, city: 1, country: 1, countryCode: 1, device: 1, browser: 1, events: 1 } },
		]);
		const named: any[] = rows.length ? await WebsiteVisitor.find({ visitorId: { $in: rows.map(r => r.visitorId) } }).select('visitorId name email lastSource lastChannel').lean() : [];
		const byId = new Map(named.map(v => [v.visitorId, v]));
		return {
			now: rows.length,
			visitors: rows.map(r => {
				const v = byId.get(r.visitorId);
				return { ...r, name: v?.name, email: v?.email, source: v?.lastSource, channel: v?.lastChannel };
			}),
		};
	})
);

/* ---------------------------------------------------------------- bots */

const BOT_KIND_KEYS = ['search', 'ai', 'seo', 'preview', 'monitor', 'automation', 'cloud', 'other'];

router.get(
	'/bots',
	handle(async req => {
		const { from, to } = range(req.query);
		const when = { createdAt: { $gte: from, $lte: to } };
		const [[row], people]: any[] = await Promise.all([
			WebsiteEvent.aggregate([
				{ $match: { type: 'pageview', ...when, ...BOTS } },
				{
					$facet: {
						total: [{ $count: 'n' }],
						kinds: [{ $group: { _id: '$bot.kind', hits: { $sum: 1 }, bots: { $addToSet: '$bot.name' } } }, { $project: { _id: 0, kind: '$_id', hits: 1, bots: { $size: '$bots' } } }, { $sort: { hits: -1 } }],
						bots: [
							{ $sort: { createdAt: -1 } },
							{
								$group: {
									_id: { name: '$bot.name', kind: '$bot.kind' },
									hits: { $sum: 1 },
									pages: { $addToSet: '$path' },
									lastSeen: { $first: '$createdAt' },
									lastPath: { $first: '$path' },
									verified: { $sum: { $cond: [{ $eq: ['$bot.verified', true] }, 1, 0] } },
									unverified: { $sum: { $cond: [{ $eq: ['$bot.verified', false] }, 1, 0] } },
									via: { $addToSet: { $ifNull: ['$bot.via', 'script'] } },
									by: { $first: '$bot.by' },
									isp: { $first: '$isp' },
									country: { $first: '$country' },
									countryCode: { $first: '$countryCode' },
								},
							},
							{ $sort: { hits: -1 } },
							{ $limit: 100 },
							{
								$project: {
									_id: 0,
									name: '$_id.name',
									kind: '$_id.kind',
									hits: 1,
									pages: { $size: '$pages' },
									lastSeen: 1,
									lastPath: 1,
									verified: 1,
									unverified: 1,
									via: 1,
									by: 1,
									isp: 1,
									country: 1,
									countryCode: 1,
								},
							},
						],
						// What search engines crawled — each page, when it was last crawled and by which of them.
						indexed: [
							{ $match: { 'bot.kind': 'search', 'bot.verified': { $ne: false } } },
							{ $group: { _id: '$path', hits: { $sum: 1 }, lastCrawled: { $max: '$createdAt' }, bots: { $addToSet: '$bot.name' } } },
							{ $sort: { lastCrawled: -1 } },
							{ $limit: 200 },
							{ $project: { _id: 0, path: { $ifNull: ['$_id', ''] }, hits: 1, lastCrawled: 1, bots: 1 } },
						],
						pages: [
							{ $group: { _id: '$path', hits: { $sum: 1 }, bots: { $addToSet: '$bot.name' } } },
							{ $sort: { hits: -1 } },
							{ $limit: 20 },
							{ $project: { _id: 0, path: { $ifNull: ['$_id', ''] }, hits: 1, bots: { $size: '$bots' } } },
						],
						days: [{ $group: { _id: { date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, kind: '$bot.kind' }, hits: { $sum: 1 } } }],
					},
				},
			]),
			WebsiteEvent.countDocuments({ type: 'pageview', ...when, ...HUMAN }),
		]);
		const total = row?.total?.[0]?.n || 0;
		// Every day in the range, with each kind's hits (zero when none).
		const byDate = new Map<string, any>();
		for (const d of row?.days || []) {
			const date = d._id.date;
			if (!byDate.has(date)) byDate.set(date, { date, hits: 0 });
			const e = byDate.get(date);
			e.hits += d.hits;
			e[d._id.kind] = (e[d._id.kind] || 0) + d.hits;
		}
		const days: any[] = [];
		for (let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); t <= to.getTime(); t += DAY) {
			const date = new Date(t).toISOString().slice(0, 10);
			days.push(byDate.get(date) || { date, hits: 0 });
		}
		return {
			from,
			to,
			hits: total,
			bots: (row?.bots || []).length,
			/** People's page views in the same range, to say what share bots are. */
			people: people,
			share: total + people ? Math.round((total / (total + people)) * 1000) / 10 : 0,
			kinds: row?.kinds || [],
			list: row?.bots || [],
			indexed: row?.indexed || [],
			pages: row?.pages || [],
			days,
		};
	})
);

router.get(
	'/bots/hits',
	handle(async req => {
		const { from, to } = range(req.query);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
		const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
		const filter: any = { type: 'pageview', createdAt: { $gte: from, $lte: to }, ...BOTS };
		if (req.query.bot) filter['bot.name'] = String(req.query.bot).slice(0, 60);
		if (req.query.kind && BOT_KIND_KEYS.includes(String(req.query.kind))) filter['bot.kind'] = String(req.query.kind);
		if (req.query.path) filter.path = String(req.query.path).slice(0, 500);
		const [rows, total] = await Promise.all([
			WebsiteEvent.find(filter)
				.sort({ createdAt: -1 })
				.skip((page - 1) * limit)
				.limit(limit)
				.select('createdAt path title bot ip isp org country countryCode city visitorId browser os device')
				.lean(),
			WebsiteEvent.countDocuments(filter),
		]);
		return { rows, total, page, pages: Math.max(Math.ceil(total / limit), 1), from, to };
	})
);

export default router;
