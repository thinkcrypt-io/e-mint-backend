import { Response } from 'express';
import { recordProjectEvent } from '../../functions/recordHistory.function.js';
import Joi from 'joi';
import mongoose from 'mongoose';
import { ModelDefinition, RouteConfig, RouteSettings, RouteVersion } from '../../models/builder/_index.js';
import ComponentDefinition from '../../models/builder/componentDefinition.model.js';
import Permission from '../../models/permissions/model.js';
import SidebarItem from '../../models/sidebaritems/model.js';
import SidebarCategory from '../../models/sidebarcategories/model.js';
import Counter from '../../../models/counter/counter.model.js';
import SiteWidgets from '../../models/tenancy/siteWidgets.model.js';
import { configToData, displayModelName, listModelFields, scopedModelNames, settingsToData } from '../../functions/routeRegistry.function.js';
import { checkSettings, validateDraft, withSystemFields } from './validate.js';
import { checkLinkedRelationships } from './linkedCheck.js';
import { ACCESS_KEYS, PRIVACY_VALUES } from '../../functions/recordAccess.function.js';
import { fieldsOfRule } from '../../functions/formRules.function.js';
import { LOCK_OPS } from '../../functions/fieldLocks.function.js';
import { checkFormula, formulaPipeline, formulasOf, parse, recalculateFormulas, refsOf, usesLinks } from '../../functions/formula.function.js';
import { ACCESS_FORM_SECTION, ACCESS_VIEW_SECTION } from '../../functions/dynamicModels.function.js';
import { invalidateRoute } from '../../functions/resolveRoute.function.js';
import { currentScope } from '../../functions/tenantScope.function.js';
import { MODEL_KEY, dropModelIndexes, syncProjectIndexes } from '../../functions/projectIndexes.function.js';
import {
	ARRAY_KINDS,
	ENUM_KINDS,
	FIELD_KINDS,
	NO_DEFAULT_KINDS,
	SECRET_KINDS,
	SECTION_KINDS,
	SUB_KINDS,
	COMPONENT_KINDS,
	NESTING_KINDS,
	formulaInfoOf,
	AUTOFILL_ABLE_KINDS,
	fillShapeOf,
	FORMULA_KINDS,
	numbersOfDef,
	REFERENCE_KINDS,
	defaultOf,
	enumOf,
	RESERVED_KEYS,
	TEXT_KINDS,
	Availability,
	ModelDef,
	buildSchema,
	checkAvailability,
	counterSlugFor,
	compileError,
	compiledModel,
	displayFieldOf,
	generateConfig,
	generateSettings,
	inProjectCollection,
	linkTargets,
	makeTargetLookup,
	nextCode,
	singular,
	syncDynamicModels,
	tidyFormula,
} from '../../functions/dynamicModels.function.js';

/**
 * /admin/api/builder/models — the model builder.
 *
 * A definition saved here becomes a Mongoose model and an admin route at once
 * (dynamicModels.function.ts). Its settings and config are generated from the
 * fields; once someone customizes them in the route builder, those published
 * copies are kept in step here: a field added to the model is added to them,
 * a removed one is taken out, a changed one is updated — so the route never
 * validates against, or shows, a field the model no longer has.
 */

// Same rule as the route builder's: a built model has no business holding secrets.
const SENSITIVE = /pass(word)?|token|secret|api_?key|apikey|private|otp|salt|hash/i;
const SELF = '__self__';

const fail = (res: Response, status: number, message: string, problems?: string[]) =>
	res.status(status).json({ message, ...(problems && { problems }) });

/** A refusal with a status and the problems behind it — thrown by the *Core functions, answered by the handlers. */
export class BuildError extends Error {
	status: number;
	problems?: string[];
	constructor(status: number, message: string, problems?: string[]) {
		super(message);
		this.status = status;
		this.problems = problems;
	}
}

const answer = (res: Response, e: any) => {
	if (e instanceof BuildError) return fail(res, e.status, e.message, e.problems);
	console.error(e?.message);
	return fail(res, 500, e?.message || 'Something went wrong');
};

const subFieldBase = {
	key: Joi.string()
		.pattern(/^[a-zA-Z][a-zA-Z0-9_]*$/)
		.max(40)
		.invalid(...RESERVED_KEYS)
		.required()
		.messages({
			'string.pattern.base': 'Field keys start with a letter and use only letters, digits and _',
			'any.invalid': '"{#value}" is reserved',
		}),
	label: Joi.string().allow('').max(80),
	kind: Joi.string()
		.valid(...FIELD_KINDS)
		.required(),
	required: Joi.boolean(),
	unique: Joi.boolean(),
	index: Joi.boolean(),
	default: Joi.any(),
	options: Joi.array()
		.items(Joi.object({ value: Joi.string().trim().min(1).max(80).required(), label: Joi.string().allow('').max(80) }))
		.unique('value')
		.max(200),
	ref: Joi.string().allow(''),
	min: Joi.number().allow(null),
	max: Joi.number().allow(null),
	showInTable: Joi.boolean(),
	searchable: Joi.boolean(),
	helper: Joi.string().allow('').max(200),
	// A reference's picker: which records it offers and what shows under their names.
	optionFilters: Joi.array().items(Joi.object({ field: Joi.string().max(60).required(), value: Joi.any(), op: Joi.string().max(10) }).unknown(true)).max(10),
	// Autofill on any field that can hold what it copies (docs/autofill AF-09): read-only switch, conditions (a field here, or `@.field` of the picked record).
	fillFrom: Joi.object({
		from: Joi.string().max(60).required(),
		formula: Joi.string().max(300).required(),
		readonly: Joi.boolean(),
		when: Joi.array().items(Joi.object({ field: Joi.string().max(80).required(), op: Joi.string().valid(...LOCK_OPS).required(), value: Joi.any() }).unknown(true)).max(10),
		match: Joi.string().valid('all', 'any'),
	}),
	pickerDetails: Joi.array().items(Joi.string().max(60)).max(5),
	formula: Joi.string().allow('').max(500),
	// A date formula's timing: worked out once (while empty), not on every save.
	calc: Joi.string().valid('once', ''),
	from: Joi.string().allow('').max(40),
	// A key-value field: the field of the record picked in `from` that lists its groups (docs/key-values).
	via: Joi.string().allow('').max(40),
	// …the Key values records it always shows, and those it shows when `from` holds a value (a choice, a picked record).
	groups: Joi.array().items(Joi.string().hex().length(24)).max(50),
	rules: Joi.array()
		.items(Joi.object({ value: Joi.string().allow('').max(200).required(), groups: Joi.array().items(Joi.string().hex().length(24)).max(50).required() }))
		.max(200),
	component: Joi.string().allow('').max(81),
	repeatable: Joi.boolean(),
	components: Joi.array().items(Joi.string().max(81)).max(50),
	// Image fields: the API sends { url, alt, caption, width, height, focal } (docs/cms D12).
	details: Joi.boolean(),
};

/** A section's own field: the same, minus links and nested sections. */
/** A list's rows may also hold a link to another model's records and autofill from it (docs/autofill D8). */
const ROW_KINDS = [...SUB_KINDS, 'reference'];
const subFieldSchema = Joi.object({ ...subFieldBase, kind: Joi.string().valid(...ROW_KINDS).required() });

const fieldSchema = Joi.object({
	...subFieldBase,
	fields: Joi.array()
		.items(subFieldSchema)
		.unique((a: any, b: any) => a.key.toLowerCase() === b.key.toLowerCase())
		.max(40)
		.messages({ 'array.unique': 'Two fields of a section have the same key' }),
	addLabel: Joi.string().allow('').max(40),
});

/** A tenant project model's public API (docs/multi-tenancy WO-11). */
export const PUBLIC_API = Joi.object({
	enabled: Joi.boolean().required(),
	actions: Joi.array().items(Joi.string().valid('list', 'get', 'create', 'update', 'delete')).unique().max(5).default([]),
	auth: Joi.string().valid('none', 'customer', 'key').default('none'),
	ownerOnly: Joi.boolean().default(false),
	/** Left out, the note it has is kept. */
	note: Joi.string().trim().allow('').max(300),
	/** Fields the public API never writes (the business sets them). Left out, the list it has is kept. */
	readOnlyFields: Joi.array().items(Joi.string().trim().min(1).max(60)).unique().max(100),
});

/**
 * What's wrong with a public API's read-only fields for a model with `fields`,
 * or null: each must be one of the model's fields, and when the API creates
 * records, a required one needs a default — the API never sends it, so every
 * create would fail.
 */
export const readOnlyProblem = (fields: any[], keys: string[] = [], actions: string[] = []) => {
	for (const k of keys) {
		const f = (fields || []).find((x: any) => x?.key === k);
		if (!f) return `“${k}” isn’t a field of this model, so it can’t be read-only`;
		const noDefault = f.default === undefined || f.default === null || f.default === '';
		if (actions.includes('create') && f.required && noDefault && f.kind !== 'formula' && f.kind !== 'dateformula' && !f.fillFrom?.readonly)
			return `${f.label || f.key} is required and has no default, and the public API can’t write it — every create would fail. Give it a default, or let the API write it.`;
	}
	return null;
};

/** A model's public API as saved: the request's values, keeping the note and read-only fields it has when they're left out. */
export const mergedPublicApi = (value: any, before: any) => ({
	...value,
	note: value.note ?? before?.note ?? '',
	readOnlyFields: value.readOnlyFields ?? before?.readOnlyFields ?? [],
});

const bodySchema = Joi.object({
	name: Joi.string().trim().max(60),
	route: Joi.string().trim().allow('').max(60),
	title: Joi.string().trim().min(1).max(80).required(),
	description: Joi.string().allow('').max(300),
	displayField: Joi.string().allow(''),
	kind: Joi.string().valid('collection', 'single'),
	draftAndPublish: Joi.boolean(),
	code: Joi.object({
		enabled: Joi.boolean(),
		prefix: Joi.string()
			.allow('')
			.pattern(/^[A-Za-z0-9]{0,10}$/)
			.messages({ 'string.pattern.base': 'The code prefix is up to 10 letters or digits' }),
		padding: Joi.number().integer().min(1).max(12),
		start: Joi.number().integer().min(0),
	}),
	access: Joi.object({
		enabled: Joi.boolean(),
		default: Joi.string().valid(...PRIVACY_VALUES),
	}),
	publicApi: PUBLIC_API,
	/** People can sign up and sign in as one of its records (docs/widgets W-25). */
	signIn: Joi.object({ enabled: Joi.boolean() }),
	fields: Joi.array()
		.items(fieldSchema)
		.unique((a: any, b: any) => a.key.toLowerCase() === b.key.toLowerCase())
		.min(1)
		.max(100)
		.required()
		.messages({ 'array.unique': 'Two fields have the same key', 'array.min': 'Add at least one field' }),
	active: Joi.boolean(),
	sidebar: Joi.object({ category: Joi.string().allow('', null) }),
}).options({ stripUnknown: true });

/** The kinds whose value can decide a key-value field's groups. */
const KV_SOURCES = ['reference', 'references', 'select', 'multiselect', 'boolean', 'text'];
/** The kinds a uid can be made from. */
const UID_SOURCES = ['text', 'email', 'url', 'select', 'textarea'];

/** Joi-valid body -> definition fields, plus the checks Joi can't express. */
const check = async (req: any, body: any, selfName: string, extraTargets: string[] = [], extraDefs: Pick<ModelDef, 'name' | 'fields'>[] = []) => {
	const { value, error } = bodySchema.validate(body, { abortEarly: false });
	if (error) return { problems: error.details.map(d => d.message.replace(/"/g, '')) };

	const problems: string[] = [];
	// `extraTargets`: models planned alongside this one (a feature build) that don't exist yet.
	const targetList = await linkTargets(req.app);
	const targets = new Set([...targetList.map(t => t.name), ...extraTargets]);
	// What a formula may read through a link: the linked model's numbers (this model's own, for a link to itself).
	const numbersOf = (ref?: string) =>
		ref === selfName
			? numbersOfDef({ fields: (value.fields || []) as any })
			: targetList.find(t => t.name === ref)?.numbers ?? (extraDefs.find(d => d.name === ref) && numbersOfDef(extraDefs.find(d => d.name === ref)!));

	/** The checks every field gets — a model's, or a section's own (`scope`: the fields its formulas may use). */
	const checkField = (f: any, name: string, scope: any[]) => {
		// A Password field is shown as dots, so its key may say what it holds.
		if (SECRET_KINDS.includes(f.kind)) {
			delete f.unique;
			delete f.index;
			delete f.searchable;
		} else if (SENSITIVE.test(f.key))
			problems.push(`${name}: fields that hold secrets need the Password kind — it's shown as dots until clicked`);
		if (['select', 'multiselect'].includes(f.kind) && !f.options?.length)
			problems.push(`${name}: add at least one allowed value`);
		if (!ENUM_KINDS.includes(f.kind) || !f.options?.length) delete f.options;
		if (FORMULA_KINDS.includes(f.kind)) {
			// Calculated, never typed: not required, not unique, no default.
			delete f.required;
			delete f.unique;
			f.formula = tidyFormula(f.formula);
			const date = f.kind === 'dateformula';
			const checked = checkFormula(f.formula || '', formulaInfoOf(scope, scope === value.fields ? numbersOf : undefined), f.key, date ? 'date' : 'number');
			if (!f.formula) problems.push(`${name}: write its formula`);
			else if (!checked.ok) problems.push(`${name}: ${checked.errors.map(e => e.message).join('; ')}`);
		} else delete f.formula;
		if (f.kind !== 'dateformula' || f.calc !== 'once') delete f.calc;
		// Autofill (docs/autofill): a setting on a field that can hold what it copies — a field of a record picked in this model, one hop, not a sensitive field.
		if (f.fillFrom) {
			const from = f.fillFrom.from;
			const link = from && scope.find((x: any) => x.key === from);
			if (!AUTOFILL_ABLE_KINDS.includes(f.kind)) problems.push(`${name}: a ${f.kind} field can’t autofill — use a text, number, date, yes/no, choice or link field`);
			else if (!link || link.kind !== 'reference') problems.push(`${name}: it copies from “${from}”, which isn't a link field of this model`);
			else {
				const formula = String(f.fillFrom.formula || '').trim();
				f.fillFrom = { ...f.fillFrom, from, formula };
				if (!f.fillFrom.readonly) delete f.fillFrom.readonly;
				if (!f.fillFrom.when?.length) (delete f.fillFrom.when, delete f.fillFrom.match);
				const src = (targetList.find(t => t.name === link.ref)?.kinds ?? (extraDefs.find(d => d.name === link.ref) && Object.fromEntries(extraDefs.find(d => d.name === link.ref)!.fields.map((x: any) => [x.key, { kind: x.kind, ref: x.ref }])))) as Record<string, { kind: string; ref?: string }> | undefined;
				try {
					const tree = parse(formula);
					const refs = refsOf(tree);
					if (!formula || !refs.size) problems.push(`${name}: say what to take from ${link.label || from} (a field, or a formula over its numbers)`);
					else if ([...refs].some(r => SENSITIVE.test(r))) problems.push(`${name}: it can’t copy ${[...refs].find(r => SENSITIVE.test(r))} — hidden fields can’t be copied`);
					else if (src) {
						const missing = [...refs].find(r => !src[r.split('.')[0]]);
						if (missing) problems.push(`${name}: ${link.label || from} has no field “${missing}”`);
						else if (tree.t === 'ref') {
							// The source fits the field (D11): a number from a number, a date from a date, text from anything that reads as text.
							const have = src[tree.key.split('.')[0]];
							const to = fillShapeOf(f.kind);
							const hv = fillShapeOf(have.kind);
							const fits = !hv || !to || (to === 'text' ? hv !== 'link' && hv !== 'boolean' : to === 'choice' ? hv === 'text' || hv === 'choice' : to === 'link' ? hv === 'link' && (!have.ref || !f.ref || have.ref === f.ref) : to === hv);
							if (!fits) problems.push(`${name}: it’s a ${f.kind} field, but ${link.label || from} › ${tree.key} is a ${have.kind} — pick a ${to === 'choice' ? 'text or choice' : to} field to copy`);
						} else if (!['number', 'text'].includes(fillShapeOf(f.kind) || '')) problems.push(`${name}: a formula gives a number, so it can only fill a number or text field`);
					}
				} catch (e: any) {
					problems.push(`${name}: ${e?.message || 'what it copies isn’t a field or a formula'}`);
				}
				// Conditions name real fields: this record's, or `@.field` of the picked record.
				for (const c of f.fillFrom.when || []) {
					const key = String(c.field || '');
					const onSource = key.startsWith('@.');
					if (onSource) {
						if (src && !src[key.slice(2).split('.')[0]]) problems.push(`${name}: its condition names “${key.slice(2)}”, which ${link.label || from} doesn’t have`);
					} else if (!scope.some((x: any) => x.key === key.split('.')[0])) problems.push(`${name}: its condition names “${key}”, which isn’t a field here`);
				}
			}
			if (f.fillFrom?.readonly) {
				// Set by the server: never typed, required, unique or defaulted.
				delete f.required;
				delete f.unique;
			}
			delete f.default;
		}
		if (f.kind === 'number' && f.options?.some((o: any) => !Number.isFinite(Number(o.value))))
			problems.push(`${name}: the allowed values of a number must be numbers`);
		// The default as the field stores it; one outside the allowed values would fail every create.
		if (NO_DEFAULT_KINDS.includes(f.kind)) delete f.default;
		else if (f.default !== undefined) {
			const d = defaultOf(f);
			if (d === undefined) delete f.default;
			else {
				f.default = d;
				const allowed = enumOf(f);
				const outside = allowed && (Array.isArray(d) ? d : [d]).filter(x => !allowed.includes(x as any));
				if (outside?.length) problems.push(`${name}: the default ${outside.join(', ')} isn't one of the allowed values`);
			}
		}
		if (typeof f.min === 'number' && typeof f.max === 'number' && f.min > f.max) problems.push(`${name}: min is above max`);
		// A uid is always unique, and made from a text-like field of the same model, or typed (docs/cms D2).
		if (f.kind === 'uid') {
			f.unique = true;
			delete f.index;
			delete f.default;
			if (f.from) {
				const src = scope.find((x: any) => x.key === f.from);
				if (!src || !UID_SOURCES.includes(src.kind)) problems.push(`${name}: it's made from “${f.from}”, which isn't a text, email, link or options field of this model`);
			} else delete f.from;
		} else if (f.kind === 'keyvalue') {
			// Key-value pairs (docs/key-values): keys from the groups a link of this model reaches.
			for (const k of ['unique', 'index', 'default', 'options', 'searchable']) delete f[k];
			// Its groups: always shown (`groups`), by the value of another field (`from` + `rules`), or the picked
			// record's own list (`from` link + `via`), or the picked records themselves (`from` link alone).
			const ids = (v: any) => [...new Set((Array.isArray(v) ? v : []).map(String).filter((x: string) => /^[a-f0-9]{24}$/i.test(x)))];
			f.groups = ids(f.groups);
			if (!f.groups.length) delete f.groups;
			f.rules = (Array.isArray(f.rules) ? f.rules : []).map((r: any) => ({ value: String(r?.value ?? '').trim(), groups: ids(r?.groups) })).filter((r: any) => r.value && r.groups.length);
			if (!f.rules.length) delete f.rules;
			const link = f.from && scope.find((x: any) => x.key === f.from);
			if (!f.from) {
				delete f.via;
				if (f.rules) problems.push(`${name}: pick the field whose value decides which groups show`);
				else if (!f.groups) problems.push(`${name}: pick the groups it always shows, or the field that decides them`);
			} else if (!link || !KV_SOURCES.includes(link.kind)) problems.push(`${name}: its groups depend on “${f.from}”, which isn't a link, choice, yes/no or text field of this model`);
			else if (f.rules) delete f.via;
			else if (!REFERENCE_KINDS.includes(link.kind)) problems.push(`${name}: say which groups show for each value of ${link.label || link.key}`);
			else if (f.via) {
				const kinds = (targetList.find(t => t.name === link.ref)?.kinds ??
					(extraDefs.find(d => d.name === link.ref) && Object.fromEntries(extraDefs.find(d => d.name === link.ref)!.fields.map((x: any) => [x.key, { kind: x.kind, ref: x.ref }])))) as Record<string, { kind: string; ref?: string }> | undefined;
				const via = kinds?.[f.via];
				if (kinds && (!via || !REFERENCE_KINDS.includes(via.kind as any)))
					problems.push(`${name}: ${link.label || link.key} has no link field “${f.via}” listing the groups`);
			} else delete f.via;
		} else {
			delete f.from;
			delete f.via;
		}
		if (f.kind !== 'keyvalue') (delete f.via, delete f.groups, delete f.rules);
	};

	// The components this scope has (docs/cms D3) — a component field must name one.
	const components = value.fields.some((f: any) => f.kind === 'component' || f.kind === 'blocks')
		? new Set((await ComponentDefinition.find({}, { uid: 1 }).lean()).map((c: any) => c.uid))
		: new Set<string>();

	for (const f of value.fields) {
		const name = f.label || f.key;
		if (f.kind === 'component') {
			if (!f.component) problems.push(`${name}: pick its component`);
			else if (!components.has(f.component)) problems.push(`${name}: there's no component “${f.component}” — make it under Build → Components first`);
			if (f.repeatable && typeof f.min === 'number' && typeof f.max === 'number' && f.min > f.max) problems.push(`${name}: min is above max`);
			if (!f.repeatable) {
				delete f.min;
				delete f.max;
				delete f.addLabel;
			}
			for (const k of ['fields', 'options', 'default', 'unique', 'index', 'formula', 'ref', 'from']) delete f[k];
			if (value.access?.enabled && ACCESS_KEYS.includes(f.key))
				problems.push(`${name}: “${f.key}” is used by access control — rename the field, or turn access off`);
			continue;
		}
		delete f.component;
		delete f.repeatable;
		// Content blocks (docs/cms D4): the components it takes, each made already.
		if (f.kind === 'blocks') {
			f.components = [...new Set((f.components || []).map((c: any) => String(c).toLowerCase()))];
			if (!f.components.length) problems.push(`${name}: pick the components it takes`);
			for (const c of f.components) if (!components.has(c)) problems.push(`${name}: there's no component “${c}” — make it under Build → Components first`);
			if (typeof f.min === 'number' && typeof f.max === 'number' && f.min > f.max) problems.push(`${name}: min is above max`);
			for (const k of ['fields', 'options', 'default', 'unique', 'index', 'formula', 'ref', 'from', 'addLabel']) delete f[k];
			continue;
		}
		delete f.components;
		if (SECTION_KINDS.includes(f.kind)) {
			if (!f.fields?.length) problems.push(`${name}: add at least one field to the section`);
			for (const x of f.fields || []) {
				if (x.kind === 'reference' || x.fillFrom) {
					if (f.kind !== 'sectionlist') problems.push(`${name} › ${x.label || x.key}: only the rows of a list can link to records or autofill`);
				}
				if (x.kind === 'reference') {
					if (x.ref === SELF) x.ref = selfName;
					if (!x.ref) problems.push(`${name} › ${x.label || x.key}: pick the model it links to`);
					else if (x.ref !== selfName && !targets.has(x.ref)) problems.push(`${name} › ${x.label || x.key}: ${x.ref} isn't a model with an admin route`);
				} else delete x.ref;
				// A row's formula uses the other values of the same row.
				checkField(x, `${name} › ${x.label || x.key}`, f.fields);
				delete x.unique;
				delete x.index;
			}
			delete f.unique;
			delete f.default;
			delete f.options;
			delete f.formula;
			if (f.kind !== 'sectionlist') delete f.addLabel;
			if (value.access?.enabled && ACCESS_KEYS.includes(f.key))
				problems.push(`${name}: “${f.key}” is used by access control — rename the field, or turn access off`);
			delete f.ref;
			continue;
		}
		delete f.fields;
		delete f.addLabel;
		if (value.access?.enabled && ACCESS_KEYS.includes(f.key))
			problems.push(`${name}: “${f.key}” is used by access control — rename the field, or turn access off`);
		if (REFERENCE_KINDS.includes(f.kind)) {
			if (f.ref === SELF) f.ref = selfName;
			if (!f.ref) problems.push(`${name}: pick the model it links to`);
			else if (f.ref !== selfName && !targets.has(f.ref)) problems.push(`${name}: ${f.ref} isn't a model with an admin route`);
		} else delete f.ref;
		checkField(f, name, value.fields);
		if (f.unique && (['boolean', 'editor', 'textarea'].includes(f.kind) || ARRAY_KINDS.includes(f.kind)))
			problems.push(`${name}: this kind of field can't be unique`);
	}
	if (value.displayField) {
		const df = value.fields.find((f: any) => f.key === value.displayField);
		if (value.displayField !== 'code' && !(df && TEXT_KINDS.includes(df.kind)))
			problems.push('The display field must be a text, email, link or select field — or the code');
		if (value.displayField === 'code' && !value.code?.enabled) problems.push('The display field is the code, but codes are off');
	}
	// Sign-in (W-25): a record per person, found by an email.
	if (value.signIn?.enabled) {
		if (value.kind === 'single') problems.push('A model that holds one record can’t hold accounts — people sign in as records of a list');
		if (!(value.fields || []).some((f: any) => f.kind === 'email' || f.kind === 'text'))
			problems.push('Add an Email field first — people sign in with it');
		// One sign-in model per project (W-26): kinds of people are told apart by a role field, not by models.
		if (currentScope()) {
			const other: any = await ModelDefinition.findOne({ 'signIn.enabled': true, active: { $ne: false }, name: { $ne: selfName } }, { title: 1, name: 1 }).lean();
			if (other)
				problems.push(
					`${other.title || other.name} is already the sign-in model — a project has one. Switch it off there first, or tell kinds of people apart with a Customer role field on ${other.title || other.name}`
				);
		}
	}
	return { value, problems };
};

/** A validated body as the definition it would be saved as — nothing is written. */
const draftDef = (value: any, a: Availability): ModelDef => ({
	name: a.name,
	route: a.route,
	collectionName: a.collectionName,
	title: value.title,
	description: value.description,
	permission: a.route,
	displayField: value.displayField || undefined,
	kind: value.kind,
	draftAndPublish: value.draftAndPublish,
	code: value.code,
	access: value.access,
	active: true,
	fields: (value.fields || []).map((f: any) =>
		REFERENCE_KINDS.includes(f.kind) && (f.ref === SELF || !f.ref) ? { ...f, ref: a.name } : f
	),
});

/** What a definition generates: its settings and config, as RouteSettings / RouteConfig data. */
const generated = async (app: any, def: ModelDef, extraDefs: ModelDef[] = []) => {
	const saved: ModelDef[] = (await ModelDefinition.find({ name: { $ne: def.name } }).lean()) as any;
	const extras = extraDefs.filter(d => d.name !== def.name && !saved.some(x => x.name === d.name));
	const settings = generateSettings(def, makeTargetLookup(app, [...saved, ...extras, def]));
	return {
		settingsObj: settings,
		settings: settingsToData(settings),
		config: configToData(
			generateConfig(def),
			Object.values(settings)
				.map((x: any) => x.filter)
				.filter(Boolean)
		),
	};
};

/**
 * Problems with settings / config a wizard sends along with a new model —
 * the same checks a route-builder publish runs, against the model that would
 * be created.
 */
export const checkCopies = async (app: any, def: ModelDef, settings: any, config: any) => {
	const problems: string[] = [];
	const out: { settings?: any; config?: any } = {};
	if (settings) {
		const { error, value } = validateDraft('settings', settings);
		if (error) problems.push(...error.map(e => `Settings: ${e}`));
		else {
			const { settingsObj } = await generated(app, def);
			const model = { schema: buildSchema(def) } as any;
			// System fields (createdAt; owner, privacy, access) are always as generated.
			const fixed = withSystemFields(value, model, settingsObj);
			const found = checkSettings({ route: def.route, data: fixed, model, codeSettings: settingsObj });
			if (found.length) problems.push(...found.map(e => `Settings: ${e}`));
			else out.settings = fixed;
		}
	}
	if (config) {
		const { error, value } = validateDraft('config', config);
		if (error) problems.push(...error.map(e => `Config: ${e}`));
		else out.config = { ...value, ...(value.route && { route: { ...value.route, path: def.route } }) };
	}
	return { problems, ...out };
};

/* ------------------------------------------------ keeping copies in step */

const keysOf = (d?: ModelDef | null) => [
	...(d?.code?.enabled ? ['code'] : []),
	...(d?.fields || []).map(f => f.key),
	...(d?.access?.enabled ? ACCESS_KEYS : []),
	...(d?.draftAndPublish ? ['_publishedAt'] : []),
];
const fieldOf = (d: ModelDef | null | undefined, key: string) => d?.fields.find(f => f.key === key);
const sig = (f: any) =>
	JSON.stringify(f ? [f.kind, f.label, f.required, f.unique, f.ref, f.options, f.min, f.max, f.helper, f.default, f.formula, f.calc, f.fields, f.addLabel, f.from, f.component, f.repeatable, f.components] : null);
/** What decides a field's input and cell: its kind, and whether it's limited to a list. */
const shapeOf = (f?: any) => (f ? `${f.kind}:${!!enumOf(f)}` : '');
/** Settings keys the model decides outright — dropped from a copy when the model no longer sets them. */
const MODEL_OWNED = ['value', 'options', 'helperText', 'formula', 'dataModel', 'section'];

/**
 * How a model change applies to a settings and a config object: a field added
 * to the model is added to them, a removed one taken out, a changed one
 * updated — and everything else in them (labels, columns, menus someone set)
 * left alone. `null` when the change touches no field.
 *
 * `extraDefs` are definitions not saved yet (the wizard's), so links to the
 * model being built resolve.
 */
const makePatchers = async (
	app: any,
	before: ModelDef | null,
	after: ModelDef,
	retarget: string[] = [],
	extraDefs: ModelDef[] = []
) => {
	const saved: ModelDef[] = (await ModelDefinition.find({}).lean()) as any;
	const extraNames = new Set(extraDefs.map(d => d.name));
	const defs = [...saved.filter(d => !extraNames.has(d.name)), ...extraDefs];
	const lookup = makeTargetLookup(app, defs);
	const generated = generateSettings(after, lookup);
	const genFields: any[] = settingsToData(generated).fields;
	const genByKey = new Map(genFields.map(f => [f.key, f]));
	const genFilters = configToData(
		null,
		Object.values(generated)
			.map((s: any) => s.filter)
			.filter(Boolean)
	).filters;

	const beforeKeys = keysOf(before);
	const afterKeys = keysOf(after);
	const removed = new Set(beforeKeys.filter(k => !afterKeys.includes(k)));
	const added = afterKeys.filter(k => !beforeKeys.includes(k));
	// A new kind, or a list added or taken away, changes the input and cell: the field is regenerated.
	const kindChanged = new Set(afterKeys.filter(k => fieldOf(before, k) && shapeOf(fieldOf(before, k)) !== shapeOf(fieldOf(after, k))));
	const changed = new Set([
		...afterKeys.filter(k => beforeKeys.includes(k) && sig(fieldOf(before, k)) !== sig(fieldOf(after, k))),
		...retarget,
	]);
	if (!removed.size && !added.length && !changed.size) return null;

	const insertBeforeCreated = (list: any[], items: any[], keyOf: (x: any) => string) => {
		const at = list.findIndex(x => keyOf(x) === 'createdAt');
		return at === -1 ? [...list, ...items] : [...list.slice(0, at), ...items, ...list.slice(at)];
	};

	const patchSettings = (data: any) => {
		if (!Array.isArray(data?.fields)) return data;
		let fields = data.fields
			.filter((f: any) => !removed.has(f.key))
			// A lock testing a removed field goes too ("is empty" would hold for good).
			.map((f: any) => {
				if (!Array.isArray(f.lockWhen) || !f.lockWhen.some((c: any) => removed.has(c?.field))) return f;
				const lockWhen = f.lockWhen.filter((c: any) => !removed.has(c?.field));
				const { lockWhen: _gone, ...rest } = f;
				return lockWhen.length ? { ...rest, lockWhen } : rest;
			})
			.map((f: any) => {
				const gen = genByKey.get(f.key);
				if (!gen || !changed.has(f.key)) return f;
				// A new kind invalidates everything kind-specific; otherwise the
				// model's facts win and the route builder's choices stay.
				if (kindChanged.has(f.key)) return gen;
				const schema = { ...(f.schema || {}), ...(gen.schema || {}) };
				for (const k of MODEL_OWNED) if (!(k in (gen.schema || {}))) delete schema[k];
				return { ...f, ...gen, schema };
			});
		fields = insertBeforeCreated(fields, added.map(k => genByKey.get(k)).filter(Boolean), (x: any) => x.key);
		return { ...data, fields };
	};

	// Access brings its own form and view section; its keys aren't added one by one.
	const accessAdded = added.includes('privacy') && !!after.access?.enabled;
	const newKeys = added.filter(k => k !== 'code' && !ACCESS_KEYS.includes(k));
	const viewKeys = added.filter(k => !ACCESS_KEYS.includes(k));
	/** A section emptied by this change goes too; one that was already empty was someone's choice. */
	const dropEmptied = (before: any[], after: any[]) => after.filter((s, i) => s.fields.length || !(before[i]?.fields || []).length);
	const patchConfig = (data: any) => {
		if (!data) return data;
		const out = { ...data };
		const strip = (list: any) => (Array.isArray(list) ? list.filter((k: any) => typeof k !== 'string' || !removed.has(k)) : list);
		if (Array.isArray(out.fields)) out.fields = insertBeforeCreated(strip(out.fields), added, (k: any) => k);
		// A condition on a removed field would hide its field for good: the rule goes, the field shows.
		if (out.formRules && typeof out.formRules === 'object') {
			const kept = Object.fromEntries(
				Object.entries(out.formRules).filter(
					([k, rule]: [string, any]) => !removed.has(k) && ![...fieldsOfRule(rule)].some(f => removed.has(f))
				)
			);
			if (Object.keys(kept).length) out.formRules = kept;
			else delete out.formRules;
		}
		if (Array.isArray(out.table))
			out.table = insertBeforeCreated(
				strip(out.table),
				added.filter(k => k === 'code' || (k !== 'access' && fieldOf(after, k)?.showInTable !== false)),
				(k: any) => k
			);
		if (Array.isArray(out.form)) {
			const formBefore = out.form;
			out.form = out.form.map((s: any) => ({
				...s,
				fields: (s.fields || [])
					.map((row: any) => (Array.isArray(row) ? row.filter((k: string) => !removed.has(k)) : removed.has(row) ? null : row))
					.filter((row: any) => row && (!Array.isArray(row) || row.length)),
			}));
			out.form = dropEmptied(formBefore, out.form);
			if (newKeys.length) {
				if (!out.form.length) out.form = [{ sectionTitle: 'Details', fields: [] }];
				out.form[0] = { ...out.form[0], fields: [...out.form[0].fields, ...newKeys] };
			}
			if (accessAdded) out.form = [...out.form, structuredClone(ACCESS_FORM_SECTION)];
		}
		if (Array.isArray(out.view)) {
			const viewBefore = out.view;
			out.view = out.view.map((s: any) => ({
				...s,
				fields: (s.fields || []).filter((i: any) =>
					typeof i === 'string' ? !removed.has(i) : i?.field ? !removed.has(i.field) : true
				),
			}));
			out.view = dropEmptied(viewBefore, out.view);
			if (viewKeys.length && out.view.length)
				out.view[0] = { ...out.view[0], fields: insertBeforeCreated(out.view[0].fields, viewKeys, (k: any) => k) };
			if (accessAdded) out.view = [...out.view, structuredClone(ACCESS_VIEW_SECTION)];
		}
		if (Array.isArray(out.filters)) {
			const replaced = new Set([...removed, ...kindChanged, ...changed]);
			// A has-value filter (`email_exists`, WO-63) goes only with its field: a new label or kind leaves it as it is.
			const kept = out.filters.filter((f: any) => !replaced.has(f.name) || (f.field === `${f.name}_exists` && !removed.has(f.name)));
			const wanted = new Set([...added, ...kindChanged, ...changed]);
			out.filters = [...kept, ...genFilters.filter((f: any) => wanted.has(f.name))];
		}
		return out;
	};

	return { patchSettings, patchConfig };
};

/**
 * Applies a model change to the route's published settings and config (and
 * their drafts), when it has any.
 */
const syncCopies = async (
	app: any,
	before: ModelDef | null,
	after: ModelDef,
	adminId: any,
	retarget: string[] = []
) => {
	const patchers = await makePatchers(app, before, after, retarget);
	if (!patchers) return;
	const { patchSettings, patchConfig } = patchers;

	const note = 'Model builder: the model’s fields changed';
	for (const [kind, Model, patch] of [
		['settings', RouteSettings, patchSettings],
		['config', RouteConfig, patchConfig],
	] as const) {
		const doc: any = await (Model as any).findOne({ route: after.route }).lean();
		if (!doc) continue;
		const set: any = {};
		if (doc.data && doc.version) {
			const data = patch(doc.data);
			if (JSON.stringify(data) !== JSON.stringify(doc.data)) {
				const version = (doc.version || 0) + 1;
				Object.assign(set, { data, version, publishedAt: new Date(), publishedBy: adminId });
				await RouteVersion.create({ route: after.route, kind, version, data, note, publishedBy: adminId });
			}
		}
		if (doc.draft) {
			const draft = patch(doc.draft);
			if (JSON.stringify(draft) !== JSON.stringify(doc.draft)) set.draft = draft;
		}
		if (Object.keys(set).length) await (Model as any).updateOne({ _id: doc._id }, { $set: set });
	}
	invalidateRoute(after.route);
};

/** What the model decides about a settings field: its type, whether it's required, its list, a section list's columns. */
const modelFacts = (f: any) =>
	JSON.stringify([
		f?.type,
		f?.schema?.type,
		!!f?.schema?.isRequired,
		(f?.schema?.options || []).map((o: any) => o?.value ?? o),
		(f?.schema?.section?.dataModel || []).map((d: any) => [d?.name, d?.type, !!d?.isRequired, (d?.options || []).map((o: any) => o?.value ?? o)]),
	]);

/**
 * Brings a route's published settings and config up to its model when the model changed outside the builder
 * (scripts/upgradeBooks.js adds the books' new fields straight to the definitions): a field the published copy lacks
 * is added, and one whose model facts drifted (a select's list, required, a section list's columns) is regenerated
 * with the route builder's own choices kept — otherwise the published validator refuses the new field ("x is not
 * allowed"). Run inside the model's project scope. Returns the keys it added or regenerated (`write: false`: would).
 */
export const syncPublishedCopies = async (def: ModelDef, { adminId = null, write = true }: { adminId?: any; write?: boolean } = {}): Promise<string[]> => {
	const doc: any = await RouteSettings.findOne({ route: def.route }).lean();
	const published: any[] = doc?.data?.fields;
	if (!Array.isArray(published)) return [];
	const saved: ModelDef[] = (await ModelDefinition.find({}).lean()) as any;
	const gen: any[] = settingsToData(generateSettings(def, makeTargetLookup(null, saved))).fields;
	const pubByKey = new Map(published.map(f => [f.key, f]));
	const own = new Set((def.fields || []).map(f => f.key));
	const missing = new Set(gen.filter(g => own.has(g.key) && !pubByKey.has(g.key)).map(g => g.key));
	const stale = gen.filter(g => own.has(g.key) && pubByKey.has(g.key) && modelFacts(g) !== modelFacts(pubByKey.get(g.key))).map(g => g.key);
	if (!missing.size && !stale.length) return [];
	if (write) await syncCopies(null, { ...def, fields: def.fields.filter(f => !missing.has(f.key)) }, def, adminId, stale);
	return [...missing, ...stale];
};

/** Gives existing records a code, oldest first, when codes are turned on. */
const backfillCodes = async (def: ModelDef) => {
	const Model = compiledModel(def.name);
	if (!Model) return 0;
	let n = 0;
	const cursor = Model.find({ $or: [{ code: { $exists: false } }, { code: null }, { code: '' }] }, { _id: 1 })
		.sort({ createdAt: 1, _id: 1 })
		.lean()
		.cursor();
	for await (const doc of cursor) {
		await Model.updateOne({ _id: (doc as any)._id }, { $set: { code: await nextCode(def) } });
		n++;
	}
	return n;
};

/**
 * Brings the collection's indexes in line; a failure is reported, not thrown.
 * A project's models share a collection: only the model's own indexes there
 * (projectIndexes.function.ts) — `syncIndexes` would drop the others'.
 */
const syncIndexes = async (def: ModelDef): Promise<string[]> => {
	const Model = compiledModel(def.name);
	if (!Model) return [];
	if (inProjectCollection(def)) return syncProjectIndexes(def);
	try {
		await Model.syncIndexes();
		return [];
	} catch (e: any) {
		const dup = /duplicate key|E11000/i.test(e.message);
		return [
			dup
				? 'A unique field couldn’t be enforced: existing records already share a value. Fix the duplicates and save again.'
				: `Indexes weren’t updated: ${e.message}`,
		];
	}
};

export const upsertSidebar = async (def: any, category: string | null | undefined) => {
	if (category === undefined) return def.sidebarItem || null;
	if (!category) {
		if (def.sidebarItem) await SidebarItem.deleteOne({ _id: def.sidebarItem });
		return null;
	}
	if (!mongoose.isValidObjectId(category) || !(await SidebarCategory.exists({ _id: category }))) return def.sidebarItem || null;
	const item = {
		name: def.title,
		description: def.description || `Records of the ${def.title} model`,
		href: def.route,
		icon: 'blocks',
		priority: 50,
		isActive: true,
		category,
		permissionProtected: true,
		permission: `view-${def.permission}`,
	};
	if (def.sidebarItem && (await SidebarItem.exists({ _id: def.sidebarItem }))) {
		await SidebarItem.updateOne({ _id: def.sidebarItem }, { $set: item });
		return def.sidebarItem;
	}
	return (await SidebarItem.create(item))._id;
};

const withCount = async (def: any) => {
	const Model = compiledModel(def.name);
	let records: number | null = null;
	try {
		// On a project's shared collection the estimate would count every model's records.
		records = Model ? await (inProjectCollection(def) ? Model.countDocuments() : Model.estimatedDocumentCount()) : null;
	} catch {
		records = null;
	}
	return { ...def, records, error: compileError(def.name) };
};

/* ------------------------------------------------------------ handlers */

/** GET /builder/models */
export const listModels = async (req: any, res: Response): Promise<Response> => {
	try {
		await syncDynamicModels({ app: req.app });
		const defs = await ModelDefinition.find({}).sort({ title: 1 }).lean();
		return res.status(200).json({ doc: await Promise.all(defs.map(withCount)) });
	} catch (e: any) {
		console.error(e.message);
		return fail(res, 500, e.message);
	}
};

/** GET /builder/models/options — field kinds, link targets, sidebar categories. */
export const getModelOptions = async (req: any, res: Response): Promise<Response> => {
	try {
		const [targets, categories] = await Promise.all([
			linkTargets(req.app),
			SidebarCategory.find({}, { name: 1 }).sort({ priority: 1, name: 1 }).lean(),
		]);
		return res.status(200).json({ kinds: FIELD_KINDS, reservedKeys: RESERVED_KEYS, targets, categories });
	} catch (e: any) {
		console.error(e.message);
		return fail(res, 500, e.message);
	}
};

/** GET /builder/models/check?name=Invoice&route=&id= — what would be registered. */
export const checkModelName = async (req: any, res: Response): Promise<Response> => {
	try {
		const name = String(req.query.name || '');
		const route = String(req.query.route || '');
		const id = req.query.id && mongoose.isValidObjectId(req.query.id) ? req.query.id : undefined;
		const result = await checkAvailability(req.app, name, route, id);
		if (!result)
			return fail(res, 400, 'Use letters and digits, starting with a letter (e.g. “Invoice” or “Invoice item”)');
		return res.status(200).json(result);
	} catch (e: any) {
		console.error(e.message);
		return fail(res, 500, e.message);
	}
};

/**
 * POST /builder/models/preview  { ...definition, previous?: { definition, settings, config } }
 *
 * The model wizard's first step. Validates a definition and returns what it
 * would register as and generate — settings, config, model fields — without
 * saving anything. With `previous` (the definition and the copies the wizard
 * has been editing), the copies are carried over and only patched for what
 * changed in the fields, so going back a step doesn't lose later edits.
 */
export type PreviewResult =
	| { problems: string[]; message: string }
	| {
			problems?: undefined;
			def: ModelDef;
			value: any;
			availability: Availability;
			settings: any;
			config: any;
			generated: { settings: any; config: any };
			fields: any;
			models: string[];
	  };

/**
 * What a definition would register as and generate — nothing is written. With
 * `previous` (the wizard's edited copies of an earlier version), those copies
 * are patched for the change instead of generated afresh. The AI builder
 * shares it.
 */
export const buildPreview = async (
	req: any,
	body: any,
	opts: { extraDefs?: ModelDef[]; availability?: Availability } = {}
): Promise<PreviewResult> => {
	const extraDefs = opts.extraDefs || [];
	const availability = opts.availability || (await checkAvailability(req.app, body?.name || singular(body?.title), body?.route));
	if (!availability) return { message: 'The model name must start with a letter (e.g. “Invoice”)', problems: [] };
	const { value, problems } = await check(
		req,
		body,
		availability.name,
		extraDefs.map(d => d.name),
		extraDefs
	);
	if (problems?.length) return { message: 'The model isn’t valid', problems };

	const def = draftDef(value, availability);
	const fresh = await generated(req.app, def, extraDefs);
	let settings = fresh.settings;
	let config: any = fresh.config;

	const previous = body?.previous;
	if (previous?.definition && previous.settings && previous.config) {
		const before = draftDef({ ...previous.definition, fields: previous.definition.fields || [] }, availability);
		const patchers = await makePatchers(req.app, before, def, [], [def]);
		settings = patchers ? patchers.patchSettings(previous.settings) : previous.settings;
		config = patchers ? patchers.patchConfig(previous.config) : previous.config;
		if (config?.route) config = { ...config, route: { ...config.route, path: def.route } };
	}

	return {
		def,
		value,
		availability,
		settings,
		config,
		generated: { settings: fresh.settings, config: fresh.config },
		// Links by the names the builder uses, not the project's internal ones.
		fields: listModelFields({ schema: buildSchema(def) } as any).map(f => (f.ref ? { ...f, ref: displayModelName(f.ref) } : f)),
		models: [...new Set([...scopedModelNames(), def.name])].sort(),
	};
};

export const previewModel = async (req: any, res: Response): Promise<Response> => {
	try {
		const p = await buildPreview(req, req.body);
		if (p.problems) return fail(res, 400, p.message, p.problems.length ? p.problems : undefined);
		const { availability, settings, config, generated, fields, models } = p;
		return res.status(200).json({ availability, settings, config, generated, fields, models });
	} catch (e: any) {
		console.error(e.message);
		return fail(res, 500, e.message);
	}
};

/** GET /builder/models/:id */
export const getModel = async (req: any, res: Response): Promise<Response> => {
	try {
		await syncDynamicModels({ app: req.app });
		if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, 'Invalid id');
		const def: any = await ModelDefinition.findById(req.params.id).lean();
		if (!def) return fail(res, 404, 'Model not found');
		const referencedBy = await ModelDefinition.find({ 'fields.ref': def.name, _id: { $ne: def._id } }, { name: 1, title: 1, route: 1 }).lean();
		const sidebar = def.sidebarItem ? await SidebarItem.findById(def.sidebarItem, { category: 1 }).lean() : null;
		return res
			.status(200)
			.json({ doc: { ...(await withCount(def)), sidebarCategory: (sidebar as any)?.category || null, referencedBy } });
	} catch (e: any) {
		console.error(e.message);
		return fail(res, 500, e.message);
	}
};

/**
 * Creates a model from a definition body — the wizard's, or one step of a
 * feature build (featureBuilder.function.ts), which passes `availability` so
 * the name it planned with is the one registered. Throws BuildError.
 */
export const createModelCore = async (
	req: any,
	input: any,
	opts: { availability?: Availability; note?: string } = {}
): Promise<{ doc: any; availability: Availability; warnings: string[] }> => {
	let created: any = null;
	try {
		const availability =
			opts.availability || (await checkAvailability(req.app, input?.name || singular(input?.title), input?.route));
		if (!availability) throw new BuildError(400, 'The model name must start with a letter (e.g. “Invoice”)');

		const { value, problems } = await check(req, input, availability.name);
		if (problems?.length) throw new BuildError(400, 'The model isn’t valid', problems);

		// Settings and config edited in the wizard are checked before anything
		// is written, and published as version 1 once the model exists.
		const copies =
			input?.settings || input?.config
				? await checkCopies(req.app, draftDef(value, availability), input?.settings, input?.config)
				: { problems: [] as string[] };
		if (copies.problems.length) throw new BuildError(400, 'The pages aren’t valid', copies.problems);

		// Its own permission, unless a code route already uses that key. A tenant
		// project's permissions are its organization roles' (view-<route> …), not Permission docs.
		let permission = availability.route;
		if (!currentScope())
			for (let n = 2; await Permission.exists({ key: permission }); n++) permission = `${availability.route}-${n}`;

		created = await ModelDefinition.create({
			...value,
			displayField: value.displayField || undefined,
			name: availability.name,
			requestedName: input?.name || input?.title,
			route: availability.route,
			collectionName: availability.collectionName,
			permission,
			version: 1,
			createdBy: req.user?._id,
			updatedBy: req.user?._id,
		});

		await syncDynamicModels({ app: req.app, force: true });
		const error = compileError(created.name);
		if (error) {
			await ModelDefinition.deleteOne({ _id: created._id });
			await syncDynamicModels({ app: req.app, force: true });
			created = null;
			throw new BuildError(400, `The model couldn’t be registered: ${error}`);
		}

		// Linked Relationships set in the wizard: checked once the route exists, as a publish would.
		const linked = (copies as any).config ? await checkLinkedRelationships(req.app, created.route, (copies as any).config) : [];
		if (linked.length) {
			await ModelDefinition.deleteOne({ _id: created._id });
			await syncDynamicModels({ app: req.app, force: true });
			created = null;
			throw new BuildError(400, 'A linked relationship isn’t valid', linked.map(p => `Linked Relationships: ${p}`));
		}

		if (!currentScope())
			await Permission.findOneAndUpdate(
				{ key: permission },
				{
					name: value.title,
					description: `Records of the ${value.title} model (built in the model builder)`,
					key: permission,
					isActive: true,
					options: { create: true, view: true, edit: true, delete: true },
				},
				{ upsert: true, setDefaultsOnInsert: true }
			);
		const sidebarItem = await upsertSidebar(created, value.sidebar?.category);
		if (sidebarItem) await ModelDefinition.updateOne({ _id: created._id }, { $set: { sidebarItem } });

		const now = new Date();
		for (const [kind, Model, data] of [
			['settings', RouteSettings, (copies as any).settings],
			['config', RouteConfig, (copies as any).config],
		] as const) {
			if (!data) continue;
			await (Model as any).findOneAndUpdate(
				{ route: created.route },
				{
					$set: { model: created.name, data, draft: null, version: 1, publishedAt: now, publishedBy: req.user?._id, source: 'inherit' },
				},
				{ upsert: true }
			);
			await RouteVersion.create({
				route: created.route,
				kind,
				version: 1,
				data,
				note: opts.note || 'Created with the model wizard',
				publishedBy: req.user?._id,
			});
		}
		invalidateRoute(created.route);

		const warnings = await syncIndexes(created.toObject());
		return { doc: await withCount({ ...created.toObject(), sidebarItem }), availability, warnings };
	} catch (e: any) {
		if (created && !(e instanceof BuildError)) {
			await ModelDefinition.deleteOne({ _id: created._id }).catch(() => {});
			await syncDynamicModels({ app: req.app, force: true }).catch(() => {});
		}
		throw e;
	}
};

/** POST /builder/models */
export const createModel = async (req: any, res: Response): Promise<Response> => {
	try {
		const created: any = await createModelCore(req, req.body);
		const def = created?.doc;
		recordProjectEvent({ req, action: 'create', model: 'Model', modelPath: 'model-builder', document: def?._id, name: def?.title, text: `built the model ${def?.title || def?.name}` });
		return res.status(201).json(created);
	} catch (e: any) {
		return answer(res, e);
	}
};


/** Changes a saved model (name, route and collection stay as they are). Throws BuildError. */
export const updateModelCore = async (req: any, id: any, input: any, opts: { note?: string } = {}) => {
	{
		if (!mongoose.isValidObjectId(id)) throw new BuildError(400, 'Invalid id');
		const doc: any = await ModelDefinition.findById(id);
		if (!doc) throw new BuildError(404, 'Model not found');
		const before: ModelDef = doc.toObject();

		const { value, problems } = await check(req, input, before.name);
		if (problems?.length) throw new BuildError(400, 'The model isn’t valid', problems);
		// A pre-built model keeps the fields the part of MINT that made it relies on (docs/ecommerce EC4).
		const locked = systemProblems(before, value);
		if (locked.length) throw new BuildError(409, `${before.title} is part of your store — some of its fields can’t change`, locked);

		// Snapshot what's being replaced, so a change can be looked up later.
		await RouteVersion.create({
			route: before.route,
			kind: 'model',
			version: before.version || 1,
			data: before,
			note: opts.note || 'Before a model builder change',
			publishedBy: req.user?._id,
		});

		// The Login widget's customer model keeps people signing in: it stays switched on while chosen (W-25).
		if (currentScope() && before.signIn?.enabled && value.signIn && !value.signIn.enabled) {
			const widgets: any = await SiteWidgets.findOne({}, { auth: 1 }).lean();
			if (widgets?.auth?.model === before.name)
				throw new BuildError(400, `The Login widget keeps its customers in ${before.title} — choose another model (or MINT’s Customers) in Widgets → Login & account first.`);
		}
		// A collection becomes a single type only while it holds at most one record.
		if (value.kind === 'single' && before.kind !== 'single') {
			const Model: any = compiledModel(before.name);
			const n = Model ? await Model.countDocuments() : 0;
			if (n > 1) throw new BuildError(400, `${before.title} has ${n} records — a single type holds one. Delete the others first, or keep it a collection.`);
		}
		const { sidebar, name, route, ...rest } = value;
		doc.set({
			...rest,
			displayField: rest.displayField || undefined,
			version: (before.version || 1) + 1,
			updatedBy: req.user?._id,
		});
		await doc.save();

		await syncDynamicModels({ app: req.app, force: true });
		const error = compileError(doc.name);
		if (error) {
			// Put the working definition back rather than leave a model with no route.
			await ModelDefinition.replaceOne({ _id: doc._id }, { ...before, version: (before.version || 1) + 2 });
			await syncDynamicModels({ app: req.app, force: true });
			throw new BuildError(400, `The change couldn’t be applied, so nothing was changed: ${error}`);
		}

		const after: ModelDef = doc.toObject();
		await syncCopies(req.app, before, after, req.user?._id);

		// Models linking here name its records by its display field: when that
		// changes, their populate and menus follow.
		if (displayFieldOf(before) !== displayFieldOf(after)) {
			const linking: ModelDef[] = (await ModelDefinition.find({ 'fields.ref': after.name, _id: { $ne: doc._id } }).lean()) as any;
			for (const d of linking)
				await syncCopies(req.app, d, d, req.user?._id, d.fields.filter(f => f.ref === after.name).map(f => f.key));
		}

		// Drafts and publishing switched on: what's there now is published, so nothing leaves the site (docs/cms D5).
		let publishedNow = 0;
		if (after.draftAndPublish && !before.draftAndPublish) {
			const own = inProjectCollection(after) ? { [MODEL_KEY]: after.name } : {};
			const now = new Date();
			publishedNow = (
				await mongoose.connection.collection(after.collectionName).updateMany({ ...own, _publishedAt: { $exists: false } }, [
					{ $set: { _published: { data: '$$ROOT', byName: req.user?.name || '' }, _publishedAt: now, _publishedFrom: '$updatedAt' } },
				])
			).modifiedCount;
			// Publish became a right of its own here (D11): the project's own roles that could edit, publish.
			const project = currentScope()?.project;
			if (project)
				await mongoose.connection
					.collection('organizationroles')
					.updateMany({ project: new mongoose.Types.ObjectId(String(project)), permissions: `edit-${after.route}` }, { $addToSet: { permissions: `publish-${after.route}` } });
		}

		let codesAssigned = 0;
		if (after.code?.enabled && !before.code?.enabled) codesAssigned = await backfillCodes(after);

		// Straight to the collection below (no hooks, no timestamps) — on a
		// project's shared one, only this model's records.
		const own = inProjectCollection(after) ? { [MODEL_KEY]: after.name } : {};

		// Records from before access was on were visible to everyone; they stay that way until their privacy is changed.
		let madePublic = 0;
		if (after.access?.enabled && !before.access?.enabled)
			madePublic = (
				await mongoose.connection
					.collection(after.collectionName)
					.updateMany({ ...own, privacy: { $nin: ['private', 'only-me', 'public'] } }, { $set: { privacy: 'public' } })
			).modifiedCount;

		// A formula field added or changed: every existing record's value, recalculated in the database.
		let recalculated: number | undefined;
		const formulaSig = (d: ModelDef) =>
			JSON.stringify(
				d.fields
					.filter(f => FORMULA_KINDS.includes(f.kind) || SECTION_KINDS.includes(f.kind))
					.map(f => [f.key, f.kind, f.formula, f.calc, (f.fields || []).filter(x => x.kind === 'formula').map(x => [x.key, x.formula])])
			);
		if (formulaSig(before) !== formulaSig(after)) {
			const formulas = formulasOf((await generated(req.app, after)).settingsObj);
			// A formula reading a linked record (`tax.amount`) goes record by record through the model.
			const Built = compiledModel(after.name);
			if (formulas.length && Built && usesLinks(formulas, Built)) recalculated = await recalculateFormulas(Built, {}, formulas);
			else if (formulas.length)
				recalculated = (
					await mongoose.connection.collection(after.collectionName).updateMany(own, formulaPipeline(formulas))
				).modifiedCount;
		}

		const sidebarItem = await upsertSidebar(doc, sidebar?.category);
		if (String(sidebarItem || '') !== String(doc.sidebarItem || ''))
			await ModelDefinition.updateOne({ _id: doc._id }, sidebarItem ? { $set: { sidebarItem } } : { $unset: { sidebarItem: 1 } });
		else if (sidebarItem) await SidebarItem.updateOne({ _id: sidebarItem }, { $set: { name: after.title } });
		if (!currentScope()) await Permission.updateOne({ key: after.permission }, { $set: { name: after.title } });

		const warnings = await syncIndexes(after);
		return {
			doc: await withCount({ ...after, sidebarItem }),
			before,
			warnings,
			codesAssigned,
			publishedNow,
			madePublic,
			...(recalculated !== undefined && { recalculated }),
		};
	}
};

/** PUT /builder/models/:id — name, route and collection stay as they are. */
export const updateModel = async (req: any, res: Response): Promise<Response> => {
	try {
		const { before, ...result } = await updateModelCore(req, req.params.id, req.body);
		const def: any = (result as any)?.doc;
		recordProjectEvent({ req, model: 'Model', modelPath: 'model-builder', document: req.params.id, name: def?.title, text: `changed the model ${def?.title || def?.name || ''}`.trim() });
		return res.status(200).json(result);
	} catch (e: any) {
		return answer(res, e);
	}
};


/**
 * DELETE /builder/models/:id?dropData=true
 *
 * Removes the model, its route, its route-builder copies, permission and
 * sidebar item. The records stay in their collection unless `dropData` —
 * which is why the name stays taken until they're gone.
 */
export const deleteModelCore = async (req: any, id: any, { dropData = false, ignoreLinks = false, system = false } = {}) => {
	{
		if (!mongoose.isValidObjectId(id)) throw new BuildError(400, 'Invalid id');
		const def: any = await ModelDefinition.findById(id).lean();
		if (!def) throw new BuildError(404, 'Model not found');
		// Pre-built models go only with what made them (`system`: the store's installer undoing itself).
		if (def.system && !system) throw new BuildError(409, `${def.title} is part of your store and can’t be deleted — hide it from the sidebar instead`);

		const linking = ignoreLinks ? [] : await ModelDefinition.find({ 'fields.ref': def.name, _id: { $ne: def._id } }, { title: 1 }).lean();
		if (linking.length)
			throw new BuildError(409, 'Other models link to this one', linking.map((d: any) => `${d.title} links to it — remove that field first`));

		await ModelDefinition.deleteOne({ _id: def._id });
		await Promise.all([
			RouteSettings.deleteOne({ route: def.route }),
			RouteConfig.deleteOne({ route: def.route }),
			RouteVersion.deleteMany({ route: def.route }),
			currentScope() ? null : Permission.deleteOne({ key: def.permission }),
			def.sidebarItem ? SidebarItem.deleteOne({ _id: def.sidebarItem }) : null,
		]);

		const shared = inProjectCollection(def);
		if (dropData) {
			await Counter.deleteOne({ slug: counterSlugFor(def.name) });
			// An index build still running would make the collection again after the drop.
			await compiledModel(def.name)?.init().catch(() => undefined);
			if (shared) {
				// The project's other models keep the collection: only this model's records go.
				const col = mongoose.connection.collection(def.collectionName);
				await col.deleteMany({ [MODEL_KEY]: def.name });
				if (!(await ModelDefinition.exists({})) && !(await col.estimatedDocumentCount())) await col.drop().catch(() => {});
			} else await mongoose.connection.db?.dropCollection(def.collectionName).catch(() => {});
		}
		// Its own indexes go either way; kept records keep the name taken (checkAvailability).
		if (shared) await dropModelIndexes(def);

		await syncDynamicModels({ app: req.app, force: true });
		return { message: dropData ? 'Model and records deleted' : 'Model deleted; its records were kept' };
	}
};

/**
 * What a change would break in a pre-built model (docs/ecommerce EC4): a core
 * field gone, or its kind, link or row fields changed; its code switched off.
 */
export const systemProblems = (before: any, after: any): string[] => {
	if (!before?.system) return [];
	const out: string[] = [];
	const now = new Map<string, any>((after?.fields || []).map((f: any) => [f.key, f]));
	for (const key of before.systemFields || []) {
		const was = (before.fields || []).find((f: any) => f.key === key);
		if (!was) continue;
		const is = now.get(key);
		const name = was.label || key;
		if (!is) out.push(`${name} is one of the store’s own fields — it can’t be removed (you can rename its label or hide it from the page)`);
		else if (is.kind !== was.kind) out.push(`${name} must stay a ${was.kind} field`);
		else if ((was.ref || '') !== (is.ref || '')) out.push(`${name} must keep linking to ${was.ref}`);
		else if (Array.isArray(was.fields)) {
			const sub = new Map<string, any>((is.fields || []).map((f: any) => [f.key, f]));
			for (const w of was.fields) {
				const s = sub.get(w.key);
				if (!s) out.push(`${name} › ${w.label || w.key} is one of the store’s own fields — it can’t be removed`);
				else if (s.kind !== w.kind) out.push(`${name} › ${w.label || w.key} must stay a ${w.kind} field`);
			}
		}
	}
	if (before.code?.enabled && after?.code && after.code.enabled === false) out.push(`${before.title} numbers its records — that can’t be switched off`);
	return out;
};

export const deleteModel = async (req: any, res: Response): Promise<Response> => {
	try {
		const def: any = mongoose.isValidObjectId(req.params.id) ? await ModelDefinition.findById(req.params.id, { title: 1, name: 1 }).lean() : null;
		const dropData = req.query.dropData === 'true';
		const result = await deleteModelCore(req, req.params.id, { dropData });
		recordProjectEvent({
			req,
			action: 'delete',
			model: 'Model',
			modelPath: 'model-builder',
			document: req.params.id,
			name: def?.title,
			text: `deleted the model ${def?.title || def?.name || ''}${dropData ? ' and its records' : ''}`,
		});
		return res.status(200).json(result);
	} catch (e: any) {
		return answer(res, e);
	}
};

/**
 * PUT /builder/models/:id/public-api — a tenant project model's public API:
 * on/off, which actions, open or for signed-in customers, owner-only, and
 * the fields it never writes (`readOnlyFields`). Only in a project (the
 * platform's models have no public API). Owner-only needs signed-in
 * customers; writes without them would be anyone's.
 */
export const updatePublicApi = async (req: any, res: Response): Promise<Response> => {
	try {
		if (!currentScope()) return fail(res, 404, 'Not found');
		const { value, error } = PUBLIC_API.validate(req.body || {}, { stripUnknown: true });
		if (error) return fail(res, 400, error.details[0].message.replace(/"/g, ''));
		if (value.ownerOnly && value.auth !== 'customer') return fail(res, 400, 'Owner-only records need signed-in customers (auth: customer)');
		if (value.enabled && !value.actions.length) return fail(res, 400, 'Choose at least one action, or turn the public API off');
		const def: any = mongoose.isValidObjectId(req.params.id) ? await ModelDefinition.findById(req.params.id) : null;
		if (!def) return fail(res, 404, 'Model not found');
		const next = mergedPublicApi(value, def.publicApi);
		const problem = next.enabled && readOnlyProblem(def.fields, next.readOnlyFields, next.actions);
		if (problem) return fail(res, 400, problem);
		def.publicApi = next;
		def.version = (def.version || 1) + 1;
		def.updatedBy = req.user?._id;
		await def.save();
		recordProjectEvent({
			req,
			model: 'Public API',
			modelPath: 'public-api',
			document: def._id,
			name: def.title,
			text: value.enabled ? `turned on the public API of ${def.title} (${value.actions.join(', ')})` : `turned off the public API of ${def.title}`,
		});
		await syncDynamicModels({ app: req.app, force: true });
		return res.status(200).json({ publicApi: def.publicApi });
	} catch (e: any) {
		return answer(res, e);
	}
};

/* ------------------------------------------------ components (docs/cms D3) */

/**
 * A component's fields, checked as a model's would be (kinds, keys, options,
 * formulas, defaults) and limited to COMPONENT_KINDS. Returns the fields as
 * they'd be saved, or the problems.
 */
export const checkComponentFields = async (req: any, fields: any[], uid?: string) => {
	const { value, problems } = await check(req, { title: 'Component', fields }, '__component__');
	const found = [...(problems || [])];
	const mine: any[] = value?.fields || [];
	for (const f of mine) {
		const name = f.label || f.key;
		if (!COMPONENT_KINDS.includes(f.kind)) found.push(`${name}: a component's field can't be of the kind “${f.kind}”`);
		// A link names a model of the project — a component has no records of its own to link to.
		if (REFERENCE_KINDS.includes(f.kind) && f.ref === '__component__') found.push(`${name}: pick the model it links to`);
	}
	// A component inside a component (CMS-03b), one level deep: the inner one's fields are all plain.
	const inner = mine.filter(f => f.kind === 'component' && f.component);
	if (inner.length) {
		const comps = new Map((await ComponentDefinition.find({ uid: { $in: inner.map(f => f.component) } }, { uid: 1, title: 1, fields: 1 }).lean()).map((c: any) => [c.uid, c]));
		for (const f of inner) {
			const c: any = comps.get(f.component);
			if (f.component === uid) found.push(`${f.label || f.key}: a component can't hold itself`);
			else if (c?.fields?.some((x: any) => NESTING_KINDS.includes(x.kind)))
				found.push(`${f.label || f.key}: ${c.title} has groups or components of its own — only a component of plain fields can go inside another`);
		}
	}
	// …and one that sits inside another stays plain.
	if (uid && mine.some(f => NESTING_KINDS.includes(f.kind))) {
		const parents: any[] = await ComponentDefinition.find({ 'fields.component': uid }, { title: 1 }).lean();
		if (parents.length)
			found.push(`This component is inside ${parents.map(p => p.title).join(', ')} — a component inside another can't have groups or components of its own`);
	}
	return { fields: mine, problems: found };
};

/**
 * After a component changed: every model using it is recompiled (a new
 * version), and its pages' settings regenerate those fields — forms, cells and
 * the record page follow the component.
 */
export const refreshComponentUsers = async (req: any, uid: string) => {
	// …and the models using a component that holds it (CMS-03b).
	const holders: string[] = (await ComponentDefinition.find({ 'fields.component': uid }, { uid: 1 }).lean()).map((c: any) => c.uid);
	const uids = [uid, ...holders];
	const users: any[] = await ModelDefinition.find({ $or: [{ 'fields.component': { $in: uids } }, { 'fields.components': { $in: uids } }] }).lean();
	if (!users.length) return [];
	await ModelDefinition.updateMany({ _id: { $in: users.map(d => d._id) } }, { $inc: { version: 1 } });
	await syncDynamicModels({ app: req.app, force: true });
	for (const d of users)
		await syncCopies(
			req.app,
			d,
			d,
			req.user?._id,
			d.fields.filter((f: any) => (f.kind === 'component' && uids.includes(f.component)) || (f.kind === 'blocks' && (f.components || []).some((c: string) => uids.includes(c)))).map((f: any) => f.key)
		);
	return users.map(d => ({ _id: String(d._id), name: d.name, title: d.title || d.name, route: d.route }));
};
