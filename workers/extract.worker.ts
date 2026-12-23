/**
 * The document extraction worker (docs/doc-extraction DX-01c): Procfile `worker`, its own dyno, so OCR's memory
 * and long runs never touch the web dyno. It takes one job at a time from `doc-extractions` (oldest first),
 * checks every 2 seconds when idle, and puts back jobs a dead worker left running.
 *
 * It also writes the knowledge bases (DX-21), which are calls to Claude and use little memory, and reads websites
 * and writes their knowledge bases (docs/web-extraction) in slices of about 40 seconds, so a big site never holds the
 * files up.
 * Only the database and the extraction engine are loaded here, nothing of the web server.
 */
import dotenv from 'dotenv';
import connectDb from '../db.js';
import { closeOcr } from '../library/functions/extract/index.js';
import { requeueStale, runNext, workerName } from '../library/functions/extract/jobs.js';
import { requeueStaleKnowledge, runNextKnowledge } from '../library/functions/extract/knowledge.js';
import { releaseWebKnowledge, requeueStaleWebKnowledge, runNextWebKnowledge } from '../library/functions/webExtract/knowledge.js';
import { releaseWeb, requeueStaleWeb, runNextWeb } from '../library/functions/webExtract/crawl.js';

dotenv.config();

const IDLE_MS = 2000;
const STALE_EVERY_MS = 60 * 1000;
/** Over this after a job (MB), the worker restarts itself. DOC_WORKER_MAX_MB changes it (a bigger dyno). */
const MAX_RSS_MB = Number(process.env.DOC_WORKER_MAX_MB) || 450;
const name = workerName();
let stopping = false;

const main = async () => {
	await connectDb();
	console.log(`Doc extraction worker ${name} ready`);
	let lastStale = 0;
	while (!stopping) {
		try {
			if (Date.now() - lastStale > STALE_EVERY_MS) {
				lastStale = Date.now();
				await requeueStale();
				await requeueStaleKnowledge();
				await requeueStaleWeb();
				await requeueStaleWebKnowledge();
			}
			// One file read, one knowledge build (DX-21), one slice of a website and one of its knowledge base (WX-10), in turn: no queue holds another up.
			const read = await runNext(name);
			const wrote = await runNextKnowledge(name);
			const crawled = await runNextWeb(name);
			const wroteSite = await runNextWebKnowledge(name);
			if (!read && !wrote && !crawled && !wroteSite) {
				await new Promise(r => setTimeout(r, IDLE_MS));
				continue;
			}
			// Tesseract's WebAssembly memory only grows, so it starts fresh for each job (≈ 1 s, ≈ 50 MB less).
			await closeOcr().catch(() => {});
			// A safety net under the Basic dyno's 512 MB: still high after a job → exit cleanly; Heroku starts a
			// fresh worker and the queue waits for it.
			const rss = Math.round(process.memoryUsage().rss / 1048576);
			if (rss > MAX_RSS_MB) {
				console.log(`Doc extraction worker ${name} at ${rss} MB after a job: restarting to free memory`);
				return stop();
			}
		} catch (e: any) {
			console.error(`Doc extraction worker: ${e.message}`);
			await new Promise(r => setTimeout(r, IDLE_MS));
		}
	}
};

// Heroku sends SIGTERM on restarts and deploys: finish nothing new, close OCR, go. A job cut off mid-run is
// put back by requeueStale on the next worker.
const stop = async () => {
	stopping = true;
	await releaseWeb(name).catch(() => {});
	await releaseWebKnowledge(name).catch(() => {});
	await closeOcr().catch(() => {});
	process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

main().catch(e => {
	console.error(`Doc extraction worker failed to start: ${e.message}`);
	process.exit(1);
});
