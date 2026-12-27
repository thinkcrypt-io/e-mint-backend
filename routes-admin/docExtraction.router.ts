import express, { Response } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import { adminPermissions, adminProtect } from '../middleware/index.js';
import DocExtraction from '../library/models/tenancy/docExtraction.model.js';
import { DEFAULT_LANGS, detectType, ENGINE, ExtractError, LIMITS, OCR_LANGS } from '../library/functions/extract/index.js';
import { createJob, deleteJob, extractMode, jobFile, jobResult, rerunJob } from '../library/functions/extract/jobs.js';
import DocKnowledge from '../library/models/tenancy/docKnowledge.model.js';
import { hadesAiConfig } from '../library/functions/chatbot/hadesAi.js';
import { can, creator, type Owner } from '../library/functions/extract/owner.js';
import { TenancyError } from '../library/functions/tenancy.function.js';
import { costOf, countEntries, deleteKnowledge, estimate, KNOWLEDGE_MODELS, NO_KEY, startKnowledge } from '../library/functions/extract/knowledge.js';

/**
 * The super admin's document extraction (docs/doc-extraction DX-08), under /admin/api/doc-extraction. Files are
 * read without AI by the engine in library/functions/extract; each upload becomes a run (`DocExtraction`) that the
 * worker dyno reads, so every call here answers at once and the page polls the run.
 *
 *   GET    /info            engine version, limits, file types, OCR languages
 *   POST   /                upload up to 10 files (field `files`) + `ocr`, `langs` → the new runs
 *   GET    /                runs, newest first: ?page, limit, type, status, warnings=1, q (name)
 *   GET    /:id             one run, with what changed since the last result when it was re-run (`diff`)
 *   GET    /:id/result      the whole `Extraction` (?download=1 to save it)
 *   GET    /:id/file        the uploaded file
 *   POST   /:id/rerun       read it again with the current engine (+ new `ocr`, `langs`)
 *   DELETE /:id             the run, its file, its result and its knowledge
 *
 * The knowledge base (DX-20…24), written by Claude from the result on the key under Hades → Config:
 *   GET    /:id/knowledge/plan     before building: is there a key, the models and what each would cost
 *   POST   /:id/knowledge          build it (`model`); answers at once, `knowledge` on the run shows progress
 *   GET    /:id/knowledge          the saved entries (?kind, check=1, q, page, limit)
 *   PATCH  /:id/knowledge/:entry   { checked: true }: a person has checked the marked numbers
 *   DELETE /:id/knowledge/:entry   take one entry out
 *
 * A project's Hades has the same routes over its own files (routes-tenant/hadesKnowledge.router.ts), plus
 *   PUT    /:id/use                { on }: whether Hades answers from this file's knowledge
 *
 * Permissions `doc-extraction` (view / create / edit / delete), seeded by scripts/seedDocExtraction.js.
 */

const router = express.Router();
const MAX_FILES = 10;
const MB = LIMITS.bytes / 1024 / 1024;
const TYPES = ['pdf', 'docx', 'doc', 'xlsx', 'xls', 'csv', 'json', 'text', 'image'];
const STATUSES = ['queued', 'running', 'done', 'failed'];
const OCR_MODES = ['auto', 'always', 'off'];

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
		if (e instanceof TenancyError) return res.status(e.status).json({ message: e.message, ...(e.code && { code: e.code }) });
		if (e instanceof HttpError) return res.status(e.status).json({ message: e.message });
		if (e instanceof ExtractError) return res.status(400).json({ message: req.owner?.project?.say(e.message) || e.message });
		console.error('doc extraction:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
};

/** `ocr` and `langs` from a form or JSON body; anything else is refused with a sentence. */
const options = (body: any = {}) => {
	const out: { ocr?: 'auto' | 'always' | 'off'; langs?: string } = {};
	if (body.ocr) {
		if (!OCR_MODES.includes(body.ocr)) throw new HttpError(400, 'OCR is auto, always or off.');
		out.ocr = body.ocr;
	}
	if (body.langs) {
		const langs = String(body.langs).split('+').map(l => l.trim()).filter(Boolean);
		if (!langs.length || langs.some(l => !(OCR_LANGS as readonly string[]).includes(l)))
			throw new HttpError(400, `OCR reads ${OCR_LANGS.join(' and ')} (eng+ben for both).`);
		out.langs = [...new Set(langs)].join('+');
	}
	return out;
};

const run = async (req: any) => {
	const { id } = req.params;
	if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'That run doesn’t exist.');
	const doc: any = await DocExtraction.findOne({ _id: id, ...req.owner.find }).lean();
	if (!doc) throw new HttpError(404, 'That run doesn’t exist.');
	return doc;
};

/** The knowledge build's state for the page. */
const knowledgeView = (d: any, own?: Owner['project']) => {
	const k = d.knowledge;
	if (!k?.status) return null;
	return {
		status: k.status,
		model: k.model,
		modelName: own ? own.writer(k.model) : KNOWLEDGE_MODELS.find(m => m.value === k.model)?.label.split(':')[0] || k.model,
		progress: { done: k.doneParts?.length || 0, of: k.parts || 0 },
		/** There are saved entries to show, maybe from the build before this one. */
		saved: !!k.shown,
		counts: k.counts || null,
		...(own ? { credits: k.credits || 0, off: !!k.off } : { usd: costOf(k.model, k.usage) }),
		notes: k.notes || [],
		error: k.status === 'failed' || k.status === 'queued' ? (own ? own.say(k.error) : k.error || '') : '',
		finishedAt: k.finishedAt,
		// The file was read again since: this knowledge is from the old result.
		stale: !!k.shown && !!k.source && !!d.finishedAt && new Date(k.source).getTime() !== new Date(d.finishedAt).getTime(),
	};
};

/** What a list row and the run page show. */
const view = (d: any, own?: Owner['project']) => ({
	_id: String(d._id),
	name: d.name,
	type: d.type || '',
	bytes: d.bytes,
	status: d.status,
	progress: d.progress,
	options: d.options,
	stats: d.stats || null,
	warnings: d.warnings || [],
	engine: d.engine || '',
	error: own ? own.say(d.error) : d.error || '',
	attempts: d.attempts || 0,
	createdAt: d.createdAt,
	startedAt: d.startedAt,
	finishedAt: d.finishedAt,
	ms: d.startedAt && d.finishedAt ? new Date(d.finishedAt).getTime() - new Date(d.startedAt).getTime() : undefined,
	hasPrevious: !!d.previous?.engine,
	knowledge: knowledgeView(d, own),
	// An old engine's result: Re-run would read it with today's engine.
	stale: d.status === 'done' && !!d.engine && d.engine !== ENGINE,
});

/** Before and after a re-run: each number, and the warnings that came or went. */
const diff = (d: any) => {
	const p = d.previous;
	if (!p?.engine || d.status !== 'done') return null;
	const keys = [...new Set([...Object.keys(p.stats || {}), ...Object.keys(d.stats || {})])].filter(k => k !== 'ms' && k !== 'ocrMs');
	const codes = (w: any[] = []) => w.map(x => x.code);
	const before = codes(p.warnings), after = codes(d.warnings);
	const count = (list: string[], code: string) => list.filter(c => c === code).length;
	const all = [...new Set([...before, ...after])];
	return {
		engine: { before: p.engine, after: d.engine },
		type: { before: p.type, after: d.type },
		finishedBefore: p.finishedAt,
		stats: keys.map(k => ({ key: k, before: p.stats?.[k] ?? 0, after: d.stats?.[k] ?? 0, change: (d.stats?.[k] ?? 0) - (p.stats?.[k] ?? 0) })),
		ms: { before: p.stats?.ms, after: d.stats?.ms },
		warnings: {
			added: all.filter(c => count(after, c) > count(before, c)),
			removed: all.filter(c => count(before, c) > count(after, c)),
		},
	};
};

router.get(
	'/info',
	can('view'),
	handle(async () => ({
		engine: ENGINE,
		mode: extractMode(),
		limits: { ...LIMITS, mb: MB, files: MAX_FILES },
		types: TYPES,
		ocr: { modes: OCR_MODES, langs: OCR_LANGS, defaultLangs: DEFAULT_LANGS },
	}))
);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: LIMITS.bytes, files: MAX_FILES } });
const files = (req: any, res: Response, next: any) =>
	upload.array('files', MAX_FILES)(req, res, (e: any) => {
		if (!e) return next();
		const message =
			e.code === 'LIMIT_FILE_SIZE' ? `A file is over ${MB} MB.` : e.code === 'LIMIT_FILE_COUNT' || e.code === 'LIMIT_UNEXPECTED_FILE' ? `Upload up to ${MAX_FILES} files at once, in the field “files”.` : 'The files couldn’t be uploaded.';
		res.status(400).json({ message });
	});

router.post(
	'/',
	can('create'),
	files,
	handle(async (req: any) => {
		const list: any[] = req.files || [];
		if (!list.length) throw new HttpError(400, 'Choose a file to read.');
		const opts = options(req.body);
		const own = req.owner.project;
		if (own && (await DocExtraction.countDocuments(req.owner.find)) + list.length > own.files) throw new HttpError(400, `Hades keeps up to ${own.files} files. Delete some you don’t need first.`);
		// multer reads names as latin1; browsers send UTF-8 (Bangla file names).
		for (const f of list) f.originalname = Buffer.from(f.originalname, 'latin1').toString('utf8');
		// Files the engine can't read are refused now, not queued to fail later. The rest still go.
		const runs: any[] = [];
		const refused: { name: string; message: string }[] = [];
		for (const f of list) {
			try {
				if (!f.buffer?.length) throw new ExtractError('The file is empty.');
				if (!detectType(f)) throw new ExtractError('Upload a PDF, Word, Excel, CSV, JSON, text or image file.');
				const job: any = await createJob(f, opts, creator(req));
				runs.push(view(job.toObject(), own));
			} catch (e: any) {
				if (!(e instanceof ExtractError)) throw e;
				refused.push({ name: f.originalname, message: e.message });
			}
		}
		if (!runs.length) throw new HttpError(400, refused.length === 1 ? refused[0].message : refused.map(r => `${r.name}: ${r.message}`).join(' '));
		own?.log(`added ${runs.length === 1 ? `the file “${runs[0].name}”` : `${runs.length} files`} for Hades to learn from`);
		return { runs, refused };
	})
);

router.get(
	'/',
	can('view'),
	handle(async (req: any) => {
		const page = Math.max(1, parseInt(req.query.page) || 1);
		const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
		const find: any = { ...req.owner.find };
		if (req.query.type) {
			if (!TYPES.includes(req.query.type)) throw new HttpError(400, `Type is one of ${TYPES.join(', ')}.`);
			find.type = req.query.type;
		}
		if (req.query.status) {
			if (!STATUSES.includes(req.query.status)) throw new HttpError(400, `Status is one of ${STATUSES.join(', ')}.`);
			find.status = req.query.status;
		}
		if (req.query.warnings === '1') find['warnings.0'] = { $exists: true };
		if (req.query.q) find.name = { $regex: String(req.query.q).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
		const [docs, total, busy] = await Promise.all([
			DocExtraction.find(find).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
			DocExtraction.countDocuments(find),
			DocExtraction.countDocuments({ ...req.owner.find, status: { $in: ['queued', 'running'] } }),
		]);
		return { runs: docs.map(d => view(d, req.owner.project)), total, page, limit, busy, engine: ENGINE };
	})
);

router.get(
	'/:id',
	can('view'),
	handle(async (req: any) => {
		const d = await run(req);
		return { ...view(d, req.owner.project), diff: diff(d) };
	})
);

router.get(
	'/:id/result',
	can('view'),
	handle(async (req: any, res: Response) => {
		const d = await run(req);
		if (d.status !== 'done' || !d.resultId) throw new HttpError(409, d.status === 'failed' ? 'That run failed, so it has no result.' : 'That run hasn’t finished yet.');
		const result = await jobResult(d);
		if (req.query.download === '1') res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${d.name}.json`)}`);
		return result;
	})
);

const MIME: Record<string, string> = {
	pdf: 'application/pdf',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	doc: 'application/msword',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	xls: 'application/vnd.ms-excel',
	csv: 'text/csv',
	json: 'application/json',
	text: 'text/plain',
};

router.get(
	'/:id/file',
	can('view'),
	handle(async (req: any, res: Response) => {
		const d = await run(req);
		const buffer = await jobFile(d);
		res.setHeader('Content-Type', MIME[d.type] || 'application/octet-stream');
		res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(d.name)}`);
		res.status(200).send(buffer);
	})
);

router.post(
	'/:id/rerun',
	can('edit'),
	handle(async (req: any) => {
		await run(req);
		const job: any = await rerunJob(req.params.id, options(req.body));
		return view(job.toObject ? job.toObject() : job, req.owner.project);
	})
);

router.delete(
	'/:id',
	can('delete'),
	handle(async (req: any) => {
		const d = await run(req);
		if (d.status === 'running') throw new HttpError(409, 'That file is being read right now. Delete it when it’s done.');
		const own = req.owner.project;
		if (own && ['queued', 'running'].includes(d.knowledge?.status)) throw new HttpError(409, 'Hades is writing knowledge from that file. Delete it when he’s done.');
		await deleteJob(d._id);
		await deleteKnowledge(d._id);
		own?.changed();
		own?.log(`deleted the file “${d.name}” and what Hades knew from it`);
		return { deleted: String(d._id) };
	})
);

/* ---------------------------------------------------------------- the knowledge base */

const finished = (d: any) => {
	if (d.status !== 'done' || !d.resultId) throw new HttpError(409, d.status === 'failed' ? 'That file couldn’t be read, so there’s nothing to build from.' : 'Wait until the file has been read.');
	return d;
};

router.get(
	'/:id/knowledge/plan',
	can('view'),
	handle(async (req: any) => {
		const d = finished(await run(req));
		const [ai, result] = await Promise.all([hadesAiConfig('anthropic'), jobResult(d)]);
		const plan = estimate(result?.chunks || []);
		if (req.owner.project) return { ...plan, hasKey: !!ai.apiKey, ...(await req.owner.project.offer(plan.models)) };
		return { ...plan, hasKey: !!ai.apiKey, model: plan.models.find(m => m.value === ai.model)?.value || plan.models[0].value };
	})
);

router.post(
	'/:id/knowledge',
	can('edit'),
	handle(async (req: any) => {
		const d = finished(await run(req));
		const own: Owner['project'] = req.owner.project;
		const model = String(req.body?.model || '') || KNOWLEDGE_MODELS[0].value;
		if (!KNOWLEDGE_MODELS.some(m => m.value === model)) throw new HttpError(400, 'Pick one of the listed models.');
		if (!own) return view((await startKnowledge(d._id, model)).toObject());
		if (!(await hadesAiConfig('anthropic')).apiKey) throw new ExtractError(NO_KEY);
		const paid = await own.pay(model, estimate((await jobResult(d))?.chunks || []).models);
		const job = await startKnowledge(d._id, model, paid);
		own.log(`had Hades write knowledge from “${d.name}”`);
		return view(job.toObject(), own);
	})
);

router.get(
	'/:id/knowledge',
	can('view'),
	handle(async (req: any) => {
		const d = await run(req);
		const page = Math.max(1, parseInt(req.query.page) || 1);
		const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
		if (!d.knowledge?.shown) return { entries: [], total: 0, page, limit };
		const find: any = { run: d._id, build: d.knowledge.shown };
		if (req.query.kind) {
			if (!['article', 'qa', 'fact'].includes(req.query.kind)) throw new HttpError(400, 'Kind is article, qa or fact.');
			find.kind = req.query.kind;
		}
		if (req.query.check === '1') find['check.0'] = { $exists: true };
		if (req.query.q) {
			const q = { $regex: String(req.query.q).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
			find.$or = [{ title: q }, { content: q }];
		}
		const [entries, total] = await Promise.all([
			DocKnowledge.find(find, { kind: 1, title: 1, content: 1, sources: 1, check: 1 }).sort({ part: 1, order: 1 }).skip((page - 1) * limit).limit(limit).lean(),
			DocKnowledge.countDocuments(find),
		]);
		return { entries, total, page, limit };
	})
);

/** One saved entry of the build on the page; the run's counts follow the change. */
const change = async (req: any, act: (find: any) => Promise<any>) => {
	const d = await run(req);
	const build = d.knowledge?.shown;
	if (!build || !mongoose.isValidObjectId(req.params.entry) || !(await act({ _id: req.params.entry, run: d._id, build }))) throw new HttpError(404, 'That entry doesn’t exist any more.');
	const counts = await countEntries(d._id, build);
	await DocExtraction.updateOne({ _id: d._id, 'knowledge.shown': build }, { $set: { 'knowledge.counts': counts, 'knowledge.changedAt': new Date() } });
	req.owner.project?.changed();
	return { counts };
};

router.patch(
	'/:id/knowledge/:entry',
	can('edit'),
	handle(async (req: any) => {
		if (req.body?.checked !== true) throw new HttpError(400, 'Send checked: true.');
		return change(req, find => DocKnowledge.findOneAndUpdate(find, { $set: { check: [] } }));
	})
);

router.delete(
	'/:id/knowledge/:entry',
	can('delete'),
	handle(async (req: any) => change(req, find => DocKnowledge.findOneAndDelete(find)))
);

/** A project's own switch: whether Hades answers from this file's knowledge. It's kept either way. */
router.put(
	'/:id/use',
	can('edit'),
	handle(async (req: any) => {
		const d = await run(req);
		const own = req.owner.project;
		if (!own || typeof req.body?.on !== 'boolean') throw new HttpError(400, 'Say whether Hades uses it: “on” is true or false.');
		const now = await DocExtraction.findOneAndUpdate({ _id: d._id, ...req.owner.find }, { $set: { 'knowledge.off': !req.body.on, 'knowledge.changedAt': new Date() } }, { new: true }).lean();
		own.changed();
		return view(now, own);
	})
);

/** The routes themselves: whoever mounts them says whose runs they are (owner.ts). */
export { router as docExtractionRoutes };

const admin = express.Router();
admin.use((req: any, _res, next) => {
	req.owner = { find: { scope: 'admin' }, allow: what => [adminProtect, adminPermissions([`${what}-doc-extraction`])] } satisfies Owner;
	next();
});
admin.use(router);
export default admin;
