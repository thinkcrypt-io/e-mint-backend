/**
 * The order a table lists its records in, made exact: rows that tie on the
 * sorted field (the same status, one import's createdAt) need a fixed order of
 * their own, or MongoDB breaks the tie differently on every page — rows then
 * repeat on one page and never show on another — and "the next record" means
 * nothing (getStack.controller.ts).
 */
export type SortSpec = Record<string, 1 | -1>;

const DEFAULT: SortSpec = { createdAt: -1 };

/** `?sort=-createdAt` / `status -name` as a sort document; the default when it isn't one. */
const parse = (sort: any): SortSpec => {
	const spec: SortSpec = {};
	for (const part of typeof sort === 'string' ? sort.split(/\s+/) : []) {
		const field = part.replace(/^[-+]/, '');
		if (/^\w+(\.\w+)*$/.test(field)) spec[field] = part.startsWith('-') ? -1 : 1;
	}
	return Object.keys(spec).length ? spec : { ...DEFAULT };
};

const byCreatedAt = (spec: SortSpec) => Object.keys(spec).join() === 'createdAt';

/**
 * What a list sorts by: the asked field, then `_id`. Sorting by createdAt alone
 * stays as it was — it reads an index (projectIndexes.function.ts), which
 * already keeps ties in one order, and a second key would stop it doing so.
 */
export const listSort = (sort: any): any => {
	if (typeof sort !== 'string' || !sort.trim()) return sort;
	const spec = parse(sort);
	return byCreatedAt(spec) || '_id' in spec ? sort : { ...spec, _id: 1 };
};

/** The same order written out in full, for working out a record's neighbours in it. */
export const stackSort = (sort: any): SortSpec => {
	const spec = parse(sort);
	if ('_id' in spec) return spec;
	// The createdAt index is newest first with ties oldest first; read backwards, both turn round.
	return { ...spec, _id: byCreatedAt(spec) && spec.createdAt === 1 ? -1 : 1 };
};
