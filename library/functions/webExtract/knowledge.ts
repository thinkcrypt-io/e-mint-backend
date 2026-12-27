/**
 * The knowledge base of a website (docs/web-extraction WX-10, WX-11), written by Claude from what's ticked. The writing
 * itself (the model, the prompt's rules, the batches, the check of every number) is the document builder's,
 * extract/knowledge.ts. What differs: a build writes only pages that are new or changed, takes out the entries of
 * pages that aren't ticked any more, and leaves the rest as they are.
 *
 * It's a job on the run, taken by the extraction worker in slices. What was ticked is frozen on the picks when it
 * starts. Nothing it writes is live until all of it is written.
 */
import Anthropic from '@anthropic-ai/sdk';
import mongoose from 'mongoose';
import WebExtraction from '../../models/tenancy/webExtraction.model.js';
import WebKnowledge from '../../models/tenancy/webKnowledge.model.js';
import WebPage from '../../models/tenancy/webPage.model.js';
import WebPick from '../../models/tenancy/webPick.model.js';
import { hadesAiConfig } from '../chatbot/hadesAi.js';
import { type Asking, BATCH, type Chunk, chunkText, type Entry, FinalError, NO_KEY, type Paid, pricesFor, settle, tidyTitle, toDocs, WEBSITE_SYSTEM, wideIn, writeBatch } from '../extract/knowledge.js';
import { extractMode } from '../extract/jobs.js';
import { WebError } from './crawl.js';
import { deletePicks, picksOf, stateOf } from './picks.js';
import { pickOf } from './sections.js';

/** The most text one build reads. More is refused with the reason, never cut. */
export const MAX_CHARS = 2_000_000;
const SLICE_MS = 45_000;
const BEAT_MS = 10_000;
const STALE_MS = 2 * 60_000;
const TIMEOUT = 240_000;
const AT_ONCE = 3;
const MAX_ATTEMPTS = 3;
const BUSY = ['queued', 'running'];

type PageOf = { key: string; url: string; title: string; order: number; n: number };
type PageChunk = Chunk & { page: PageOf };

type Ticked = { key: string; all: boolean; sections: string[] };
/** Each page's ticked chunks, in the picks' order, a few pages in memory at a time. */
async function* chunksOf<T extends Ticked>(run: any, picks: T[]): AsyncGenerator<[T, Chunk[]]> {
	for (let i = 0; i < picks.length; i += 20) {
		const some = picks.slice(i, i + 20);
		const read = { run, state: 'done', outcome: 'ok' };
		const wholes = new Map((await WebPage.find({ ...read, key: { $in: some.filter(p => p.all).map(p => p.key) } }, { key: 1, chunks: 1 }).lean()).map((p: any) => [p.key, p.chunks || []]));
		for (const pick of some) {
			const ready = pick.all ? wholes.get(pick.key) : undefined;
			if (ready?.length) {
				yield [pick, ready];
				continue;
			}
			// Some of its sections; or a copy of another page, which has no chunks of its own but was ticked by name.
			const p: any = await WebPage.findOne({ ...read, key: pick.key }, { title: 1, blocks: 1, shared: 1 }).lean();
			yield [pick, p ? pickOf(p, pick.all ? null : pick.sections).chunks() : []];
		}
	}
}

/* ---------------------------------------------------------------- before building */

/** What a build would do and cost. Pages are measured one at a time and never held together. */
export const planWeb = async (run: any, again = false) => {
	const picks = await picksOf(run);
	const write = picks.filter(p => ['new', 'changed'].includes(stateOf(p)) || (again && p.ticked && p.state === 'ok'));
	const out = picks.filter(p => stateOf(p) === 'out');
	let chars = 0;
	let wide = 0;
	for await (const [, chunks] of chunksOf(run, write)) {
		for (const c of chunks) {
			const t = chunkText(c);
			chars += t.length;
			wide += wideIn(t);
		}
		if (chars > MAX_CHARS) break;
	}
	const calls = Math.ceil(chars / (BATCH * 0.85));
	const ai = await hadesAiConfig('anthropic');
	const models = pricesFor(chars - wide, wide, calls);
	return {
		write: write.length,
		isNew: write.filter(p => !p.built).length,
		out: out.length,
		outEntries: out.length ? await WebKnowledge.countDocuments({ run, live: true, page: { $in: out.map(p => p.key) } }) : 0,
		keep: picks.filter(p => stateOf(p) === 'in').length - (again ? write.filter(p => stateOf(p) === 'in').length : 0),
		chars,
		tooMuch: chars > MAX_CHARS,
		maxChars: MAX_CHARS,
		models,
		hasKey: !!ai.apiKey,
		model: models.find(m => m.value === ai.model)?.value || models[0].value,
	};
};

let inlineChain: Promise<unknown> = Promise.resolve();
const runInline = (id: string) => {
	inlineChain = inlineChain
		.then(async () => {
			while (await runNextWebKnowledge(`inline-${process.pid}`, id));
		})
		.catch(e => console.error(`Web knowledge: ${e.message}`));
};

/** `pay` is asked with what each model would use before anything is queued, and throws when there's too little to pay with. */
export const startWebKnowledge = async (id: any, model: string, again = false, pay?: (models: ReturnType<typeof pricesFor>) => Promise<Paid>) => {
	const plan = await planWeb(id, again);
	if (!plan.write && !plan.out) throw new WebError('The knowledge base already has everything you selected.');
	if (plan.tooMuch) throw new WebError(`That’s more than ${MAX_CHARS.toLocaleString('en')} characters, too much for one go. Select fewer pages.`);
	if (plan.write && !plan.hasKey) throw new WebError(NO_KEY);
	const paid = plan.write ? await pay?.(plan.models) : undefined;
	const build = new mongoose.Types.ObjectId();
	const now = new Date();
	// Held by this call until the picks are marked, so no worker starts on half of them.
	const hold = `start-${build}`;
	const job = await WebExtraction.findOneAndUpdate(
		{ _id: id, status: 'done', 'knowledge.status': { $nin: BUSY } },
		{
			$set: {
				'knowledge.status': 'queued', 'knowledge.model': model, 'knowledge.build': build, 'knowledge.writing': plan.write, 'knowledge.removing': plan.out, 'knowledge.parts': 0, 'knowledge.doneParts': [], 'knowledge.lost': [],
				'knowledge.usage': { input: 0, output: 0, calls: 0 }, 'knowledge.organization': paid?.organization, 'knowledge.hold': paid?.hold || 0, 'knowledge.credits': 0, 'knowledge.notes': [], 'knowledge.error': '', 'knowledge.attempts': 0, 'knowledge.queuedAt': now, 'knowledge.lockedBy': hold, 'knowledge.lockedAt': now,
			},
		}
	);
	if (!job) throw new WebError('The website is being read, or its knowledge base is already being written. Try again when that’s done.', 409);
	await WebPick.updateMany({ run: id }, { $unset: { job: 1, jobRemove: 1 } });
	await WebPick.updateMany({ run: id, ticked: true, state: 'ok', ...(!again && { $expr: { $ne: ['$hash', '$built'] } }) }, [{ $set: { job: build, jobAll: '$all', jobSections: '$sections', jobHash: '$hash' } }]);
	await WebPick.updateMany({ run: id, built: { $ne: '' }, $or: [{ ticked: false }, { state: 'gone' }] }, { $set: { jobRemove: build } });
	const ready = await WebExtraction.findOneAndUpdate({ _id: id, 'knowledge.lockedBy': hold }, { $set: { 'knowledge.lockedBy': '' } }, { new: true });
	if (!ready) throw new WebError('That website isn’t here any more.', 404);
	if (extractMode() === 'inline') runInline(String(id));
	return ready;
};

/** Stop a build. What it wrote so far goes; the knowledge base stays as it was. */
export const stopWebKnowledge = async (id: any) => {
	const job: any = await WebExtraction.findOneAndUpdate({ _id: id, 'knowledge.status': { $in: BUSY } }, { $set: { 'knowledge.status': 'failed', 'knowledge.error': 'Stopped. The knowledge base is as it was before.', 'knowledge.lockedBy': '' } }, { new: true });
	if (!job) throw new WebError('The knowledge base isn’t being written.', 409);
	await abandon(id, job.knowledge.build);
	// What was already written is paid for; stopping only saves the rest.
	const credits = await settle(WebExtraction, id);
	return credits ? await WebExtraction.findOneAndUpdate({ _id: id, 'knowledge.build': job.knowledge.build }, { $set: { 'knowledge.credits': credits } }, { new: true }) : job;
};
const abandon = async (run: any, build: any) => {
	await WebKnowledge.deleteMany({ run, build, live: false });
	await WebPick.updateMany({ run, $or: [{ job: build }, { jobRemove: build }] }, { $unset: { job: 1, jobAll: 1, jobSections: 1, jobHash: 1, jobRemove: 1 } });
	await WebPick.deleteMany({ run, ticked: false, built: '' });
};

export const countWebEntries = async (run: any) => {
	const rows = await WebKnowledge.aggregate([{ $match: { run, live: true } }, { $group: { _id: '$kind', n: { $sum: 1 }, check: { $sum: { $cond: [{ $gt: [{ $size: '$check' }, 0] }, 1, 0] } } } }]);
	const of = (k: string) => rows.find(r => r._id === k)?.n || 0;
	return { article: of('article'), qa: of('qa'), fact: of('fact'), check: rows.reduce((n, r) => n + r.check, 0) };
};

/* ---------------------------------------------------------------- the worker's side */

/** Whole chunks in the pages' order. Small pages share a call; the prompt keeps their facts apart. */
const pack = (chunks: PageChunk[]) => {
	const out: PageChunk[][] = [];
	let size = 0;
	for (const c of chunks) {
		const n = chunkText(c).length;
		if (!out.length || size + n > BATCH) {
			out.push([]);
			size = 0;
		}
		out[out.length - 1].push(c);
		size += n;
	}
	return out;
};

const asking = (site: string): Asking => ({
	system: WEBSITE_SYSTEM,
	message: batch => {
		let on = 0;
		const parts = (batch as PageChunk[]).map(c => {
			const head = c.page.n === on ? '' : `=== Page: ${c.page.title || c.page.url}\nAddress: ${c.page.url}\n\n`;
			on = c.page.n;
			return head + chunkText(c);
		});
		return `Website: ${site}\n\n${parts.join('\n\n')}`;
	},
});

/** The page an entry is about: its first chunk's. One that names no chunk goes to the page it shares most words with. */
const pageFor = (e: Entry, batch: PageChunk[]) => {
	const ids = new Set((Array.isArray(e?.chunks) ? e.chunks : []).map(x => String(x).replace(/[[\]]/g, '')));
	const named = batch.find(c => ids.has(c.id));
	if (named) return named.page;
	const words = new Set(tidyTitle(`${e?.title} ${e?.content}`).split(' ').filter(w => w.length > 2));
	let best = batch[0].page;
	let most = -1;
	for (const page of new Set(batch.map(c => c.page))) {
		const have = new Set(tidyTitle(batch.filter(c => c.page === page).map(chunkText).join(' ')).split(' '));
		const n = [...words].filter(w => have.has(w)).length;
		if (n > most) (most = n), (best = page);
	}
	return best;
};

/** Entries as they're saved: each with one page, checked against that page's text only. */
export const entriesOf = (entries: Entry[], batch: PageChunk[]) => {
	const byPage = new Map<PageOf, Entry[]>();
	for (const e of entries) {
		const p = pageFor(e, batch);
		byPage.set(p, [...(byPage.get(p) || []), e]);
	}
	return [...byPage].flatMap(([p, list]) => toDocs(list, batch.filter(c => c.page === p)).map(d => ({ ...d, page: p.key, url: p.url, pageTitle: p.title, pageOrder: p.order })));
};

/** The same thing written twice about one page (its chunks can overlap): the first stays. */
const dropRepeats = async (run: any, build: any) => {
	const seen = new Set<string>();
	const extra: any[] = [];
	for await (const doc of WebKnowledge.find({ run, build }, { page: 1, kind: 1, title: 1, content: 1 }).sort({ part: 1, order: 1 }).lean().cursor({ batchSize: 500 })) {
		const e: any = doc;
		const k = `${e.page}|${e.kind}|${tidyTitle(e.title)}${e.kind === 'qa' ? '' : `|${tidyTitle(e.content)}`}`;
		seen.has(k) ? extra.push(e._id) : seen.add(k);
	}
	if (extra.length) await WebKnowledge.deleteMany({ _id: { $in: extra } });
};

/** Everything is written: the new entries take the old ones' place. Each step can be done again by another worker. */
const finish = async (run: any, build: any, lost: string[]) => {
	const [wrote, out]: any[][] = await Promise.all([WebPick.find({ run, job: build }, { key: 1 }).lean(), WebPick.find({ run, jobRemove: build }, { key: 1 }).lean()]);
	await dropRepeats(run, build);
	await WebKnowledge.deleteMany({ run, live: true, build: { $ne: build }, page: { $in: [...wrote, ...out].map(p => p.key) } });
	await WebKnowledge.updateMany({ run, build }, { $set: { live: true } });
	// A page some of whose text was lost isn't done: it stays on the list to write.
	await WebPick.updateMany({ run, job: build }, [{ $set: { built: { $cond: [{ $in: ['$key', { $literal: lost }] }, '', '$jobHash'] } } }]);
	await WebPick.updateMany({ run, jobRemove: build }, { $set: { built: '' } });
	await WebPick.updateMany({ run, $or: [{ job: build }, { jobRemove: build }] }, { $unset: { job: 1, jobAll: 1, jobSections: 1, jobHash: 1, jobRemove: 1 } });
	await WebPick.deleteMany({ run, built: '', $or: [{ ticked: false }, { state: 'gone' }] });
};

/** Take the build that waited longest and write for one slice. False when there was nothing to do. */
export const runNextWebKnowledge = async (worker: string, id?: string): Promise<boolean> => {
	const job: any = await WebExtraction.findOneAndUpdate(
		{ status: 'done', 'knowledge.status': 'queued', 'knowledge.lockedBy': '', ...(id && { _id: id }) },
		{ $set: { 'knowledge.status': 'running', 'knowledge.lockedBy': worker, 'knowledge.lockedAt': new Date() } },
		{ new: true, sort: { 'knowledge.queuedAt': 1 }, projection: { robotsTxt: 0, facts: 0 } }
	).lean();
	if (!job) return false;
	const run = job._id;
	const { build, model } = job.knowledge;
	const mine = { _id: run, 'knowledge.build': build, 'knowledge.lockedBy': worker };
	const until = Date.now() + SLICE_MS;
	let gone = false;
	const save = async (update: any) => {
		if (!(await WebExtraction.updateOne(mine, update)).matchedCount) gone = true;
	};
	const beat = setInterval(() => void save({ $set: { 'knowledge.lockedAt': new Date() } }).catch(() => {}), BEAT_MS);
	try {
		// The same picks in the same order give the same batches, so a later slice carries on where this one ends.
		const picks: any[] = await WebPick.find({ run, job: build }).sort({ order: 1, key: 1 }).lean();
		const chunks: PageChunk[] = [];
		let n = 0;
		for await (const [p, list] of chunksOf(run, picks.map(x => ({ ...x, all: x.jobAll, sections: x.jobSections || [] })))) {
			const page: PageOf = { key: p.key, url: p.url, title: p.kind === 'shared' ? 'Text on many pages' : p.title, order: p.order, n: ++n };
			list.forEach((c, i) => c?.text?.trim() && chunks.push({ ...c, id: `p${n}c${i + 1}`, page }));
		}
		const batches = pack(chunks);
		await save({ $set: { 'knowledge.parts': batches.length } });
		const done = new Set<number>(job.knowledge.doneParts || []);
		const todo = batches.map((_, i) => i).filter(i => !done.has(i));
		const lost = new Set<string>(job.knowledge.lost || []);
		if (todo.length) {
			const { apiKey } = await hadesAiConfig('anthropic');
			if (!apiKey) throw new FinalError(NO_KEY);
			const client = new Anthropic({ apiKey, maxRetries: 3, timeout: TIMEOUT });
			const how = asking(`${job.name} (${job.origin})`);
			let failed: any = null;
			const lane = async () => {
				while (todo.length && !failed && !gone && Date.now() < until) {
					const part = todo.shift()!;
					try {
						const r = await writeBatch(client, model, batches[part], how);
						if (gone) return;
						const docs = entriesOf(r.entries, batches[part]);
						await WebKnowledge.deleteMany({ run, build, part });
						if (docs.length) await WebKnowledge.insertMany(docs.map((d, order) => ({ ...d, order, run, build, part })));
						const pages = [...new Set((r.lost as PageChunk[]).map(c => c.page.key))];
						pages.forEach(k => lost.add(k));
						await save({
							$addToSet: { 'knowledge.doneParts': part, ...(pages.length && { 'knowledge.lost': { $each: pages } }) },
							$inc: { 'knowledge.usage.input': r.usage.input, 'knowledge.usage.output': r.usage.output, 'knowledge.usage.calls': r.usage.calls || 0 },
							$set: { 'knowledge.lockedAt': new Date() },
						});
						done.add(part);
					} catch (e) {
						failed = failed || e;
					}
				}
			};
			await Promise.all(Array.from({ length: AT_ONCE }, lane));
			if (failed) throw failed;
		}
		if (gone) return true;
		if (done.size < batches.length) {
			// Its next turn; the time it waited longest decides whose.
			await save({ $set: { 'knowledge.status': 'queued', 'knowledge.lockedBy': '', 'knowledge.queuedAt': new Date(), 'knowledge.attempts': 0 } });
			return true;
		}
		await finish(run, build, [...lost]);
		const notes = lost.size ? [`Some text on ${lost.size === 1 ? '1 page' : `${lost.size.toLocaleString('en')} pages`} couldn’t be turned into knowledge. Generate again to retry: ${[...lost].slice(0, 5).join(', ')}${lost.size > 5 ? '…' : ''}`] : [];
		const credits = await settle(WebExtraction, run);
		await save({ $set: { 'knowledge.status': 'done', 'knowledge.credits': credits, 'knowledge.changedAt': new Date(), 'knowledge.counts': await countWebEntries(run), 'knowledge.notes': notes, 'knowledge.finishedAt': new Date(), 'knowledge.error': '', 'knowledge.lockedBy': '' } });
	} catch (e: any) {
		if (gone) return true;
		if (!(e instanceof FinalError)) console.error(`Web knowledge ${run}: ${e?.message}`);
		const attempts = (job.knowledge.attempts || 0) + 1;
		const final = e instanceof FinalError || attempts >= MAX_ATTEMPTS;
		await save({ $set: { 'knowledge.status': final ? 'failed' : 'queued', 'knowledge.error': String(e?.message || e).slice(0, 500), 'knowledge.attempts': attempts, 'knowledge.lockedBy': '', 'knowledge.queuedAt': new Date() } });
		if (final && !gone) await abandon(run, build);
	} finally {
		clearInterval(beat);
		if (gone) await tidyAfter(run, build).catch(() => {});
	}
	return true;
};

/** Stopped or deleted while a call was out: what that call brought goes too. A build another worker now has is left alone. */
const tidyAfter = async (run: any, build: any) => {
	const now: any = await WebExtraction.findById(run, { 'knowledge.status': 1, 'knowledge.build': 1 }).lean();
	if (!now) return void (await deletePicks(run));
	if (String(now.knowledge?.build) !== String(build) || now.knowledge.status === 'failed') await abandon(run, build);
};

/** Builds left by a worker that stopped carry on after their last saved batch. */
export const requeueStaleWebKnowledge = async () => {
	const old = { 'knowledge.status': { $in: BUSY }, 'knowledge.lockedBy': { $nin: ['', null] }, 'knowledge.lockedAt': { $lt: new Date(Date.now() - STALE_MS) } };
	const stuck: any[] = await WebExtraction.find({ ...old, 'knowledge.attempts': { $gte: MAX_ATTEMPTS } }, { 'knowledge.build': 1 }).lean();
	for (const s of stuck) {
		await WebExtraction.updateOne({ _id: s._id, 'knowledge.build': s.knowledge.build }, { $set: { 'knowledge.status': 'failed', 'knowledge.error': 'The worker kept stopping while writing. Generate it again.', 'knowledge.lockedBy': '' } });
		await abandon(s._id, s.knowledge.build);
	}
	await WebExtraction.updateMany(old, { $set: { 'knowledge.status': 'queued', 'knowledge.lockedBy': '' }, $inc: { 'knowledge.attempts': 1 } });
};
/** A worker that is shutting down hands its build back at once. */
export const releaseWebKnowledge = (worker: string) => WebExtraction.updateMany({ 'knowledge.lockedBy': worker }, { $set: { 'knowledge.status': 'queued', 'knowledge.lockedBy': '' } });
