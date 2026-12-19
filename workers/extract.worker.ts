/**
 * The document extraction worker (docs/doc-extraction DX-01c): Procfile `worker`, its own dyno, so OCR's memory
 * and long runs never touch the web dyno. It takes one job at a time from `doc-extractions` (oldest first),
 * checks every 2 seconds when idle, and puts back jobs a dead worker left running.
 *
 * Only the database and the extraction engine are loaded here, nothing of the web server.
 */
import dotenv from 'dotenv';
import connectDb from '../db.js';
import { closeOcr } from '../library/functions/extract/index.js';
import { requeueStale, runNext, workerName } from '../library/functions/extract/jobs.js';

dotenv.config();

const IDLE_MS = 2000;
const STALE_EVERY_MS = 60 * 1000;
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
			}
			const worked = await runNext(name);
			if (!worked) await new Promise(r => setTimeout(r, IDLE_MS));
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
	await closeOcr().catch(() => {});
	process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

main().catch(e => {
	console.error(`Doc extraction worker failed to start: ${e.message}`);
	process.exit(1);
});
