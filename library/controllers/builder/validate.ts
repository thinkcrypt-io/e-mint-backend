import Joi from 'joi';
import mongoose from 'mongoose';
import { ACCESS_KEYS, isAccessRestricted } from '../../functions/recordAccess.function.js';
import { settingsToData } from '../../functions/routeRegistry.function.js';
import { FieldInfo, checkFormula, format, isDateFormulaSchema, isFormulaType, linkedModelOf, parse, refsOf, sectionFieldInfo, subFieldsOf } from '../../functions/formula.function.js';
import { ruleSchema, rulesSchema } from '../../functions/formRules.function.js';
import { linkedRulesSchema } from '../../functions/linkedRelationships.function.js';

/**
 * What a draft may contain, and the safety rules that keep a published
 * settings file from widening what the API exposes.
 *
 * Published settings drive the admin API — `edit` is the allowlist of
 * writable fields, `exclude` hides a field from every read, `populate` pulls
 * in other collections — so a careless or malicious publish could make a
 * password writable or readable. These rules make that impossible rather than
 * merely discouraged.
 */

/** Routes whose settings stay exactly as the code has them. */
export const PROTECTED_ROUTES = new Set(['admins', 'adminroles', 'permissions', 'roles', 'builder']);

const SENSITIVE_FIELD = /pass(word)?|token|secret|api_?key|apikey|private|otp|salt|hash/i;

const FIELD_TYPES = [
	'string',
	'email',
	'uri',
	'date',
	'text',
	'number',
	'boolean',
	'object',
	'array',
	'array-string',
	'array-number',
	'array-object',
	'date-only',
	'tag',
	// In use by a settings file; buildValidator treats both as a string.
	'mixed',
	'profit',
];

const fieldSchema = Joi.object({
	key: Joi.string().trim().min(1).required(),
	title: Joi.string().allow(''),
	type: Joi.string().valid(...FIELD_TYPES),
	sort: Joi.boolean(),
	search: Joi.boolean(),
	edit: Joi.boolean(),
	unique: Joi.boolean(),
	required: Joi.boolean(),
	trim: Joi.boolean(),
	allowNull: Joi.boolean(),
	insertOnly: Joi.boolean(),
	exclude: Joi.boolean(),
	min: Joi.number(),
	max: Joi.number(),
	// A list for a component's links (CMS-03b): one entry per link inside it.
	populate: Joi.alternatives(Joi.string(), Joi.object(), Joi.array().items(Joi.object()).max(40)),
	// Worked out from linked records on read, never stored (rollups.function).
	rollup: Joi.object({
		// Empty while it's being set up — checkSettings names what's missing.
		from: Joi.string().allow('').required(),
		via: Joi.string().allow('').required(),
		value: Joi.string().allow(''),
		op: Joi.string().valid('count', 'sum', 'avg', 'min', 'max').required(),
		where: Joi.array()
			.items(
				Joi.object({
					field: Joi.string().required(),
					op: Joi.string().valid('is', 'not', 'in', 'gt', 'gte', 'lt', 'lte', 'contains', 'empty', 'filled').required(),
					value: Joi.alternatives(Joi.string().allow(''), Joi.number(), Joi.boolean(), Joi.array().items(Joi.string())),
				})
			)
			.max(10),
		match: Joi.string().valid('all', 'any'),
	}),
	// Conditional read-only: changeable until the record meets these (all of
	// them) — a bill's status locks once it is void or paid. fieldLocks.function.
	lockWhen: Joi.array()
		.items(
			Joi.object({
				field: Joi.string().required(),
				op: Joi.string().valid('is', 'not', 'in', 'gt', 'gte', 'lt', 'lte', 'contains', 'empty', 'filled').required(),
				value: Joi.alternatives(Joi.string().allow(''), Joi.number(), Joi.boolean(), Joi.array().items(Joi.string())),
			})
		)
		.max(10),
	// How lockWhen combines: all (default) or any — "status is void" or "status is paid".
	lockMatch: Joi.string().valid('all', 'any'),
	// Presentation for the admin (label, input type, table cell, options…) —
	// free-form, as it is in the settings files.
	schema: Joi.object().unknown(true),
}).unknown(true);

export const settingsDraftSchema = Joi.object({
	fields: Joi.array().items(fieldSchema).required(),
});

const optionSchema = Joi.object({ value: Joi.any(), label: Joi.any() }).unknown(true);

const filterSchema = Joi.object({
	name: Joi.string().trim().required(),
	field: Joi.string().allow(''),
	type: Joi.string().valid('text', 'select', 'multi-select', 'boolean', 'range', 'date').required(),
	label: Joi.string().allow(''),
	title: Joi.string().allow(''),
	roles: Joi.array().items(Joi.string()),
	category: Joi.string().valid('default', 'model', 'distinct'),
	key: Joi.string().allow(''),
	model: Joi.string().allow(''),
	options: Joi.array().items(optionSchema),
});

const STEP_KEY = /^[A-Za-z0-9_-]{1,40}$/;

const formSectionSchema = Joi.object({
	sectionTitle: Joi.string().allow(''),
	description: Joi.string().allow(''),
	fields: Joi.array().items(Joi.alternatives(Joi.string(), Joi.array().items(Joi.string()))),
	// Shown only when this holds — the whole section hides (formRules.function rulesOf).
	showIf: ruleSchema,
	// Form in pages (docs/multi-page-forms): the page this section is on (a formSteps.steps key;
	// none or unknown → the last page), and whether it sits in the page's side column.
	step: Joi.string().pattern(STEP_KEY).allow(''),
	side: Joi.boolean(),
}).unknown(true);

/**
 * Form in pages (docs/multi-page-forms): the add / edit page as steps. Steps group the
 * form's sections (each section names its `step`); they hold no fields of their own.
 */
const formStepsSchema = Joi.object({
	enabled: Joi.boolean(),
	// End with a Review step that sums up the entries.
	review: Joi.boolean(),
	// The page the Review summary sits on, above its sections (a step key, not the first); none → its own last page
	// (MF-08: "Review & finalize" — the summary, then the status, then Save).
	reviewOn: Joi.string().pattern(STEP_KEY).allow(''),
	steps: Joi.array()
		.items(
			Joi.object({
				key: Joi.string().pattern(STEP_KEY).required(),
				title: Joi.string().trim().min(1).max(60).required(),
				description: Joi.string().allow('').max(200),
			})
		)
		.max(12)
		.unique('key'),
});

// A view section's items: an own field, fields of a referenced record, or a
// list of records in another route that reference this one.
const viewItemSchema = Joi.alternatives(
	Joi.string(),
	Joi.object({
		field: Joi.string().required(),
		show: Joi.array().items(Joi.string()).min(1).required(),
		label: Joi.string().allow(''),
	}),
	Joi.object({
		related: Joi.string().required(),
		foreignField: Joi.string().required(),
		title: Joi.string().allow(''),
		columns: Joi.array().items(Joi.string()).min(1).required(),
		limit: Joi.number().integer().min(1).max(50),
	})
);

const viewSectionSchema = Joi.object({
	title: Joi.string().allow(''),
	description: Joi.string().allow(''),
	columns: Joi.number().integer().min(1).max(3),
	fields: Joi.array().items(viewItemSchema).required(),
	// Shown only when this holds, against the record (viewDocument.controller).
	showIf: ruleSchema,
	// Leave out fields with no value (and linked lists with no records).
	hideEmpty: Joi.boolean(),
	// A "Copy details" button: the section's fields as "Title: value" lines.
	copy: Joi.boolean(),
});

// A tab on the detail page, after Overview: another route's records that
// reference this one (e.g. an author's blogs), paged.
const viewTabSchema = Joi.object({
	related: Joi.string().required(),
	// Linked either way: their field points at this record, or this record's field holds them.
	foreignField: Joi.string(),
	localField: Joi.string(),
	title: Joi.string().allow(''),
	description: Joi.string().allow('').max(300),
	display: Joi.string().valid('table', 'cards'),
	columns: Joi.array().items(Joi.string()).min(1).required(),
	pageSize: Joi.number().integer().min(5).max(100),
	// An add button on the tab (default on): creates one of `related` already
	// linked to this record. Only for `foreignField` tabs — see getViewTab.
	allowAdd: Joi.boolean(),
	addLabel: Joi.string().allow('').max(60),
	// How `where` combines: all (default) or any.
	match: Joi.string().valid('all', 'any'),
	// Reached through a route in between (a client's documents, through its
	// projects): `via` links that route to this record; foreignField /
	// localField then link the tab's records to it. The add button is muted.
	// Conditions every listed record must meet ("status is due") — a "Due
	// bills" tab beside "All bills". `is` conditions also fill the add form.
	where: Joi.array()
		.items(
			Joi.object({
				field: Joi.string().required(),
				op: Joi.string().valid('is', 'not', 'in', 'gt', 'gte', 'lt', 'lte', 'contains', 'empty', 'filled').required(),
				value: Joi.alternatives(Joi.string().allow(''), Joi.number(), Joi.boolean(), Joi.array().items(Joi.string())),
			})
		)
		.max(10),
	via: Joi.object({
		route: Joi.string().required(),
		foreignField: Joi.string(),
		localField: Joi.string(),
	}).xor('foreignField', 'localField'),
}).xor('foreignField', 'localField');

export const configDraftSchema = Joi.object({
	fields: Joi.array().items(Joi.string()),
	table: Joi.array().items(Joi.string()),
	form: Joi.array().items(formSectionSchema),
	formSteps: formStepsSchema,
	// Title, buttons, export, row menu, bulk menu… — the same free-form object
	// as a config file's `route`.
	route: Joi.object().unknown(true),
	view: Joi.array().items(viewSectionSchema),
	viewTabs: Joi.array().items(viewTabSchema),
	// Conditional form fields: { field: rule } — shown only while the rule holds.
	formRules: rulesSchema,
	// The same for the record page and quick view: { field: rule }.
	viewRules: rulesSchema,
	filters: Joi.array().items(filterSchema),
	// Somebody set this page's filters: a project shows them instead of all its model gives (getFilters, WO-63).
	ownFilters: Joi.boolean(),
	// Saving a record changes the records it picks (linkedRelationships.function.ts).
	linkedRelationships: linkedRulesSchema,
});

/** Keys a settings field may use: what the code declares plus the model's paths. */
const allowedKeys = (model: mongoose.Model<any> | undefined, codeSettings: Record<string, any>) => {
	const keys = new Set(Object.keys(codeSettings || {}));
	model?.schema.eachPath((path: string) => keys.add(path));
	Object.keys((model?.schema as any)?.virtuals || {}).forEach(v => keys.add(v));
	return keys;
};

/**
 * System fields, generated and read-only: when the record was created, and on
 * an access-restricted model its owner, privacy and access list. The history,
 * the default sort and access control depend on them, so they're always
 * exactly as the code (or the model builder) generates them — a draft can't
 * change or remove them. `withSystemFields` puts them back rather than
 * refusing the draft; `checkSettings` is the safety net behind it.
 */
export const LOCKED_PROPS = ['type', 'required', 'unique', 'edit', 'exclude', 'populate'];
export const LOCKED_SCHEMA_PROPS = ['type', 'model', 'renderIf', 'options', 'menuKey', 'labelKey', 'modelAddOn', 'tableKey', 'tableType', 'viewType', 'viewKey'];

export const lockedKeys = (model: mongoose.Model<any> | undefined, codeSettings: Record<string, any>) => [
	...(model?.schema?.path('createdAt') && codeSettings?.createdAt ? ['createdAt'] : []),
	...(isAccessRestricted(model) ? ACCESS_KEYS.filter(k => codeSettings?.[k]) : []),
];
/** Kept for callers that ask which fields can't be removed: the same fields. */
export const keptKeys = lockedKeys;

const isFormula = (f: any) => isFormulaType(f?.schema?.type);
/** A Formula (date) (docs/date-formulas): its own type, `dateformula`. */
const isDateFormula = (f: any) => isDateFormulaSchema(f?.schema);

/** A formula written out tidily (`total-paid` → `total - paid`) — as typed when it doesn't parse, so checkSettings can say why. */
const tidy = (src: any) => {
	const text = typeof src === 'string' ? src.trim() : '';
	try {
		return text ? format(parse(text)) : '';
	} catch {
		return text;
	}
};

/**
 * A formula field is calculated, never typed: stored as a number (a Date
 * formula as a date), not editable, not required, and drawn as one in tables
 * and views.
 */
export const withFormulaFields = (data: any) => {
	if (!Array.isArray(data?.fields) || !data.fields.some(isFormula)) return data;
	return {
		...data,
		fields: data.fields.map((f: any) =>
			isFormula(f)
				? {
						...f,
						type: isDateFormula(f) ? 'date' : 'number',
						edit: false,
						required: false,
						schema: {
							...f.schema,
							formula: tidy(f.schema.formula),
							isRequired: false,
							tableType: isDateFormula(f) ? 'date' : 'number',
							viewType: isDateFormula(f) ? 'date' : 'number',
						},
				  }
				: f
		),
	};
};

/** Autofill (docs/autofill AF-09) is a setting on any field: `schema.fillFrom`. */
const isAutofill = (f: any) => !!f?.schema?.fillFrom;
const SENSITIVE_SOURCE = /pass(word)?|token|secret|api_?key|apikey|private|otp|salt|hash/i;

/** A read-only autofill (docs/autofill) is set by the server: never changeable, never required. */
export const withAutofillFields = (data: any) => {
	if (!Array.isArray(data?.fields) || !data.fields.some((f: any) => f?.schema?.fillFrom?.readonly)) return data;
	return {
		...data,
		fields: data.fields.map((f: any) =>
			f?.schema?.fillFrom?.readonly ? { ...f, edit: false, required: false, schema: { ...f.schema, isRequired: false } } : f
		),
	};
};

/** Can a field storing `to` hold a copy of one storing `from`? */
const autofillFits = (to: any, from: any) => {
	if (to.instance === 'Number' || to.instance === 'Date' || to.instance === 'Boolean') return to.instance === from.instance;
	if (to.instance === 'ObjectId' || to.instance === 'ObjectID') return from.instance === 'ObjectId' || from.instance === 'ObjectID';
	if (to.instance === 'Array') return from.instance === 'String' || from.instance === 'Array';
	return from.instance !== 'ObjectId' && from.instance !== 'ObjectID' && from.instance !== 'Boolean' && from.instance !== 'Array';
};

/** What a formula may use: the other fields, and whether each holds a number. */
export const formulaFieldInfo = (fields: any[], model?: mongoose.Model<any>): FieldInfo[] =>
	fields.flatMap((f: any) => {
		// A list of rows is only usable through sum() / avg() / count(); a section's values as `section.value`.
		const inside = sectionFieldInfo(f.key, f);
		if (inside.some(x => x.list)) return inside;
		const path: any = model?.schema?.path(f.key);
		const date = isDateFormula(f) || f.type === 'date' || path?.instance === 'Date';
		const numeric = !date && (isFormula(f) || f.type === 'number' || path?.instance === 'Number');
		// A link: the linked record's numbers and dates, read as `tax.amount` when the formula is calculated.
		const Linked = linkedModelOf(model, f.key);
		const linked: FieldInfo[] = Linked
			? Object.entries<any>(Linked.schema.paths)
					.filter(([k, p]) => (p.instance === 'Number' || p.instance === 'Date') && !k.includes('.') && !k.startsWith('_'))
					.map(([k, p]) => ({
						key: `${f.key}.${k}`,
						label: `${f.title || f.key} › ${k}`,
						numeric: p.instance === 'Number',
						...(p.instance === 'Date' && { date: true }),
						linked: f.key,
					}))
			: [];
		return [{ key: f.key, label: f.title, numeric, ...(date && { date: true }), ...(isFormula(f) && { formula: f.schema?.formula }) }, ...inside, ...linked];
	});

/** A settings draft with its system fields exactly as generated — changed ones restored, missing ones added back. */
export const withSystemFields = (dataIn: any, model: mongoose.Model<any> | undefined, codeSettings: Record<string, any>) => {
	const data = withAutofillFields(withFormulaFields(dataIn));
	const keys = lockedKeys(model, codeSettings);
	if (!keys.length || !Array.isArray(data?.fields)) return data;
	const generated = new Map(settingsToData(codeSettings).fields.map((f: any) => [f.key, f]));
	const fields = data.fields.map((f: any) => (keys.includes(f?.key) ? generated.get(f.key) : f));
	for (const k of keys) if (!fields.some((f: any) => f?.key === k)) fields.push(generated.get(k));
	return { ...data, fields };
};

const BOOLEAN_PROPS = new Set(['required', 'unique', 'edit', 'exclude']);
const norm = (prop: string, v: any) => (BOOLEAN_PROPS.has(prop) ? !!v : v === undefined || v === '' ? null : v);
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

/** How a locked field in a draft differs from how it's fixed — empty when it doesn't. */
export const lockedChanges = (field: any, code: any): string[] => {
	const changed = LOCKED_PROPS.filter(p => !same(norm(p, field?.[p] ?? (p === 'type' ? 'string' : undefined)), norm(p, code?.[p] ?? (p === 'type' ? 'string' : undefined))));
	const schemaChanged = LOCKED_SCHEMA_PROPS.filter(p => !same(norm(p, field?.schema?.[p]), norm(p, code?.schema?.[p])));
	return [...changed, ...schemaChanged.map(p => (p === 'type' ? 'input' : p))];
};

/**
 * Problems with a settings draft, compared with the route's code settings.
 * An empty list means it's safe to save or publish.
 */
export const checkSettings = ({
	route,
	data,
	model,
	codeSettings,
}: {
	route: string;
	data: any;
	model?: mongoose.Model<any>;
	codeSettings: Record<string, any>;
}): string[] => {
	const problems: string[] = [];

	if (PROTECTED_ROUTES.has(route)) {
		problems.push(`Settings for '${route}' can't be changed from the builder — it controls access.`);
		return problems;
	}

	const allowed = allowedKeys(model, codeSettings);
	const seen = new Set<string>();
	const locked = lockedKeys(model, codeSettings);
	const present = new Set((data?.fields || []).map((f: any) => f?.key));
	for (const key of locked) if (!present.has(key)) problems.push(`'${key}' is a system field and can't be removed.`);

	for (const field of data?.fields || []) {
		const { key } = field;
		if (seen.has(key)) problems.push(`'${key}' is listed twice.`);
		seen.add(key);

		// A rollup is worked out from linked records, not stored: a new name, never one the model stores.
		if (field.rollup) {
			if (!field.rollup.from || !field.rollup.via) problems.push(`'${key}': pick the linked records it's worked out from.`);
			if (model?.schema?.path(key)) problems.push(`'${key}' is stored by the model, so it can't be worked out from linked records — pick a new name.`);
			if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) problems.push(`'${key}': a field name is letters, digits and _, starting with a letter.`);
			if (field.rollup.op !== 'count' && !field.rollup.value) problems.push(`'${key}': pick the field to ${field.rollup.op === 'avg' ? 'average' : field.rollup.op === 'sum' ? 'add up' : `take the ${field.rollup.op} of`}.`);
			if (field.edit) problems.push(`'${key}' is worked out, so it can't be changeable.`);
			if (field.required) problems.push(`'${key}' is worked out, so it can't be required.`);
		} else if (!allowed.has(key)) problems.push(`'${key}' is not a field of this model.`);

		const code = codeSettings?.[key] || {};
		if (locked.includes(key)) {
			const changed = lockedChanges(field, code);
			if (changed.length) problems.push(`'${key}' is a system field: its ${changed.join(', ')} can't change.`);
		}
		if (SENSITIVE_FIELD.test(key)) {
			if (field.edit && !code.edit) problems.push(`'${key}' is sensitive and can't be made editable.`);
			if (code.exclude && !field.exclude) problems.push(`'${key}' is sensitive and must stay excluded.`);
			if (field.search && !code.search) problems.push(`'${key}' is sensitive and can't be made searchable.`);
		}

		if (isFormula(field)) {
			const path: any = model?.schema?.path(key);
			const date = isDateFormula(field);
			if (path && path.instance !== (date ? 'Date' : 'Number'))
				problems.push(`'${key}' can't be a ${date ? 'date ' : ''}formula: the model stores it as ${String(path.instance).toLowerCase()}, not a ${date ? 'date' : 'number'}.`);
			if (locked.includes(key)) problems.push(`'${key}' is a system field and can't be a formula.`);
			const checked = checkFormula(field.schema?.formula || '', formulaFieldInfo(data.fields, model), key, date ? 'date' : 'number');
			if (!checked.ok) problems.push(`'${key}' formula: ${checked.errors.map(e => e.message).join('; ')}`);
		}

		// Autofill (docs/autofill): copies a field of the record picked in another field of this page.
		if (isAutofill(field)) {
			const ff = field.schema.fillFrom;
			const link = ff?.from && data.fields.find((x: any) => x?.key === ff.from);
			const Linked = ff?.from && model ? linkedModelOf(model, ff.from) : null;
			if (locked.includes(key)) problems.push(`'${key}' is a system field and can't be an autofill.`);
			if (['formula', 'dateformula', 'password', 'section-object', 'section-data-array', 'editor'].includes(field.schema?.type) || isFormula(field)) problems.push(`'${key}' can't autofill: pick a plain field (text, number, date, yes/no, choice or link).`);
			if (!ff?.from || !String(ff?.formula || '').trim()) problems.push(`'${key}' autofill: pick the link it copies from and what to take.`);
			else if (!link || !link.schema?.model) problems.push(`'${key}' autofill: '${ff.from}' isn't a link field of this page.`);
			else {
				try {
					const tree = parse(ff.formula);
					const refs = [...refsOf(tree)];
					if (!refs.length) problems.push(`'${key}' autofill: say what to take from '${ff.from}'.`);
					const bad = refs.find(r => SENSITIVE_SOURCE.test(r));
					if (bad) problems.push(`'${key}' autofill: '${bad}' is a hidden field and can't be copied.`);
					// The source fits the field (D11): a number from a number, a date from a date, text from anything that reads as text.
					const to: any = model?.schema?.path(key);
					if (!bad && Linked && to) {
						if (tree.t === 'ref') {
							const from: any = Linked.schema.path(tree.key.split('.')[0]);
							if (!from) problems.push(`'${key}' autofill: the linked model has no '${tree.key}'.`);
							else if (!autofillFits(to, from)) problems.push(`'${key}' autofill: it stores ${String(to.instance).toLowerCase()}, but '${tree.key}' is ${String(from.instance).toLowerCase()} — pick a matching field.`);
						} else if (!['Number', 'String'].includes(to.instance)) problems.push(`'${key}' autofill: a formula gives a number, so it can only fill a number or text field.`);
					}
				} catch (e: any) {
					problems.push(`'${key}' autofill: ${e?.message || 'what it copies isn’t a field or a formula'}`);
				}
				// Conditions name real fields: this page's, or `@.field` of the picked record.
				for (const c of ff.when || []) {
					const k = String(c?.field || '');
					if (k.startsWith('@.')) {
						if (Linked && !Linked.schema.path(k.slice(2).split('.')[0])) problems.push(`'${key}' autofill: its condition names '${k.slice(2)}', which the linked model doesn't have.`);
					} else if (!data.fields.some((x: any) => x?.key === k.split('.')[0])) problems.push(`'${key}' autofill: its condition names '${k}', which isn't a field of this page.`);
				}
			}
			if (ff?.readonly && (field.edit || field.required)) problems.push(`'${key}' is set by the server, so it can't be changeable or required.`);
		}

		// A section's own fields: each must be a path the model stores under it
		// (a sub-schema drops anything else), and a row formula must check out
		// against the other values of its row.
		const subs = subFieldsOf(field);
		if (subs.length) {
			const path: any = model?.schema?.path(key);
			const sub: any = path?.schema;
			for (const x of subs) {
				const stored: any = sub?.path(x.name);
				if (sub && !stored) problems.push(`'${key}.${x.name}' isn't stored by the model — its rows hold ${Object.keys(sub.paths).filter(k => k !== '_id').join(', ')}.`);
				if (x.type === 'formula') {
					if (stored && stored.instance !== 'Number')
						problems.push(`'${key}.${x.name}' can't be a formula: the model stores it as ${String(stored.instance).toLowerCase()}, not a number.`);
					const checked = checkFormula(
						x.formula || '',
						subs.map((y: any) => ({ key: y.name, label: y.label, numeric: y.type === 'number' || y.type === 'formula', ...(y.type === 'formula' && { formula: y.formula }) })),
						x.name
					);
					if (!checked.ok) problems.push(`'${key}.${x.name}' formula: ${checked.errors.map(e => e.message).join('; ')}`);
				}
			}
		}

		// '+field' in a populate select forces a `select: false` field (a
		// password) out of the other collection.
		const selects = (Array.isArray(field.populate) ? field.populate : [field.populate]).map((p: any) => (p && typeof p === 'object' ? p.select : undefined));
		if (selects.some((select: any) => typeof select === 'string' && /(^|\s)\+/.test(select)))
			problems.push(`'${key}' populate can't force hidden fields ('+…') into the result.`);
	}

	return problems;
};

export const validateDraft = (kind: 'settings' | 'config', draft: any) => {
	const schema = kind === 'settings' ? settingsDraftSchema : configDraftSchema;
	const { error, value } = schema.validate(draft, { abortEarly: false });
	return { error: error?.details.map(d => d.message) || null, value };
};
