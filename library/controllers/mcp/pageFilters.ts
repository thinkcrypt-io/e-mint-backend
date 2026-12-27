import { buildFilters } from '../builder/ai.controller.js';

/**
 * update_page's `filters` (WO-63) — the filter row above a page's table (config `filters`), as a list in order.
 * An item is a key: a filter already on the page (by its query key, so nothing set up in the page builder is lost),
 * or a field, which gets the filter its kind usually has. `<field>_exists`, or { field, type: "has-value" }, is a
 * Yes / No filter on whether the field is filled in — the list reads `email_exists=true` (filter.middleware).
 */
const HAS = '_exists';
/** One stored value that is either there or not: a list saved empty would count as filled in. */
const HAS_VALUE_KINDS = ['text', 'textarea', 'editor', 'email', 'url', 'uid', 'color', 'number', 'formula', 'date', 'dateformula', 'select', 'image', 'file', 'video', 'reference'];

export const FILTERS_HELP =
	'The filters above the table, in order (the first 4 show before “Show more filters”). Replaces the whole list: read it first with get_model (page.filters) and send back the `key` of each one that should stay. Each item is a key — a filter already there, or a field key, which gets the filter its kind usually has (choices for a select or a link, a range for a number, dates for a date, text otherwise) — or { field, label?, title?, type? }. type "has-value" is a Yes / No filter on whether the field is filled in: { field: "email", type: "has-value", label: "Has email" } lists only the records with an email. An empty list removes the filter row.';

export const queryKey = (f: any) => String(f?.field || f?.name || '');

/** What get_model shows of the page's filters. */
export const filtersView = (filters: any[] = []) =>
	filters.map(f => ({ key: queryKey(f), field: f.name, label: f.label || f.name, type: queryKey(f) === `${f.name}${HAS}` ? 'has-value' : f.type }));

export const filtersText = (filters: any[] = []) =>
	filtersView(filters)
		.map(f => `${f.label} [${f.key}]`)
		.join(', ');

type Ctx = { fields: any[]; current: any[]; generated: any[] };

export const pageFiltersOf = (raw: any, { fields, current, generated }: Ctx): { items?: any[]; problems?: string[] } => {
	if (!Array.isArray(raw)) return { problems: ['filters must be a list'] };
	if (raw.length > 40) return { problems: ['filters: 40 at most'] };
	const problems: string[] = [];
	const items: any[] = [];
	const text = (v: any) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');

	for (const entry of raw) {
		const it = typeof entry === 'string' ? { field: entry } : entry || {};
		const asked = text(it.field || it.key);
		if (!asked) {
			problems.push('A filter needs a field key');
			continue;
		}
		if (it.type !== undefined && it.type !== 'has-value') {
			problems.push(`${asked}: the only type to give is "has-value" — leave it out for the field’s usual filter`);
			continue;
		}
		const name = asked.endsWith(HAS) ? asked.slice(0, -HAS.length) : asked;
		const has = it.type === 'has-value' || asked.endsWith(HAS);
		const wanted = has ? `${name}${HAS}` : asked;
		const isHas = (f: any) => queryKey(f) === `${f.name}${HAS}`;
		let filter = current.find(f => queryKey(f) === wanted) || (!has && current.find(f => f.name === asked && !isHas(f)));
		if (!filter) {
			const field = fields.find(f => f.key === name);
			if (!field && name !== 'createdAt') {
				problems.push(`No field or filter “${asked}” on this page`);
				continue;
			}
			if (has) {
				if (!field || !HAS_VALUE_KINDS.includes(field.kind)) {
					problems.push(`${name}: a has-value filter doesn’t fit this kind of field`);
					continue;
				}
				const label = `Has ${String(field.label || name).toLowerCase()}`;
				filter = { name, field: wanted, type: 'boolean', label, title: `Filter by ${label.toLowerCase()}`, category: 'default' };
			} else {
				filter = buildFilters([name], { fields }, generated)[0];
				if (!filter) {
					problems.push(`${name}: this kind of field can’t be filtered`);
					continue;
				}
			}
		}
		const label = text(it.label);
		const title = text(it.title) || (label && `Filter by ${label.toLowerCase()}`);
		filter = { ...filter, ...(label && { label }), ...(title && { title }) };
		if (!items.some(f => queryKey(f) === queryKey(filter))) items.push(filter);
	}
	return problems.length ? { problems } : { items };
};
