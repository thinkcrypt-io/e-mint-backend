import { Schema } from 'mongoose';
import { currentScope, scopeKey } from './tenantScope.function.js';

/**
 * What every public API call needs about its project (its models, its endpoints), read once and shared by the calls that
 * come together. Each call used to read all of it again, up to four times: a storefront's burst of a few hundred calls
 * held hundreds of copies and ran the server out of memory (2026-12-27).
 *
 * Kept a few seconds, and dropped at once when this process writes one of them (`forgetsScopeReads` on their schemas).
 * Another process's write (a script) shows within TTL_MS. What comes back is shared: never change it.
 */
const TTL_MS = 5000;
const kept = new Map<string, Promise<any>>();

export const sharedRead = <T>(name: string, read: () => Promise<T>): Promise<T> => {
	if (!currentScope()?.project) return read();
	const key = `${scopeKey()}:${name}`;
	const hit = kept.get(key);
	if (hit) return hit;
	const drop = () => {
		if (kept.get(key) === p) kept.delete(key);
	};
	const p: Promise<T> = read();
	kept.set(key, p);
	p.then(() => setTimeout(drop, TTL_MS).unref(), drop);
	return p;
};

export const forgetScopeReads = () => kept.clear();

/** An endpoint's own call counter, written on every call: nothing anyone shares. */
const onlyStats = (update: any) => {
	const keys = Object.entries(update || {}).flatMap(([op, v]: any) => (op.startsWith('$') ? Object.keys(v || {}) : [op]));
	return keys.length > 0 && keys.every(k => k.startsWith('stats.') || k === 'updatedAt' || k === 'createdAt');
};

/** Schema plugin: a write to this collection drops what's shared. */
export const forgetsScopeReads = (schema: Schema) => {
	for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete', 'deleteOne', 'deleteMany'])
		schema.post(op as any, { query: true, document: false } as any, function (this: any) {
			if (!onlyStats(this.getUpdate?.())) forgetScopeReads();
		});
	schema.post('save', forgetScopeReads);
	schema.post('insertMany', forgetScopeReads);
};
