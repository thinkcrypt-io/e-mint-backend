import { AsyncResource } from 'async_hooks';

/**
 * At most `max` requests worked on at once; the rest wait their turn, in order. A waiting request holds almost nothing,
 * one being worked on holds its records, so a crowd makes answers slower instead of running the server out of memory.
 * One that waited `waitMs` is told to come back (503): Heroku gives up on it at 30 seconds anyway.
 */
export const busyGate = ({ max, waitMs, skip }: { max: number; waitMs: number; skip?: (req: any) => boolean }) => {
	let working = 0;
	const line = new Set<() => void>();
	const release = () => {
		working -= 1;
		const [next] = line;
		if (next) {
			line.delete(next);
			next();
		}
	};
	return (req: any, res: any, next: any) => {
		if (skip?.(req)) return next();
		// Run later from another request's end: in its own async context, not that one's.
		const go = AsyncResource.bind(() => {
			working += 1;
			res.once('close', release);
			next();
		});
		if (working < max) return go();
		const leave = () => {
			clearTimeout(timer);
			line.delete(turn);
			res.off('close', leave);
		};
		const turn = () => {
			leave();
			go();
		};
		const timer = setTimeout(() => {
			leave();
			res.setHeader('Retry-After', 2);
			res.status(503).json({ message: 'Busy right now. Try again in a moment.', code: 'busy' });
		}, waitMs);
		// The caller went away while waiting.
		res.once('close', leave);
		line.add(turn);
	};
};
