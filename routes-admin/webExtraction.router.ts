import express, { Response } from 'express';
import mongoose from 'mongoose';
import { adminPermissions, adminProtect } from '../middleware/index.js';
import WebExtraction from '../library/models/tenancy/webExtraction.model.js';
import WebPage from '../library/models/tenancy/webPage.model.js';
import { toMarkdown } from '../library/functions/extract/output.js';
import { ISSUES } from '../library/functions/webExtract/audit.js';
import WebKnowledge from '../library/models/tenancy/webKnowledge.model.js';
import WebPick from '../library/models/tenancy/webPick.model.js';
import { can, creator, type Owner } from '../library/functions/extract/owner.js';
import { TenancyError } from '../library/functions/tenancy.function.js';
import { costOf, KNOWLEDGE_MODELS } from '../library/functions/extract/knowledge.js';
import { askWeb, chatReady, type ChatTurn } from '../library/functions/webExtract/chat.js';
import { countWebEntries, planWeb, startWebKnowledge, stopWebKnowledge } from '../library/functions/webExtract/knowledge.js';
import { pickPages, pickSections, picksOf, stateOf, summaryOf } from '../library/functions/webExtract/picks.js';
import { sectionsOf } from '../library/functions/webExtract/sections.js';
import { deleteSite, ENGINE, LIMITS, rereadSite, startSite, stopSite, WebError, type WebOptions } from '../library/functions/webExtract/crawl.js';

/**
 * The super admin's web extraction (docs/web-extraction WX-03), under /admin/api/web-extraction. A website is read and
 * audited without AI by library/functions/webExtract on the worker dyno, so every call answers at once and the page
 * polls the run. The calls are listed in docs/web-extraction/README.md.
 *
 * Permissions `web-extraction` (view / create / edit / delete), seeded by scripts/seedWebExtraction.js.
 */

const router = express.Router();
const STATUSES = ['queued', 'running', 'done', 'failed'];
const SHOW: Record<string, any> = {
	pages: { kind: 'page', outcome: 'ok' },
	files: { kind: 'file' },
	shared: { kind: 'shared' },
	broken: { outcome: { $in: ['broken', 'unreachable', 'refused'] } },
	redirects: { outcome: 'redirect' },
	unread: { outcome: { $in: ['blocked', 'skipped', 'other', 'unreadable'] } },
	copies: { duplicateOf: { $exists: true } },
};
const SORTS: Record<string, any> = { order: { order: 1, _id: 1 }, words: { ownWords: -1, _id: 1 }, slow: { ms: -1, _id: 1 }, links: { linkedFrom: -1, _id: 1 } };

class HttpError extends Error {
	constructor(public status: number, message: string) {
		super(message);
	}
}

const handle = (fn: (req: any, res: Response) => Promise<any>) => async (req: any, res: Response) => {
	try {
		const out = await fn(req, res);
		if (out !== undefined && !res.headersSent) res.status(200).json(out);
	} catch (e: any) {
		// Part of a download is already out: cut it off, so it isn't taken for a whole one.
		if (res.headersSent) return res.destroy();
		if (e instanceof TenancyError) return res.status(e.status).json({ message: e.message, ...(e.code && { code: e.code }) });
		if (e instanceof HttpError) return res.status(e.status).json({ message: e.message });
		if (e instanceof WebError) return res.status(e.status).json({ message: req.owner?.project?.say(e.message) || e.message });
		console.error('web extraction:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
};

const text = (v: any) => ({ $regex: String(v).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' });
/** Its own key, so ?show=constructor isn't one. */
const has = (o: object, k: any) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const paging = (q: any) => ({ page: Math.max(1, parseInt(q.page) || 1), limit: Math.min(100, Math.max(1, parseInt(q.limit) || 25)) });

const options = (req: any): WebOptions => {
	const body = req.body || {};
	const own = req.owner.project;
	const most = own?.pages || LIMITS.maxPages;
	const out: WebOptions = {};
	if (body.maxPages !== undefined) {
		const n = Number(body.maxPages);
		if (!Number.isInteger(n) || n < 1 || n > most) throw new HttpError(400, `Pages is a number from 1 to ${most.toLocaleString('en')}.`);
		out.maxPages = n;
	}
	for (const k of ['files', 'robots'] as const) {
		if (body[k] === undefined) continue;
		if (typeof body[k] !== 'boolean') throw new HttpError(400, `“${k}” is true or false.`);
		out[k] = body[k];
	}
	// Whether a customer may read a site against its robots.txt isn't something Hades can know.
	if (own) out.robots = true;
	return out;
};

const run = async (req: any) => {
	const { id } = req.params;
	const doc: any = mongoose.isValidObjectId(id) && (await WebExtraction.findOne({ _id: id, ...req.owner.find }, { robotsTxt: 0 }).lean());
	if (!doc) throw new HttpError(404, 'That website isn’t here any more.');
	return doc;
};

/** How writing the knowledge base is going, and what's in it. */
const knowledgeView = (k: any, own?: Owner['project']) =>
	!k?.status
		? null
		: {
				status: k.status,
				model: k.model,
				modelName: own ? own.writer(k.model) : (KNOWLEDGE_MODELS.find(m => m.value === k.model)?.label || k.model || '').split(':')[0],
				progress: { done: k.doneParts?.length || 0, of: k.parts || 0 },
				writing: k.writing || 0,
				removing: k.removing || 0,
				counts: k.counts || null,
				...(own ? { credits: k.credits || 0, off: !!k.off } : { usd: costOf(k.model, k.usage) }),
				notes: k.notes || [],
				error: own ? own.say(k.error) : k.error || '',
				finishedAt: k.finishedAt,
			};

const view = (d: any, own?: Owner['project']) => ({
	_id: String(d._id),
	url: d.url,
	origin: d.origin || '',
	name: d.name,
	options: d.options,
	status: d.status,
	stage: d.stage,
	progress: d.progress,
	stopping: !!d.stop && ['queued', 'running'].includes(d.status),
	/** The site asked to be read slowly. */
	slow: !!d.slow || (!!d.options?.robots && d.site?.robots?.delay > 0),
	site: d.site || null,
	stats: d.stats || null,
	issues: Object.entries(d.issues || {})
		.map(([code, pages]) => ({ code, pages: pages as number, level: ISSUES[code] || 'info' }))
		.sort((a, b) => ['bad', 'warn', 'info'].indexOf(a.level) - ['bad', 'warn', 'info'].indexOf(b.level) || b.pages - a.pages),
	facts: d.facts || null,
	notes: d.notes || [],
	error: own ? own.say(d.error) : d.error || '',
	engine: d.engine || '',
	createdAt: d.createdAt,
	startedAt: d.startedAt,
	finishedAt: d.finishedAt,
	ms: d.status === 'done' ? d.took : undefined,
	knowledge: knowledgeView(d.knowledge, own),
});

router.get(
	'/info',
	can('view'),
	handle(async () => ({ engine: ENGINE, limits: LIMITS }))
);

router.post(
	'/',
	can('create'),
	handle(async (req: any) => {
		const own = req.owner.project;
		if (own && (await WebExtraction.countDocuments(req.owner.find)) >= own.websites) throw new HttpError(400, `Hades keeps up to ${own.websites} websites. Delete one you don’t need first.`);
		const site = await startSite(req.body?.url, options(req), creator(req));
		own?.log(`had Hades read ${site.name}`);
		return view(site.toObject(), own);
	})
);

router.get(
	'/',
	can('view'),
	handle(async (req: any) => {
		const { page, limit } = paging(req.query);
		const find: any = { ...req.owner.find };
		if (req.query.status) {
			if (!STATUSES.includes(req.query.status)) throw new HttpError(400, `Status is one of ${STATUSES.join(', ')}.`);
			find.status = req.query.status;
		}
		if (req.query.q) find.$or = [{ name: text(req.query.q) }, { url: text(req.query.q) }];
		const [docs, total, busy] = await Promise.all([
			WebExtraction.find(find, { robotsTxt: 0, facts: 0 }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
			WebExtraction.countDocuments(find),
			WebExtraction.countDocuments({ ...req.owner.find, status: { $in: ['queued', 'running'] } }),
		]);
		return { runs: docs.map(d => view(d, req.owner.project)), total, page, limit, busy };
	})
);

router.get(
	'/:id',
	can('view'),
	handle(async (req: any) => view(await run(req), req.owner.project))
);

const LIST = { kind: 1, url: 1, title: 1, outcome: 1, reason: 1, status: 1, to: 1, ms: 1, words: 1, ownWords: 1, depth: 1, linkedFrom: 1, inSitemap: 1, issues: 1, duplicateOf: 1, type: 1, bytes: 1 };

router.get(
	'/:id/pages',
	can('view'),
	handle(async (req: any) => {
		const d = await run(req);
		const { page, limit } = paging(req.query);
		const find: any = { run: d._id, state: 'done' };
		if (req.query.show) {
			if (!has(SHOW, req.query.show)) throw new HttpError(400, `Show is one of ${Object.keys(SHOW).join(', ')}.`);
			Object.assign(find, SHOW[req.query.show]);
		}
		if (req.query.issue) {
			if (!has(ISSUES, req.query.issue)) throw new HttpError(400, 'That problem isn’t one of the audit’s.');
			find.issues = req.query.issue;
		}
		if (req.query.sort && !has(SORTS, req.query.sort)) throw new HttpError(400, `Sort is one of ${Object.keys(SORTS).join(', ')}.`);
		if (req.query.q) find.$or = [{ title: text(req.query.q) }, { url: text(req.query.q) }];
		const [pages, total] = await Promise.all([
			WebPage.find(find, LIST).sort(SORTS[req.query.sort || 'order']).skip((page - 1) * limit).limit(limit).lean(),
			WebPage.countDocuments(find),
		]);
		return { pages, total, page, limit };
	})
);

router.get(
	'/:id/pages/:page',
	can('view'),
	handle(async (req: any) => {
		const d = await run(req);
		const p: any = mongoose.isValidObjectId(req.params.page) && (await WebPage.findOne({ _id: req.params.page, run: d._id, state: 'done' }).lean());
		if (!p) throw new HttpError(404, 'That page isn’t here any more.');
		// Which pages link here: what someone fixing a broken page needs.
		const linkedBy = await WebPage.find({ run: d._id, kind: 'page', outcome: 'ok', 'links.key': p.key, key: { $ne: p.key } }, { url: 1, title: 1 }).sort({ order: 1, _id: 1 }).limit(50).lean();
		const { key, run: _run, links, textHash, hash, state, order, attempts, __v, ...rest } = p;
		return { ...rest, linksOut: links?.length || 0, linkedBy, markdown: toMarkdown(p.blocks || []) };
	})
);

/* ---------------------------------------------------------------- contents: what can be ticked, and what is */

/** `/product` for /product/tea and /product?id=2: the pages under one address. */
const folderOf = (p: any) => {
	if (p.kind === 'shared') return '';
	if (p.kind === 'file') return 'files';
	const [path, query] = p.key.split('?');
	const parts = path.split('/').filter(Boolean);
	return parts.length > 1 || (parts.length && query) ? `/${parts[0]}` : '';
};
/** This many pages make a folder; fewer are listed one by one. */
const FOLDER = 5;
const SEEN = { key: 1, kind: 1, url: 1, title: 1, ownWords: 1, needsJs: 1, partial: 1, duplicateOf: 1, type: 1, order: 1 };
const rank = (p: any) => ['page', 'file', 'shared'].indexOf(p.kind);
const ready = (d: any) => {
	if (d.status !== 'done') throw new HttpError(409, d.status === 'failed' ? 'That website couldn’t be read. Read it again first.' : 'Wait until the website has been read.');
	return d;
};

/** The pages, files and shared text with something to read (or that should have had), and the ticks beside them. */
const contents = async (d: any, q?: any) => {
	const find: any = { run: d._id, state: 'done', outcome: 'ok' };
	if (q) find.$or = [{ title: text(q) }, { url: text(q) }, { 'chunks.text': text(q) }];
	const [pages, picks]: any[][] = await Promise.all([WebPage.find(find, SEEN).lean(), picksOf(d._id)]);
	const pick = new Map(picks.map(p => [p.key, p]));
	pages.sort((a, b) => rank(a) - rank(b) || a.order - b.order || (String(a._id) < String(b._id) ? -1 : 1));
	return { pages, picks, pick };
};
const tickOf = (p?: any) => (!p?.ticked || p.state === 'gone' ? '' : p.all ? 'all' : 'some');
const row = (p: any, pick: Map<string, any>) => ({
	_id: String(p._id), key: p.key, kind: p.kind, url: p.url, title: p.title || '', type: p.type, words: p.ownWords || 0,
	tick: tickOf(pick.get(p.key)), state: stateOf(pick.get(p.key)),
	...(p.needsJs && { needsJs: true }), ...(p.partial && { partial: true }), ...(p.duplicateOf && { duplicateOf: p.duplicateOf }),
});
const STATES: Record<string, (p: any, pick?: any) => boolean> = {
	ticked: (_, pick) => !!tickOf(pick),
	unticked: (p, pick) => !tickOf(pick) && p.ownWords > 0,
	changed: (_, pick) => ['new', 'changed', 'out'].includes(stateOf(pick)),
	in: (_, pick) => ['in', 'changed'].includes(stateOf(pick)),
};
/** Which of the pages a request names: a search, a folder, one of the states. */
const chosen = async (d: any, by: any) => {
	if (by.state && !has(STATES, by.state)) throw new HttpError(400, `State is one of ${Object.keys(STATES).join(', ')}.`);
	const all = await contents(d, by.q);
	return { ...all, pages: all.pages.filter(p => (!by.folder || folderOf(p) === by.folder) && (!by.state || STATES[by.state](p, all.pick.get(p.key)))) };
};

router.get(
	'/:id/contents',
	can('view'),
	handle(async (req: any) => {
		const d = ready(await run(req));
		const { page, limit } = paging(req.query);
		const { pages, picks, pick } = await chosen(d, req.query);
		const flat = !!(req.query.q || req.query.state || req.query.folder);
		const groups = new Map<string, any[]>();
		if (!flat)
			for (const p of pages) {
				const f = folderOf(p);
				if (f) groups.set(f, [...(groups.get(f) || []), p]);
			}
		const folders = [...groups]
			.filter(([, list]) => list.length >= FOLDER)
			.map(([path, list]) => {
				const able = list.filter(p => p.ownWords > 0 && !p.duplicateOf);
				return { path, pages: list.length, able: able.length, ticked: able.filter(p => tickOf(pick.get(p.key))).length, words: able.reduce((n, p) => n + p.ownWords, 0) };
			});
		const grouped = new Set(folders.map(f => f.path));
		const items = pages.filter(p => !grouped.has(folderOf(p)));
		// Ticked, or in the knowledge base, but not among this reading's pages.
		const missing = picks.filter(p => p.state !== 'ok').map(p => ({ key: p.key, url: p.url, title: p.title, state: p.state }));
		return {
			items: items.slice((page - 1) * limit, page * limit).map(p => row(p, pick)),
			total: items.length,
			able: pages.filter(p => p.ownWords > 0 && !p.duplicateOf).length,
			folders,
			missing: { total: missing.length, gone: missing.filter(m => m.state === 'gone').length, pages: missing.slice(0, 20) },
			summary: summaryOf(picks),
			page,
			limit,
		};
	})
);

const pageOf = async (d: any, id: any) => {
	const p: any = mongoose.isValidObjectId(id) && (await WebPage.findOne({ _id: id, run: d._id, state: 'done', outcome: 'ok' }, { ...SEEN, hash: 1, blocks: 1, shared: 1 }).lean());
	if (!p) throw new HttpError(404, 'That page isn’t here any more.');
	return p;
};
const opened = async (d: any, p: any) => {
	const pick: any = await WebPick.findOne({ run: d._id, key: p.key }).lean();
	const on = new Set(pick?.sections || []);
	const tick = tickOf(pick);
	return {
		...row(p, new Map([[p.key, pick]])),
		sections: sectionsOf(p).map(s => ({ id: s.id, title: s.title, words: s.words, ticked: tick === 'all' || (tick === 'some' && on.has(s.id)), blocks: s.at.map(i => p.blocks[i]) })),
		entries: await WebKnowledge.countDocuments({ run: d._id, live: true, page: p.key }),
	};
};

router.get(
	'/:id/contents/:page',
	can('view'),
	handle(async (req: any) => {
		const d = ready(await run(req));
		return opened(d, await pageOf(d, req.params.page));
	})
);

/**
 * Tick and untick. One page's sections: { page, sections: [ids] }; whole pages: { on, page }, or { on } with the
 * list's q / folder / state for everything it shows, on every screen of it.
 */
router.put(
	'/:id/picks',
	can('edit'),
	handle(async (req: any) => {
		const d = ready(await run(req));
		const b = req.body || {};
		if (b.sections !== undefined) {
			if (!Array.isArray(b.sections) || b.sections.length > 5000 || b.sections.some((s: any) => typeof s !== 'string')) throw new HttpError(400, 'Sections is a list of section ids.');
			await pickSections(d._id, await pageOf(d, b.page), b.sections);
		} else {
			if (typeof b.on !== 'boolean') throw new HttpError(400, 'Say whether to select or not: “on” is true or false.');
			if (b.page) await pickPages(d._id, [(await pageOf(d, b.page)).key], b.on);
			else if (!b.on && !b.q && !b.folder && !b.state) await pickPages(d._id, (await picksOf(d._id)).map(p => p.key), false);
			else {
				const { pages } = await chosen(d, b);
				await pickPages(d._id, pages.filter(p => !b.on || (p.ownWords > 0 && !p.duplicateOf)).map(p => p.key), b.on);
			}
		}
		return { summary: summaryOf(await picksOf(d._id)) };
	})
);

/* ---------------------------------------------------------------- the knowledge base (WX-10, WX-11) */

router.get(
	'/:id/knowledge/plan',
	can('view'),
	handle(async (req: any) => {
		const plan = await planWeb(ready(await run(req))._id, req.query.again === '1');
		return req.owner.project ? { ...plan, ...(await req.owner.project.offer(plan.models)) } : plan;
	})
);

router.post(
	'/:id/knowledge',
	can('edit'),
	handle(async (req: any) => {
		const d = ready(await run(req));
		const model = String(req.body?.model || '') || KNOWLEDGE_MODELS[0].value;
		if (!KNOWLEDGE_MODELS.some(m => m.value === model)) throw new HttpError(400, 'Pick one of the listed models.');
		const own: Owner['project'] = req.owner.project;
		const job = await startWebKnowledge(d._id, model, req.body?.again === true, own && (models => own.pay(model, models)));
		own?.log(`had Hades write knowledge from ${d.name}`);
		return view(job.toObject(), own);
	})
);

router.post(
	'/:id/knowledge/stop',
	can('edit'),
	handle(async (req: any) => view((await stopWebKnowledge((await run(req))._id)).toObject(), req.owner.project))
);

router.get(
	'/:id/knowledge',
	can('view'),
	handle(async (req: any) => {
		const d = await run(req);
		const { page, limit } = paging(req.query);
		const find: any = { run: d._id, live: true };
		if (req.query.kind) {
			if (!['article', 'qa', 'fact'].includes(req.query.kind)) throw new HttpError(400, 'Kind is article, qa or fact.');
			find.kind = req.query.kind;
		}
		if (req.query.check === '1') find['check.0'] = { $exists: true };
		if (req.query.of) find.page = String(req.query.of);
		if (req.query.q) find.$or = [{ title: text(req.query.q) }, { content: text(req.query.q) }];
		const [entries, total] = await Promise.all([
			WebKnowledge.find(find, { kind: 1, title: 1, content: 1, sources: 1, check: 1, page: 1, url: 1, pageTitle: 1 }).sort({ pageOrder: 1, page: 1, part: 1, order: 1 }).skip((page - 1) * limit).limit(limit).lean(),
			WebKnowledge.countDocuments(find),
		]);
		return { entries, total, page, limit };
	})
);

const change = async (req: any, act: (find: any) => Promise<any>) => {
	const d = await run(req);
	if (!mongoose.isValidObjectId(req.params.entry) || !(await act({ _id: req.params.entry, run: d._id, live: true }))) throw new HttpError(404, 'That entry doesn’t exist any more.');
	const counts = await countWebEntries(d._id);
	await WebExtraction.updateOne({ _id: d._id }, { $set: { 'knowledge.counts': counts, 'knowledge.changedAt': new Date() } });
	req.owner.project?.changed();
	return { counts };
};

router.patch(
	'/:id/knowledge/:entry',
	can('edit'),
	handle(async (req: any) => {
		if (req.body?.checked !== true) throw new HttpError(400, 'Send checked: true.');
		return change(req, find => WebKnowledge.findOneAndUpdate(find, { $set: { check: [] } }));
	})
);

router.delete(
	'/:id/knowledge/:entry',
	can('delete'),
	handle(async (req: any) => change(req, find => WebKnowledge.findOneAndDelete(find)))
);

/* ---------------------------------------------------------------- chat: ask the knowledge base, nothing saved */

router.get(
	'/:id/chat',
	can('view'),
	handle(async (req: any) => {
		adminOnly(req);
		return chatReady((await run(req))._id);
	})
);

/** Only for the super admin: a project tries Hades in the demo chat, which is paid for. */
const adminOnly = (req: any) => {
	if (req.owner.find.scope !== 'admin') throw new HttpError(404, 'That doesn’t exist.');
};

/** { messages: [{ role, text }], model }: the conversation so far, ending with the person's question. */
router.post(
	'/:id/chat',
	can('edit'),
	handle(async (req: any) => {
		adminOnly(req);
		const d = await run(req);
		const { messages, model = KNOWLEDGE_MODELS[0].value } = req.body || {};
		if (!KNOWLEDGE_MODELS.some(m => m.value === model)) throw new HttpError(400, 'Pick one of the listed models.');
		const good = (m: any) => ['user', 'assistant'].includes(m?.role) && typeof m.text === 'string' && m.text.trim() && m.text.length <= 20_000;
		if (!Array.isArray(messages) || !messages.length || messages.length > 200 || !messages.every(good) || messages[messages.length - 1].role !== 'user') throw new HttpError(400, 'Send the messages, ending with a question.');
		if (messages[messages.length - 1].text.length > 2000) throw new HttpError(400, 'Keep a question under 2,000 characters.');
		return askWeb(d, messages.map((m: any): ChatTurn => ({ role: m.role, text: m.text.trim() })), model);
	})
);

const csv = (v: any) => {
	let s = Array.isArray(v) ? v.join(', ') : String(v ?? '');
	// A title that starts like a formula would run in Excel.
	if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s)) s = `'${s}`;
	return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get(
	'/:id/export',
	can('view'),
	handle(async (req: any, res: Response) => {
		const d = await run(req);
		const format = String(req.query.format || 'md');
		if (!['md', 'json', 'csv'].includes(format)) throw new HttpError(400, 'Format is md, json or csv.');
		if (d.status !== 'done') throw new HttpError(409, 'Wait until the website has been read.');
		res.setHeader('Content-Type', { md: 'text/markdown', json: 'application/json', csv: 'text/csv' }[format] + '; charset=utf-8');
		res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${new URL(d.origin || d.url).hostname}.${format}`)}`);
		// Written as it's read, waiting for the browser: a big site never sits in the web dyno's memory.
		let closed = false;
		res.on('close', () => (closed = true));
		const out = async (s: string) => {
			if (!res.write(s) && !closed) await new Promise<void>(r => (res.once('drain', r), res.once('close', r)));
		};
		if (format === 'csv') {
			await out(`\ufeffAddress,Title,Result,Answer,Problems,Words,Description,Linked from,In sitemap,Time to answer (ms),Same as\n`);
			for await (const p of WebPage.find({ run: d._id, state: 'done', kind: { $ne: 'shared' } }, { ...LIST, description: 1 }).sort({ order: 1, _id: 1 }).allowDiskUse(true).lean().cursor({ batchSize: 200 })) {
				if (closed) return;
				const x: any = p;
				await out(`${[x.url, x.title, x.outcome, x.status, x.issues, x.words, x.description, x.linkedFrom, x.inSitemap ? 'yes' : 'no', x.ms, x.duplicateOf].map(csv).join(',')}\n`);
			}
			return void res.end();
		}
		// The text once: copies are left out, and shared text comes from its own entry.
		const find = { run: d._id, state: 'done', outcome: 'ok', duplicateOf: { $exists: false } };
		if (format === 'md') await out(`# ${d.name}\n\n${d.origin}\n`);
		else await out(`{"website":${JSON.stringify(view(d))},"pages":[`);
		let first = true;
		for await (const p of WebPage.find(find, { kind: 1, url: 1, title: 1, description: 1, lang: 1, blocks: 1, shared: 1, chunks: 1, data: 1, images: 1 }).sort({ order: 1, _id: 1 }).allowDiskUse(true).lean().cursor({ batchSize: 20 })) {
			if (closed) return;
			const x: any = p;
			const drop = new Set(x.shared || []);
			const blocks = (x.blocks || []).filter((_: any, i: number) => !drop.has(i));
			if (format === 'md') {
				if (blocks.length) await out(`\n---\n\n${x.kind === 'shared' ? '## Text shared by many pages' : `## ${x.title || x.url}\n\n${x.url}`}\n\n${toMarkdown(blocks)}\n`);
			} else await out(`${first ? '' : ','}${JSON.stringify({ kind: x.kind, url: x.url, title: x.title, description: x.description, lang: x.lang, blocks, chunks: x.chunks, data: x.data, images: x.images })}`);
			first = false;
		}
		if (format === 'json') await out(']}');
		res.end();
	})
);

router.post(
	'/:id/stop',
	can('edit'),
	handle(async (req: any) => {
		await run(req);
		return view((await stopSite(req.params.id)).toObject(), req.owner.project);
	})
);

router.post(
	'/:id/rerun',
	can('edit'),
	handle(async (req: any) => {
		await run(req);
		return view((await rereadSite(req.params.id, options(req))).toObject(), req.owner.project);
	})
);

router.delete(
	'/:id',
	can('delete'),
	handle(async (req: any) => {
		const d = await run(req);
		const own = req.owner.project;
		if (own && ['queued', 'running'].includes(d.knowledge?.status)) throw new HttpError(409, 'Hades is writing knowledge from that website. Stop it first.');
		await deleteSite(d._id);
		own?.changed();
		own?.log(`deleted the website ${d.name} and what Hades knew from it`);
		return { deleted: String(d._id) };
	})
);

/** A project's own switch: whether Hades answers from this website's knowledge. It's kept either way. */
router.put(
	'/:id/use',
	can('edit'),
	handle(async (req: any) => {
		const d = await run(req);
		const own = req.owner.project;
		if (!own || typeof req.body?.on !== 'boolean') throw new HttpError(400, 'Say whether Hades uses it: “on” is true or false.');
		const now = await WebExtraction.findOneAndUpdate({ _id: d._id, ...req.owner.find }, { $set: { 'knowledge.off': !req.body.on, 'knowledge.changedAt': new Date() } }, { new: true }).lean();
		own.changed();
		return view(now, own);
	})
);

/** The routes themselves: whoever mounts them says whose runs they are (owner.ts). */
export { router as webExtractionRoutes };

const admin = express.Router();
admin.use((req: any, _res, next) => {
	req.owner = { find: { scope: 'admin' }, allow: what => [adminProtect, adminPermissions([`${what}-web-extraction`])] } satisfies Owner;
	next();
});
admin.use(router);
export default admin;
