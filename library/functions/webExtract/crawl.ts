/**
 * Reading a website (docs/web-extraction, "How a website is read"), as a job the extraction worker takes in slices.
 * Everything the crawl knows is in the database (`web-pages` with state `queued` is its to-do list), so any slice can
 * be the last one of a worker and the next worker carries on.
 */
import WebExtraction from '../../models/tenancy/webExtraction.model.js';
import WebPage from '../../models/tenancy/webPage.model.js';
import { extract, ExtractError, LIMITS as DOC_LIMITS } from '../extract/index.js';
import { extractMode } from '../extract/jobs.js';
import type { Block } from '../extract/types.js';
import { finishSite } from './audit.js';
import { decodeHtml, get } from './fetch.js';
import { deletePicks, reconcilePicks } from './picks.js';
import { blockKey, countWords, plain, readPage, sha } from './page.js';
import { allowed, parseRobots, type Robots } from './robots.js';
import { readSitemaps } from './sitemap.js';
import { bare, type Link, Site, startUrl } from './urls.js';

export const ENGINE = 'wx@1.1.0';
export const LIMITS = { pages: 1000, maxPages: 3000, files: 50, fileMb: DOC_LIMITS.bytes / 1024 / 1024, variants: 20 };

const SLICE_MS = 40_000;
const BEAT_MS = 2_000;
/** A lock older than this belongs to a worker that died. */
const STALE_MS = 3 * 60_000;
const MAX_ATTEMPTS = 5;
const AT_ONCE = 4;
const PAGE_TRIES = 3;
/** This many pages in a row refused or unreachable: the site has shut the reader out. */
const SHUT_OUT = 15;
/** Text kept of one page or file; its chunks take about as much again, under Mongo's 16 MB. */
const MAX_BLOCK_BYTES = 4_000_000;

export class WebError extends Error {
	constructor(message: string, public status = 400) {
		super(message);
	}
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/* ------------------------------------------------------------------ starting, stopping */

let inlineChain: Promise<unknown> = Promise.resolve();
/** Local development: this process reads the site itself, one site at a time. */
const runInline = (id: string) => {
	inlineChain = inlineChain.then(async () => {
		for (;;) {
			if (!(await runNextWeb(`inline-${process.pid}`, id))) {
				const run: any = await WebExtraction.findOne({ _id: id, status: { $in: ['queued', 'running'] } }, { waitUntil: 1 }).lean();
				if (!run) return;
				await sleep(1000);
			}
		}
	}).catch(e => console.error(`Web extraction: ${e.message}`));
};

export type WebOptions = { maxPages?: number; files?: boolean; robots?: boolean };

export const startSite = async (address: string, options: WebOptions, by?: { user?: any; scope?: 'admin' | 'project'; project?: any }) => {
	const url = startUrl(address);
	if (!url) throw new WebError('Enter a website’s address, like example.com.');
	const run = await WebExtraction.create({ url, name: new URL(url).host, options, engine: ENGINE, scope: by?.scope || 'admin', ...(by?.project && { project: by.project }), ...(by?.user && { createdBy: by.user }) });
	if (extractMode() === 'inline') runInline(String(run._id));
	return run;
};

export const rereadSite = async (id: any, options: WebOptions) => {
	const set = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined).map(([k, v]) => [`options.${k}`, v]));
	const run = await WebExtraction.findOneAndUpdate(
		{ _id: id, status: { $in: ['done', 'failed'] }, 'knowledge.status': { $nin: ['queued', 'running'] } },
		{ $set: { ...set, status: 'queued', stage: 'start', stop: false, slow: false, error: '', attempts: 0, turnAt: new Date(), progress: { read: 0, found: 0, files: 0, filesFound: 0, current: '' } }, $unset: { waitUntil: 1 } },
		{ new: true }
	);
	if (!run) throw new WebError('That website is still being read, or its knowledge base is being written. Try again when it’s done.', 409);
	if (extractMode() === 'inline') runInline(String(id));
	return run;
};

export const stopSite = async (id: any) => {
	const run = await WebExtraction.findOneAndUpdate({ _id: id, status: { $in: ['queued', 'running'] } }, { $set: { stop: true }, $unset: { waitUntil: 1 } }, { new: true });
	if (!run) throw new WebError('That website isn’t being read.', 409);
	return run;
};

export const deleteSite = async (id: any) => {
	await WebExtraction.deleteOne({ _id: id });
	// A slice in progress notices at its next beat and clears what it added after this.
	await WebPage.deleteMany({ run: id });
	await deletePicks(id);
};

/* ------------------------------------------------------------------ the worker's side */

/** Sites whose worker died go back in line, or fail after MAX_ATTEMPTS. */
export const requeueStaleWeb = async () => {
	const dead = { status: { $in: ['queued', 'running'] }, lockedBy: { $ne: '' }, lockedAt: { $lt: new Date(Date.now() - STALE_MS) } };
	await WebExtraction.updateMany({ ...dead, attempts: { $gte: MAX_ATTEMPTS } }, { $set: { status: 'failed', error: 'Reading this website kept stopping the worker.', lockedBy: '', finishedAt: new Date() } });
	await WebExtraction.updateMany(dead, { $set: { lockedBy: '' }, $inc: { attempts: 1 } });
};

/** A worker that is shutting down hands its site back at once. */
export const releaseWeb = (worker: string) => WebExtraction.updateMany({ lockedBy: worker }, { $set: { lockedBy: '' } });

/** Take the site that waited longest and read it for one slice. False when there was nothing to do. */
export const runNextWeb = async (worker: string, id?: string): Promise<boolean> => {
	const now = new Date();
	const run: any = await WebExtraction.findOneAndUpdate(
		{ status: { $in: ['queued', 'running'] }, lockedBy: '', $or: [{ waitUntil: { $exists: false } }, { waitUntil: null }, { waitUntil: { $lte: now } }], ...(id && { _id: id }) },
		[{ $set: { status: 'running', lockedBy: worker, lockedAt: now, turnAt: now, startedAt: { $cond: [{ $eq: ['$status', 'queued'] }, now, '$startedAt'] } } }],
		{ new: true, sort: { turnAt: 1 } }
	).lean();
	if (!run) return false;
	const slice = new Slice(run, worker);
	try {
		await slice.go();
	} catch (e: any) {
		if (e instanceof Gone) return true;
		if (!(e instanceof WebError)) console.error(`Web extraction ${run._id}: ${e?.stack || e}`);
		const final = e instanceof WebError || run.attempts + 1 >= MAX_ATTEMPTS;
		const message = e instanceof WebError ? e.message : 'Something went wrong while reading this website.';
		// Reading again couldn't start, but the pages from last time are still there: keep showing them.
		const kept = final && run.stage === 'start' && !!run.stats;
		await WebExtraction.updateOne(
			{ _id: run._id, lockedBy: worker },
			{ $set: { lockedBy: '', error: message, ...(final && { status: kept ? 'done' : 'failed', stage: kept ? 'done' : run.stage, finishedAt: kept ? run.finishedAt : new Date() }) }, $inc: { attempts: 1 } }
		);
	} finally {
		slice.close();
	}
	return true;
};

/** The run was deleted, or another worker has it. */
class Gone extends Error {}

class Slice {
	site!: Site;
	robots: Robots;
	known = new Set<string>();
	variants = new Map<string, number>();
	newVariantPaths = new Set<string>();
	read = 0;
	files = 0;
	filesFound = 0;
	current = '';
	gone = false;
	stop: boolean;
	until = Date.now() + SLICE_MS;
	timer: NodeJS.Timeout;
	badInARow = 0;
	/** Set when the site asked us to come back later. */
	wait = 0;

	constructor(public run: any, public worker: string) {
		this.stop = !!run.stop;
		this.robots = parseRobots(run.robotsTxt || '');
		if (run.origin) this.site = new Site(run.origin, run.hosts);
		this.timer = setInterval(() => void this.beat().catch(() => {}), BEAT_MS);
	}
	close() {
		clearInterval(this.timer);
	}
	/** Says the slice is alive, writes the progress, and hears a stop or a delete. */
	async beat() {
		const r: any = await WebExtraction.findOneAndUpdate(
			{ _id: this.run._id, lockedBy: this.worker },
			{ $set: { lockedAt: new Date(), 'progress.read': this.read, 'progress.found': this.pagesKnown(), 'progress.files': this.files, 'progress.filesFound': this.filesFound, 'progress.current': this.current.slice(0, 300) } },
			{ new: true, projection: { stop: 1 } }
		).lean();
		if (!r) this.gone = true;
		else if (r.stop) this.stop = true;
	}
	pagesKnown = () => Math.max(0, this.known.size - this.filesFound);
	alive() {
		if (this.gone) throw new Gone();
	}
	async set(data: any) {
		const r = await WebExtraction.updateOne({ _id: this.run._id, lockedBy: this.worker }, { $set: data });
		if (!r.matchedCount) {
			this.gone = true;
			throw new Gone();
		}
	}

	async go() {
		try {
			let stage = this.run.stage;
			if (stage === 'start') {
				if (this.stop) throw new WebError('Stopped before anything was read.');
				await this.start();
				stage = 'pages';
			} else await this.load();
			if (stage === 'pages') {
				if (!(await this.pages())) return await this.handBack();
				await this.set({ stage: (stage = 'files') });
			}
			if (stage === 'files') {
				if (!(await this.linkedFiles())) return await this.handBack();
				await this.set({ stage: 'finish' });
			}
			this.current = '';
			await this.beat();
			this.alive();
			const done = await finishSite(this.run._id, this.site, () => this.alive());
			// Before it shows as done, so what was ticked is compared with these pages.
			// A page that wouldn't open today may be the only one linking to others: those aren't gone, just not found.
			const hiding = await WebPage.exists({ run: this.run._id, kind: 'page', $or: [{ outcome: 'unreachable' }, { status: { $gte: 500 } }] });
			await reconcilePicks(this.run._id, this.site, { complete: !this.stop && !done.stats.skipped && !hiding, files: this.run.options.files });
			await this.set({ ...done, status: 'done', stage: 'done', engine: ENGINE, error: '', lockedBy: '', finishedAt: new Date(), took: Date.now() - new Date(this.run.startedAt).getTime(), 'progress.current': '' });
		} catch (e) {
			if (e instanceof Gone && !(await WebExtraction.exists({ _id: this.run._id }))) await WebPage.deleteMany({ run: this.run._id });
			throw e;
		}
	}
	/** The slice is over; the site waits for its next turn. */
	async handBack() {
		await this.beat();
		this.alive();
		if (this.newVariantPaths.size) await WebExtraction.updateOne({ _id: this.run._id }, { $addToSet: { variantPaths: { $each: [...this.newVariantPaths].slice(0, 50) } } });
		await this.set({ lockedBy: '', attempts: 0, turnAt: new Date(), ...(this.wait && { waitUntil: new Date(Date.now() + this.wait) }) });
	}

	/** Where the site really is, its robots.txt and its sitemaps; then the old pages make way for the new. */
	async start() {
		const { run } = this;
		this.current = run.url;
		let home = await get(run.url, { timeout: 30_000 });
		// Some sites answer only with www. (or only without it), and a few still only on http.
		if (!home.ok && /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EPROTO|CERT|ALTNAME|SELF_SIGNED/.test(home.code)) {
			const other = new URL(run.url);
			other.hostname = other.hostname.startsWith('www.') ? other.hostname.slice(4) : `www.${other.hostname}`;
			const plainHttp = new URL(run.url);
			plainHttp.protocol = 'http:';
			for (const u of [other, plainHttp]) {
				const r = await get(u.toString(), { timeout: 15_000 });
				if (!r.ok || r.status >= 400) continue;
				home = r;
				break;
			}
		}
		if (!home.ok) throw new WebError(home.reason);
		// The first page may be missing or refused while the rest is fine only when it's a deep address.
		if (home.status === 401 || home.status === 403 || home.status === 429) throw new WebError(`The website refused to be read (it answered ${home.status}). It may block automatic visitors.`);
		if (home.status >= 400) throw new WebError(`The website answered ${home.status}. Check the address.`);
		if (home.type && !/html|xml/.test(home.type)) throw new WebError('That address is a file, not a website. Upload files under Document extraction.');
		const origin = new URL(home.url).origin;
		this.site = new Site(origin, [new URL(run.url).host]);
		const r = await get(`${origin}/robots.txt`, { max: 600_000, accept: 'text/plain,*/*;q=0.5' });
		const txt = r.ok && r.status < 300 && !/^\s*</.test(r.body.subarray(0, 200).toString('utf8')) ? r.body.toString('utf8') : '';
		this.robots = parseRobots(txt);
		if (run.options.robots && !allowed(this.robots, home.url)) throw new WebError('The website’s robots.txt asks readers to stay away. If you may read it anyway, turn off “Follow robots.txt” and read it again.');
		this.current = `${origin}/sitemap.xml`;
		const maps = await readSitemaps(this.site, this.robots.sitemaps.map(s => this.site.absolute(s)).filter(Boolean));
		this.alive();
		// A sitemap that names another domain of the same site (a staging copy, a new domain) is read on this one.
		const others = maps.urls.length > 0 && !maps.urls.some(u => this.site.has(u)) && !!this.site.absolute(maps.urls[0]);
		const here = (u: string) => {
			const x = this.site.absolute(u);
			return x ? origin + new URL(x).pathname + new URL(x).search : '';
		};
		const urls = others ? maps.urls.map(here).filter(Boolean) : maps.urls;

		// The last moment a stop can leave the old pages as they were.
		await this.beat();
		this.alive();
		if (this.stop) throw new WebError('Stopped before anything was read.');
		await WebPage.deleteMany({ run: run._id });
		const siteInfo = {
			https: origin.startsWith('https:'),
			robots: { found: !!txt, delay: this.robots.delay, rules: this.robots.rules.length },
			sitemap: { found: maps.found.slice(0, 60), pages: maps.urls.length, problems: maps.problems, capped: maps.capped, ...(others && { otherDomain: new URL(maps.urls[0]).host }) },
		};
		Object.assign(run, { site: siteInfo });
		await this.set({ origin, hosts: [...this.site.hosts], name: bare(new URL(origin).host), site: siteInfo, robotsTxt: txt.slice(0, 500_000), variantPaths: [], notes: [], error: '', stats: null, issues: null, facts: null });
		const first = this.site.link(home.url, origin) || { url: home.url, key: this.site.key(home.url), kind: 'page' as const };
		const root = this.site.link(`${origin}/`, origin)!;
		await this.add([{ ...first, depth: 0, from: '', order: 0 }, { ...root, depth: 0, from: '', order: 0 }]);
		await this.add(urls.map(u => this.site.link(u, origin)).filter((l): l is Link => !!l).map(l => ({ ...l, depth: 99, from: '', order: 2, inSitemap: true })));
		// The home page is in most sitemaps; add() skips what it already has.
		await WebPage.updateMany({ run: run._id, key: { $in: urls.map(u => this.site.link(u, origin)?.key).filter(Boolean) as string[] } }, { $set: { inSitemap: true } });
		await this.set({ stage: 'pages' });
		await this.beat();
	}

	/** What earlier slices found. */
	async load() {
		const all: any[] = await WebPage.find({ run: this.run._id }, { key: 1, kind: 1, state: 1, outcome: 1 }).lean();
		for (const p of all) {
			this.remember(p.key);
			if (p.kind === 'file') {
				this.filesFound += 1;
				if (p.state === 'done') this.files += 1;
			} else if (p.state === 'done' && this.counts(p.outcome)) this.read += 1;
		}
	}
	/** Outcomes that used up one of the pages asked for. */
	counts = (outcome: string) => !['blocked', 'redirect', 'skipped'].includes(outcome);
	remember(key: string) {
		this.known.add(key);
		const q = key.indexOf('?');
		if (q > 0) this.variants.set(key.slice(0, q), (this.variants.get(key.slice(0, q)) || 0) + 1);
	}

	/** New addresses join the to-do list. */
	async add(list: (Link & { depth: number; from: string; order: number; inSitemap?: boolean })[]) {
		const most = this.run.options.maxPages * 5 + 2000;
		const docs: any[] = [];
		for (const l of list) {
			if (this.known.has(l.key) || this.known.size >= most) continue;
			if (l.kind === 'file') {
				if (!this.run.options.files) continue;
				this.filesFound += 1;
			}
			const q = l.key.indexOf('?');
			if (q > 0 && l.kind === 'page' && (this.variants.get(l.key.slice(0, q)) || 0) >= LIMITS.variants) {
				this.newVariantPaths.add(l.key.slice(0, q));
				continue;
			}
			this.remember(l.key);
			docs.push({ run: this.run._id, kind: l.kind, key: l.key, url: l.url, depth: l.depth, from: l.from, order: l.order + (q > 0 ? 5 : 0), inSitemap: !!l.inSitemap });
		}
		// Unordered: an address a dead worker had already added isn't an error.
		if (docs.length) await WebPage.insertMany(docs, { ordered: false }).catch(e => { if (e?.code !== 11000) throw e; });
	}
	save(id: any, data: any) {
		return WebPage.updateOne({ _id: id, state: 'queued' }, { $set: { ...data, state: 'done' } });
	}

	/** Reads pages until none are left, the limit is reached or the slice is over. True when this stage is finished. */
	async pages(): Promise<boolean> {
		const { run } = this;
		const delay = run.options.robots ? Math.min(10, this.robots.delay) * 1000 : 0;
		const lanes = delay || run.slow ? 1 : AT_ONCE;
		const gap = Math.max(delay, run.slow ? 1000 : 0);
		let queue: any[] = [];
		const taken = new Set<string>();
		let refill: Promise<void> | null = null;
		let empty = false;
		const next = async (): Promise<any> => {
			while (!queue.length && !empty) {
				refill ||= (async () => {
					const got = await WebPage.find({ run: run._id, kind: 'page', state: 'queued', _id: { $nin: [...taken] } }, { key: 1, url: 1, depth: 1, order: 1, attempts: 1 }).sort({ order: 1, _id: 1 }).limit(24).lean();
					got.forEach((p: any) => taken.add(String(p._id)));
					queue = got;
					empty = !got.length;
				})().finally(() => (refill = null));
				await refill;
			}
			return queue.shift();
		};
		// Stopped at once still reads a page, so there is something to show.
		const over = () => this.gone || (this.stop && this.read > 0) || this.wait > 0 || Date.now() > this.until || this.read >= run.options.maxPages || this.badInARow >= SHUT_OUT;
		let left = 0;
		const lane = async () => {
			for (;;) {
				if (over()) return;
				// The pages being read may use up the limit; a redirect among them doesn't.
				if (this.read + left >= run.options.maxPages) {
					await sleep(50);
					continue;
				}
				left += 1;
				const p = await next().catch(e => { left -= 1; throw e; });
				if (!p) {
					left -= 1;
					// Another lane may still add links.
					if (!left) return;
					await sleep(100);
					empty = false;
					continue;
				}
				try {
					await this.page(p);
				} finally {
					left -= 1;
				}
				empty = false;
				if (gap) await sleep(gap);
			}
		};
		// The home page goes alone: its menu decides what is read next, not whichever sitemap page answers first.
		if (!this.read && !over()) {
			const home = await next();
			if (home) await this.page(home);
			for (const p of queue) taken.delete(String(p._id));
			queue = [];
			if (gap) await sleep(gap);
		}
		await Promise.all(Array.from({ length: lanes }, lane));
		this.alive();
		const full = this.read >= run.options.maxPages;
		const shut = this.badInARow >= SHUT_OUT;
		const more = await WebPage.countDocuments({ run: run._id, kind: 'page', state: 'queued' });
		if (more && !this.stop && !full && !shut) return false;
		if (more) {
			const reason = this.stop ? 'Stopped before this page.' : shut ? 'The website stopped answering before this page.' : 'Over the page limit.';
			await WebPage.updateMany({ run: run._id, kind: 'page', state: 'queued' }, { $set: { state: 'done', outcome: 'skipped', reason } });
			const n = more.toLocaleString('en');
			await WebExtraction.updateOne({ _id: run._id }, { $push: { notes: this.stop ? `Reading was stopped. ${n} pages that were found weren’t read.` : shut ? `The website stopped answering after ${this.read.toLocaleString('en')} pages, so ${n} weren’t read. Try again later.` : `The limit of ${run.options.maxPages.toLocaleString('en')} pages was reached. ${n} more were found but not read.` } });
		}
		if (this.newVariantPaths.size) await WebExtraction.updateOne({ _id: run._id }, { $addToSet: { variantPaths: { $each: [...this.newVariantPaths].slice(0, 50) } } });
		return true;
	}

	async page(p: any) {
		this.current = p.url;
		if (this.run.options.robots && !allowed(this.robots, p.url)) return void (await this.save(p._id, { outcome: 'blocked', reason: 'robots.txt asks readers not to open it.' }));
		// Counted before it's read: a page that stops the worker isn't tried for ever.
		if (p.attempts >= PAGE_TRIES) return void (await this.save(p._id, { outcome: 'unreachable', reason: 'It couldn’t be read after several tries.' })), void (this.read += 1);
		await WebPage.updateOne({ _id: p._id }, { $inc: { attempts: 1 } });
		const r = await get(p.url, { follow: to => this.site.has(to) });
		this.alive();
		if (!r.ok) {
			if (p.attempts + 1 < PAGE_TRIES && /ESLOW|ECONNRESET|EAI_AGAIN|ETIMEDOUT/.test(r.code)) return; // tried again in a later slice
			this.read += 1;
			this.badInARow += 1;
			return void (await this.save(p._id, { outcome: 'unreachable', reason: r.reason }));
		}
		const seen = { status: r.status, ms: r.ms, bytes: r.body.length, type: r.type };
		if (r.status === 429 || r.status === 503) {
			const after = Number(r.headers['retry-after']);
			if (p.attempts + 1 < PAGE_TRIES) {
				this.wait = Math.max(this.wait, Math.min(120, Number.isFinite(after) && after > 0 ? after : 15) * 1000);
				if (!this.run.slow) await this.set({ slow: true });
				return;
			}
		}
		if (r.status >= 300 && r.status < 400) return void (await this.save(p._id, { ...seen, outcome: 'redirect', to: r.url, reason: 'It leads to another website.' }));
		if (r.status >= 400) {
			this.read += 1;
			const refused = [401, 403, 429, 999].includes(r.status);
			this.badInARow = refused || r.status >= 500 ? this.badInARow + 1 : 0;
			return void (await this.save(p._id, { ...seen, outcome: refused ? 'refused' : 'broken', reason: `It answered ${r.status}.` }));
		}
		this.badInARow = 0;
		let id = p._id;
		if (r.redirected) {
			const to = this.site.link(r.url, r.url);
			if (!to || to.kind === 'file') return void (await this.save(p._id, { ...seen, outcome: 'redirect', to: r.url }));
			if (to.key !== p.key) {
				await this.save(p._id, { outcome: 'redirect', to: to.url });
				// Its target is this very answer, unless it has been read already or may not be.
				await this.add([{ ...to, depth: p.depth, from: p.key, order: p.order }]);
				const target: any = await WebPage.findOne({ run: this.run._id, key: to.key, state: 'queued' }, { _id: 1 }).lean();
				if (!target) return;
				if (this.run.options.robots && !allowed(this.robots, to.url)) return void (await this.save(target._id, { outcome: 'blocked', reason: 'robots.txt asks readers not to open it.' }));
				id = target._id;
			}
		}
		if (r.type && !/html/.test(r.type)) {
			this.read += 1;
			return void (await this.save(id, { ...seen, outcome: 'other', reason: `It’s ${r.type}, not a page.` }));
		}
		let page;
		try {
			page = await readPage(decodeHtml(r), r.url, this.site);
		} catch (e: any) {
			this.read += 1;
			return void (await this.save(id, { ...seen, outcome: 'unreadable', reason: 'Its HTML couldn’t be read.' }));
		}
		this.alive();
		const depth = p.depth === 99 ? 99 : p.depth + 1;
		if (!page.nofollow) await this.add(page.links.map(l => ({ url: l.url, key: l.key, kind: l.kind, depth, from: p.key, order: Math.min(depth, 20) })));
		// An address first met deep in the site moves forward when a page nearer home links to it.
		if (!page.nofollow && depth < 20) {
			const near = page.links.filter(l => l.kind === 'page' && !l.key.includes('?')).map(l => l.key);
			if (near.length) await WebPage.updateMany({ run: this.run._id, key: { $in: near }, state: 'queued', order: { $gt: depth } }, { $set: { order: depth, depth } });
		}
		if (page.refresh && page.words < 30) {
			const to = this.site.link(page.refresh, r.url);
			if (to) await this.add([{ ...to, depth: p.depth, from: p.key, order: p.order }]);
			if (!to || to.key !== p.key) return void (await this.save(id, { ...seen, outcome: 'redirect', to: page.refresh }));
		}
		const { blocks, cut } = fit(page.blocks);
		const { nofollow, refresh, languages, ...rest } = page;
		const ok = await this.save(id, {
			...seen,
			...rest,
			languages: languages.length ? languages : undefined,
			blocks,
			...(cut || r.cut ? { cut: true } : {}),
			outcome: 'ok',
			textHash: sha(blocks.map(blockKey).join('\n')),
			links: page.links.map(l => ({ key: l.key, text: l.text })),
		});
		if (ok.modifiedCount) this.read += 1;
	}

	/** PDF, Word, Excel and CSV files the pages link to, through the document engine. */
	async linkedFiles(): Promise<boolean> {
		const { run } = this;
		for (;;) {
			this.alive();
			if (!this.stop && Date.now() > this.until) return false;
			const f: any = await WebPage.findOne({ run: run._id, kind: 'file', state: 'queued' }).sort({ order: 1, _id: 1 }).lean();
			if (!f) return true;
			if (this.stop || this.files >= LIMITS.files) {
				const r = await WebPage.updateMany({ run: run._id, kind: 'file', state: 'queued' }, { $set: { state: 'done', outcome: 'skipped', reason: this.stop ? 'Stopped before this file.' : 'Over the file limit.' } });
				await WebExtraction.updateOne({ _id: run._id }, { $push: { notes: this.stop ? `${r.modifiedCount} linked files weren’t read.` : `Only the first ${LIMITS.files} linked files were read. ${r.modifiedCount} more were found.` } });
				return true;
			}
			this.current = f.url;
			this.files += 1;
			await this.file(f);
		}
	}
	async file(f: any) {
		if (this.run.options.robots && this.site.has(f.url) && !allowed(this.robots, f.url)) return void (await this.save(f._id, { outcome: 'blocked', reason: 'robots.txt asks readers not to open it.' }));
		if (f.attempts >= 2) return void (await this.save(f._id, { outcome: 'unreadable', reason: 'It couldn’t be read after two tries.' }));
		await WebPage.updateOne({ _id: f._id }, { $inc: { attempts: 1 } });
		const r = await get(f.url, { max: DOC_LIMITS.bytes, timeout: 60_000, accept: '*/*' });
		this.alive();
		if (!r.ok) return void (await this.save(f._id, { outcome: 'unreachable', reason: r.reason }));
		const seen = { status: r.status, ms: r.ms, bytes: r.body.length, type: r.type };
		if (r.status >= 400) return void (await this.save(f._id, { ...seen, outcome: [401, 403, 429].includes(r.status) ? 'refused' : 'broken', reason: `It answered ${r.status}.` }));
		if (r.cut) return void (await this.save(f._id, { ...seen, outcome: 'skipped', reason: `It’s over ${LIMITS.fileMb} MB.` }));
		if (/html/.test(r.type) && /^\s*</.test(r.body.subarray(0, 100).toString('utf8'))) return void (await this.save(f._id, { ...seen, outcome: 'unreadable', reason: 'The address gives a web page, not the file.' }));
		let name = new URL(f.url).pathname.split('/').pop() || 'file';
		try {
			name = decodeURIComponent(name);
		} catch {
			/* as written */
		}
		try {
			// A long scan is read up to 60 pages here; the whole file can be uploaded under Document extraction.
			const x = await extract({ buffer: r.body, originalname: name, mimetype: r.type }, { ocr: 'auto', maxPages: 60 });
			this.alive();
			const { blocks, cut } = fit(x.blocks);
			const text = blocks.map(plain).join('\n');
			await this.save(f._id, { ...seen, type: x.file.type, title: (x.meta.title || name).slice(0, 500), blocks, chunks: fitChunks(x.chunks), words: countWords(text), ownWords: countWords(text), warnings: x.warnings.slice(0, 50), ...(cut && { cut: true }), outcome: 'ok', hash: sha(text), textHash: sha(text) });
		} catch (e: any) {
			if (e instanceof Gone) throw e;
			await this.save(f._id, { ...seen, title: name, outcome: 'unreadable', reason: e instanceof ExtractError ? e.message : 'It couldn’t be read.' });
		}
	}
}

const fitList = <T>(list: T[]) => {
	let bytes = 0;
	let n = 0;
	for (; n < list.length; n++) if ((bytes += Buffer.byteLength(JSON.stringify(list[n]))) > MAX_BLOCK_BYTES) break;
	return n;
};
const fit = (blocks: Block[]) => {
	const n = fitList(blocks);
	if (n >= blocks.length) return { blocks, cut: false };
	const out = blocks.slice(0, n);
	// A table bigger than the room left (a price list in one sheet) keeps the rows that fit.
	const next = blocks[n];
	if (next.type === 'table') {
		const used = Buffer.byteLength(JSON.stringify(out));
		let bytes = 0;
		let rows = 0;
		while (rows < next.rows.length && (bytes += Buffer.byteLength(JSON.stringify(next.rows[rows]))) < MAX_BLOCK_BYTES - used) rows++;
		if (rows) out.push({ ...next, rows: next.rows.slice(0, rows) });
	}
	return { blocks: out, cut: true };
};
const fitChunks = <T>(chunks: T[]) => chunks.slice(0, fitList(chunks));
