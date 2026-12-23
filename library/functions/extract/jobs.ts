/**
 * Extraction jobs (docs/doc-extraction DX-01c). OCR is too heavy for the web dyno (≈ 400 MB on a 512 MB Basic
 * dyno) and a long scan outlasts Heroku's 30-second request limit, so a run is a job: the web process stores the
 * file and a `DocExtraction` (queued) and answers at once; a worker reads it and writes the result back.
 *
 * DOC_EXTRACT_MODE:
 * - `worker` (prod): only the worker dyno (`workers/extract.worker.ts`, Procfile `worker`) runs jobs.
 * - `inline` (the default, local development): the web process runs the job itself, straight after answering.
 */
import os from 'os';
import mongoose from 'mongoose';
import DocExtraction from '../../models/tenancy/docExtraction.model.js';
import { extract } from './index.js';
import type { ExtractOptions } from './types.js';
import { ExtractError } from './types.js';

const BUCKET = 'doc-extraction';
/** A job running longer than this is taken to be on a worker that died. */
const STALE_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 3;

/** Inline mode runs one job at a time too, so an upload of ten files doesn't start ten OCR runs at once. */
let inlineChain: Promise<unknown> = Promise.resolve();
const runInline = (id: string) => {
	inlineChain = inlineChain.then(() => runNext(`inline-${process.pid}`, id).catch(e => console.error(`Doc extraction: ${e.message}`)));
};

export const extractMode = () => (String(process.env.DOC_EXTRACT_MODE || '').toLowerCase() === 'worker' ? 'worker' : 'inline');

const bucket = () => {
	const db = mongoose.connection.db;
	if (!db) throw new Error('The database isn’t connected.');
	return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET });
};

const put = (name: string, data: Buffer, contentType: string) =>
	new Promise<mongoose.Types.ObjectId>((resolve, reject) => {
		const up = bucket().openUploadStream(name, { metadata: { contentType } });
		up.once('error', reject);
		up.once('finish', () => resolve(up.id as mongoose.Types.ObjectId));
		up.end(data);
	});

const get = async (id: any): Promise<Buffer> => {
	const parts: Buffer[] = [];
	for await (const chunk of bucket().openDownloadStream(new mongoose.Types.ObjectId(String(id)))) parts.push(chunk as Buffer);
	return Buffer.concat(parts);
};

const drop = async (id: any) => {
	if (!id) return;
	await bucket()
		.delete(new mongoose.Types.ObjectId(String(id)))
		.catch(() => {});
};

/** Store the file and queue its run. Returns the job at once; inline mode starts it in this process. */
export const createJob = async (file: { buffer: Buffer; originalname: string; mimetype?: string }, opts: ExtractOptions = {}, by?: { user?: any; scope?: 'admin' | 'project'; project?: any }) => {
	if (!file?.buffer?.length) throw new ExtractError('The file is empty.');
	const fileId = await put(file.originalname || 'document', file.buffer, file.mimetype || 'application/octet-stream');
	const job = await DocExtraction.create({
		name: String(file.originalname || 'document').slice(0, 300),
		bytes: file.buffer.length,
		fileId,
		options: { ocr: opts.ocr || 'auto', ...(opts.langs && { langs: opts.langs }) },
		scope: by?.scope || 'admin',
		...(by?.project && { project: by.project }),
		...(by?.user && { createdBy: by.user }),
	});
	if (extractMode() === 'inline') runInline(String(job._id));
	return job;
};

/**
 * Queue an earlier run again with the current engine (and maybe new options); its old result is replaced. A finished
 * run's numbers are kept in `previous` first (DX-08), so the page can show what the new engine changed.
 */
export const rerunJob = async (id: any, opts: ExtractOptions = {}) => {
	const job: any = await DocExtraction.findOneAndUpdate(
		// Not while its knowledge is being written from the old result.
		{ _id: id, status: { $in: ['done', 'failed'] }, 'knowledge.status': { $nin: ['queued', 'running'] } },
		[
			{
				$set: {
					previous: { $cond: [{ $eq: ['$status', 'done'] }, { engine: '$engine', type: '$type', stats: '$stats', warnings: '$warnings', finishedAt: '$finishedAt' }, '$previous'] },
					status: 'queued',
					error: '',
					attempts: 0,
					progress: { done: 0, of: 0, stage: '' },
					// A pipeline update takes no dotted paths, so new options merge into the old.
					options: { $mergeObjects: ['$options', { ...(opts.ocr && { ocr: opts.ocr }), ...(opts.langs && { langs: opts.langs }) }] },
				},
			},
		],
		{ new: true }
	);
	if (!job) throw new ExtractError('That file is still being read, or its knowledge is being built. Try again when it’s done.');
	if (extractMode() === 'inline') runInline(String(job._id));
	return job;
};

/** The whole `Extraction` of a finished run. */
export const jobResult = async (job: any) => (job?.resultId ? JSON.parse((await get(job.resultId)).toString('utf8')) : null);

/** The uploaded file, to download it again. */
export const jobFile = async (job: any) => get(job.fileId);

/** Remove a run with its file and result. */
export const deleteJob = async (id: any) => {
	const job: any = await DocExtraction.findByIdAndDelete(id);
	if (job) await Promise.all([drop(job.fileId), drop(job.resultId)]);
	return job;
};

/**
 * Claim the oldest queued job (or the one named) and run it. Returns false when there was nothing to do.
 * The claim is one atomic update, so two workers never take the same job.
 */
export const runNext = async (worker: string, id?: string): Promise<boolean> => {
	const job: any = await DocExtraction.findOneAndUpdate(
		{ status: 'queued', ...(id && { _id: id }) },
		{ status: 'running', lockedBy: worker, lockedAt: new Date(), startedAt: new Date(), $inc: { attempts: 1 }, progress: { done: 0, of: 0, stage: 'reading' } },
		{ new: true, sort: { createdAt: 1 } }
	);
	if (!job) return false;
	try {
		const buffer = await get(job.fileId);
		let last = 0;
		const result = await extract(
			{ buffer, originalname: job.name },
			{
				ocr: job.options?.ocr,
				langs: job.options?.langs,
				// Page progress, written at most once a second.
				onProgress: (done, of, stage) => {
					const now = Date.now();
					if (now - last < 1000 && done < of) return;
					last = now;
					void DocExtraction.updateOne({ _id: job._id, lockedBy: worker }, { progress: { done, of, stage } }).catch(() => {});
				},
			}
		);
		const resultId = await put(`${job.name}.json`, Buffer.from(JSON.stringify(result)), 'application/json');
		const old = job.resultId;
		await DocExtraction.updateOne(
			{ _id: job._id },
			{
				status: 'done',
				resultId,
				type: result.file.type,
				sha256: result.file.sha256,
				stats: result.stats,
				warnings: result.warnings,
				engine: result.engine,
				error: '',
				finishedAt: new Date(),
				lockedBy: '',
				progress: { done: result.stats.ocrPages || 1, of: result.stats.ocrPages || 1, stage: 'done' },
			}
		);
		if (old) await drop(old);
	} catch (e: any) {
		// A reader's refusal (a damaged or unsupported file) is final; anything else may be retried by the next worker.
		const final = e instanceof ExtractError || job.attempts >= MAX_ATTEMPTS;
		await DocExtraction.updateOne({ _id: job._id }, final ? { status: 'failed', error: String(e?.message || e).slice(0, 500), finishedAt: new Date(), lockedBy: '' } : { status: 'queued', error: String(e?.message || e).slice(0, 500), lockedBy: '' });
	}
	return true;
};

/** Jobs left running by a worker that died go back in the queue (or fail after MAX_ATTEMPTS). */
export const requeueStale = async () => {
	const cutoff = new Date(Date.now() - STALE_MS);
	await DocExtraction.updateMany({ status: 'running', lockedAt: { $lt: cutoff }, attempts: { $gte: MAX_ATTEMPTS } }, { status: 'failed', error: 'The worker stopped while reading this file.', lockedBy: '' });
	await DocExtraction.updateMany({ status: 'running', lockedAt: { $lt: cutoff } }, { status: 'queued', lockedBy: '' });
};

export const workerName = () => `${process.env.DYNO || os.hostname()}-${process.pid}`;
