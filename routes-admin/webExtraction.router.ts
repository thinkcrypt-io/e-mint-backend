import express, { Response } from 'express';
import mongoose from 'mongoose';
import { adminPermissions, adminProtect } from '../middleware/index.js';
import WebExtraction from '../library/models/tenancy/webExtraction.model.js';
import WebPage from '../library/models/tenancy/webPage.model.js';
import { toMarkdown } from '../library/functions/extract/output.js';
import { ISSUES } from '../library/functions/webExtract/audit.js';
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
		if (e instanceof HttpError || e instanceof WebError) return res.status(e.status).json({ message: e.message });
		console.error('web extraction:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
};

const can = (what: 'view' | 'create' | 'edit' | 'delete') => [adminProtect, adminPermissions([`${what}-web-extraction`])];
const text = (v: any) => ({ $regex: String(v).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' });
/** Its own key, so ?show=constructor isn't one. */
const has = (o: object, k: any) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const paging = (q: any) => ({ page: Math.max(1, parseInt(q.page) || 1), limit: Math.min(100, Math.max(1, parseInt(q.limit) || 25)) });

const options = (body: any = {}): WebOptions => {
	const out: WebOptions = {};
	if (body.maxPages !== undefined) {
		const n = Number(body.maxPages);
		if (!Number.isInteger(n) || n < 1 || n > LIMITS.maxPages) throw new HttpError(400, `Pages is a number from 1 to ${LIMITS.maxPages.toLocaleString('en')}.`);
		out.maxPages = n;
	}
	for (const k of ['files', 'robots'] as const) {
		if (body[k] === undefined) continue;
		if (typeof body[k] !== 'boolean') throw new HttpError(400, `“${k}” is true or false.`);
		out[k] = body[k];
	}
	return out;
};

const run = async (id: string) => {
	const doc: any = mongoose.isValidObjectId(id) && (await WebExtraction.findOne({ _id: id, scope: 'admin' }, { robotsTxt: 0 }).lean());
	if (!doc) throw new HttpError(404, 'That website isn’t here any more.');
	return doc;
};

const view = (d: any) => ({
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
	error: d.error || '',
	engine: d.engine || '',
	createdAt: d.createdAt,
	startedAt: d.startedAt,
	finishedAt: d.finishedAt,
	ms: d.status === 'done' ? d.took : undefined,
});

router.get(
	'/info',
	...can('view'),
	handle(async () => ({ engine: ENGINE, limits: LIMITS }))
);

router.post(
	'/',
	...can('create'),
	handle(async (req: any) => view((await startSite(req.body?.url, options(req.body), { user: req.user?._id })).toObject()))
);

router.get(
	'/',
	...can('view'),
	handle(async (req: any) => {
		const { page, limit } = paging(req.query);
		const find: any = { scope: 'admin' };
		if (req.query.status) {
			if (!STATUSES.includes(req.query.status)) throw new HttpError(400, `Status is one of ${STATUSES.join(', ')}.`);
			find.status = req.query.status;
		}
		if (req.query.q) find.$or = [{ name: text(req.query.q) }, { url: text(req.query.q) }];
		const [docs, total, busy] = await Promise.all([
			WebExtraction.find(find, { robotsTxt: 0, facts: 0 }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
			WebExtraction.countDocuments(find),
			WebExtraction.countDocuments({ scope: 'admin', status: { $in: ['queued', 'running'] } }),
		]);
		return { runs: docs.map(view), total, page, limit, busy };
	})
);

router.get(
	'/:id',
	...can('view'),
	handle(async (req: any) => view(await run(req.params.id)))
);

const LIST = { kind: 1, url: 1, title: 1, outcome: 1, reason: 1, status: 1, to: 1, ms: 1, words: 1, ownWords: 1, depth: 1, linkedFrom: 1, inSitemap: 1, issues: 1, duplicateOf: 1, type: 1, bytes: 1 };

router.get(
	'/:id/pages',
	...can('view'),
	handle(async (req: any) => {
		const d = await run(req.params.id);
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
	...can('view'),
	handle(async (req: any) => {
		const d = await run(req.params.id);
		const p: any = mongoose.isValidObjectId(req.params.page) && (await WebPage.findOne({ _id: req.params.page, run: d._id, state: 'done' }).lean());
		if (!p) throw new HttpError(404, 'That page isn’t here any more.');
		// Which pages link here: what someone fixing a broken page needs.
		const linkedBy = await WebPage.find({ run: d._id, kind: 'page', outcome: 'ok', 'links.key': p.key, key: { $ne: p.key } }, { url: 1, title: 1 }).sort({ order: 1, _id: 1 }).limit(50).lean();
		const { key, run: _run, links, textHash, hash, state, order, attempts, __v, ...rest } = p;
		return { ...rest, linksOut: links?.length || 0, linkedBy, markdown: toMarkdown(p.blocks || []) };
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
	...can('view'),
	handle(async (req: any, res: Response) => {
		const d = await run(req.params.id);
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
	...can('edit'),
	handle(async (req: any) => {
		await run(req.params.id);
		return view((await stopSite(req.params.id)).toObject());
	})
);

router.post(
	'/:id/rerun',
	...can('edit'),
	handle(async (req: any) => {
		await run(req.params.id);
		return view((await rereadSite(req.params.id, options(req.body))).toObject());
	})
);

router.delete(
	'/:id',
	...can('delete'),
	handle(async (req: any) => {
		const d = await run(req.params.id);
		await deleteSite(d._id);
		return { deleted: String(d._id) };
	})
);

export default router;
