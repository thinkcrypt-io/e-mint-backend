import ModelDefinition from '../../models/builder/modelDefinition.model.js';
import { MarketingContact, MarketingSettings } from '../../models/tenancy/marketing.model.js';
import { compiledModel, syncDynamicModels } from '../dynamicModels.function.js';
import { grants } from '../tenantPermissions.function.js';
import { TenancyError, isId } from '../tenancy.function.js';
import { runInScope, runUnscoped } from '../tenantScope.function.js';
import { settingsOf } from './common.js';
import { addDetails, groupIds, homeCountry, putPeople } from './contacts.js';

/**
 * Contacts kept from a page (docs/marketing/EMAIL_SMS.md E2, ES-09): Customers, Leads, Members… The owner picks the
 * page and which fields are the name, phone and email; its records become contacts, and new or changed ones follow
 * within half an hour (or at once with "Update now"). It only reads: nothing here changes a record, a deleted record's
 * contact stays, and someone who stopped stays stopped.
 */

const EVERY_MS = 30 * 60_000;
/** Records read in one go; the rest follow at the next. */
const MAX_READ = 50_000;
const CHUNK = 500;
export const MAX_SOURCES = 10;

const KINDS = { name: ['text'], phone: ['text', 'phone', 'number'], email: ['email', 'text'] } as const;
const DETAIL_KINDS = ['text', 'email', 'number', 'date', 'datetime', 'select', 'boolean', 'uid', 'autoid', 'formula', 'dateformula'];

const fieldsOf = (def: any) => (def.fields || []).filter((f: any) => f.key);
const guess = (def: any, kinds: readonly string[], re: RegExp) => fieldsOf(def).find((f: any) => kinds.includes(f.kind) && (re.test(f.key) || re.test(f.label || '')))?.key || '';

const guessFields = (def: any) => ({
	name: guess(def, KINDS.name, /^(full|customer|client|contact|member|student|lead)?[\s_]?name$/i) || guess(def, KINDS.name, /name/i),
	phone: guess(def, KINDS.phone, /phone|mobile|whatsapp|cell|contact.?(no|number)/i),
	email: guess(def, ['email'], /./) || guess(def, KINDS.email, /e-?mail/i),
});

/** Pages people could come from: lists with a phone or an email, that this person may see, whose records aren't private to someone. */
const usable = (def: any, permissions: string[]) => def.kind !== 'single' && !def.access?.enabled && grants(permissions, [`view-${def.route}`]);

export const sourceChoices = async (permissions: string[]) => {
	const defs: any[] = await ModelDefinition.find({ active: { $ne: false } }, { name: 1, title: 1, route: 1, kind: 1, fields: 1, access: 1 }).lean();
	return defs
		.filter(d => usable(d, permissions))
		.map(d => ({ d, guess: guessFields(d) }))
		.filter(({ guess }) => guess.phone || guess.email)
		.map(({ d, guess }) => ({
			route: d.route,
			title: d.title || d.name,
			guess,
			fields: fieldsOf(d)
				.filter((f: any) => DETAIL_KINDS.includes(f.kind))
				.map((f: any) => ({ key: f.key, label: f.label || f.key, kind: f.kind })),
		}));
};

const view = (s: any) => ({ _id: String(s._id), route: s.route, title: s.title, fields: s.fields, details: s.details || [], group: s.group ? String(s.group) : '', agreed: !!s.agreed, lastAt: s.lastAt, lastError: s.lastError || '', people: s.people || 0, skipped: s.skipped || 0 });

export const listSources = async (permissions: string[]) => ({ doc: ((await settingsOf())?.sources || []).map(view), choices: await sourceChoices(permissions) });

/** POST /sources — { route, fields: { name, phone, email }, details: [field keys], group, agreed } — saved, then read at once. */
export const saveSource = async (req: any, body: any) => {
	const s = await settingsOf();
	const def: any = await ModelDefinition.findOne({ route: String(body?.route || ''), active: { $ne: false } }).lean();
	if (!def || !usable(def, req.permissions)) throw new TenancyError(400, 'Choose a page you can see.');
	const by = new Map<string, any>(fieldsOf(def).map((f: any) => [f.key, f]));
	const fields: any = {};
	for (const part of ['name', 'phone', 'email'] as const) {
		const key = String(body?.fields?.[part] || '');
		if (key && !(by.has(key) && (KINDS[part] as readonly string[]).includes(by.get(key).kind))) throw new TenancyError(400, `Choose the ${part} field again.`);
		fields[part] = key;
	}
	if (!fields.phone && !fields.email) throw new TenancyError(400, 'Choose the field with their phone number, or their email.');
	if (typeof body?.agreed !== 'boolean') throw new TenancyError(400, 'Say whether these people agreed to hear from you.');
	const extra = [...new Set<string>((Array.isArray(body?.details) ? body.details : []).map(String))].filter(k => by.has(k) && DETAIL_KINDS.includes(by.get(k).kind)).slice(0, 10);
	const keys = await addDetails(extra.map(k => by.get(k).label || k));
	const [group] = await groupIds(body?.group ? [body.group] : [], true);
	const was = (s?.sources || []).find((x: any) => x.route === def.route);
	if (!was && (s?.sources || []).length >= MAX_SOURCES) throw new TenancyError(400, `Contacts can come from ${MAX_SOURCES} pages.`);
	const next = { route: def.route, title: def.title || def.name, fields, details: extra.map(k => ({ key: keys[(by.get(k).label || k).trim().slice(0, 60)], from: k })).filter(d => d.key), group: group || null, agreed: body.agreed, syncedTo: null, lastAt: null, lastError: '', people: 0, skipped: 0 };
	if (was) await MarketingSettings.updateOne({ 'sources._id': was._id }, { $set: { 'sources.$': { ...next, _id: was._id } } });
	else await MarketingSettings.updateOne({}, { $push: { sources: next } });
	const saved = ((await settingsOf())?.sources || []).find((x: any) => x.route === def.route);
	await syncSource(saved);
	return listSources(req.permissions);
};

export const removeSource = async (req: any, id: any) => {
	if (isId(id)) await MarketingSettings.updateOne({}, { $pull: { sources: { _id: id } } });
	return listSources(req.permissions);
};

export const syncNow = async (req: any, id: any) => {
	const src = isId(id) && ((await settingsOf())?.sources || []).find((x: any) => String(x._id) === String(id));
	if (!src) throw new TenancyError(404, 'This page isn’t bringing in contacts any more.');
	await syncSource(src);
	return listSources(req.permissions);
};

/** Reads what changed since last time and puts it in Contacts. In the project's scope. */
const syncSource = async (src: any) => {
	const set = (o: any) => MarketingSettings.updateOne({ 'sources._id': src._id }, { $set: Object.fromEntries(Object.entries(o).map(([k, v]) => [`sources.$.${k}`, v])) });
	try {
		await syncDynamicModels();
		const def: any = await ModelDefinition.findOne({ route: src.route, active: { $ne: false } }).lean();
		const Model: any = def && compiledModel(def.name);
		if (!Model) return void (await set({ lastAt: new Date(), lastError: 'This page isn’t in the project any more.' }));
		if (def.access?.enabled) return void (await set({ lastAt: new Date(), lastError: 'This page’s records are private now, so they aren’t read.' }));
		const s = await settingsOf();
		const home = await homeCountry();
		const wanted = Object.fromEntries([src.fields.name, src.fields.phone, src.fields.email, ...(src.details || []).map((d: any) => d.from), 'updatedAt'].filter(Boolean).map((k: string) => [k, 1]));
		let last: Date | null = src.syncedTo || null;
		let bad = 0;
		let n = 0;
		let chunk: any[] = [];
		const put = async () => {
			if (!chunk.length) return;
			const r = await putPeople(chunk, { home, agreed: !!src.agreed, how: 'page', route: src.route, groups: src.group ? [src.group] : [], save: true, timeZone: s?.business?.timeZone || 'UTC' });
			bad += r.filter(x => x.state === 'bad').length;
			chunk = [];
		};
		for await (const doc of Model.find({ archivedAt: null, ...(src.syncedTo && { updatedAt: { $gte: src.syncedTo } }) }, wanted)
			.sort({ updatedAt: 1 })
			.limit(MAX_READ)
			.allowDiskUse(true)
			.lean()
			.cursor()) {
			n++;
			chunk.push({ name: doc[src.fields.name], phone: src.fields.phone ? doc[src.fields.phone] : '', email: src.fields.email ? doc[src.fields.email] : '', details: Object.fromEntries((src.details || []).map((d: any) => [d.key, doc[d.from]])), record: doc._id });
			if (doc.updatedAt) last = doc.updatedAt;
			if (chunk.length >= CHUNK) await put();
		}
		await put();
		const people = await MarketingContact.countDocuments({ 'source.route': src.route, deleted: { $ne: true } });
		await set({ syncedTo: last, lastAt: new Date(), lastError: '', people, ...(src.syncedTo ? {} : { skipped: bad }), ...(n >= MAX_READ && { lastAt: null }) });
	} catch (e: any) {
		console.error('marketing source:', e?.message);
		await set({ lastAt: new Date(), lastError: 'It couldn’t be read. We’ll try again.' }).catch(() => null);
	}
};

let lookedAt = 0;

/** Part of the engine's tick: every page not read for half an hour, in projects whose marketing is on. */
export const syncDueSources = async () => {
	const every = (process.env.NODE_ENV !== 'production' && Number(process.env.MARKETING_SYNC_MS)) || EVERY_MS;
	if (Date.now() - lookedAt < Math.min(60_000, every)) return;
	lookedAt = Date.now();
	const before = new Date(Date.now() - every);
	const list: any[] = await runUnscoped(() => MarketingSettings.find({ status: 'on', sources: { $elemMatch: { $or: [{ lastAt: null }, { lastAt: { $lt: before } }] } } }).limit(100).lean());
	const until = Date.now() + 60_000;
	for (const s of list)
		for (const src of s.sources) {
			if (Date.now() > until) return;
			if (src.lastAt && new Date(src.lastAt) >= before) continue;
			await runInScope({ organization: s.organization, project: s.project }, () => syncSource(src));
		}
};
