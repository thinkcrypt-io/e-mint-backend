import mongoose from 'mongoose';
import ModelDefinition from '../../models/builder/modelDefinition.model.js';
import { CampaignRecipient, MarketingCampaign, MarketingContact, MarketingGroup, MarketingSettings } from '../../models/tenancy/marketing.model.js';
import { TenancyError, isId } from '../tenancy.function.js';
import { currentScope } from '../tenantScope.function.js';
import { count, settingsOf, text } from './common.js';
import { connectionDoc } from './setup.js';
import { countryOfPhone, phoneProblem, showPhone, toPhone } from './phone.js';

/**
 * Contacts (docs/marketing/EMAIL_SMS.md E2, E15): one person once, found by phone, then email. They're typed, imported
 * (the panel reads the file and sends rows, so a big sheet never sits in this server's memory) or kept from a page.
 * Whether they may be messaged is theirs: nothing but the person, or someone saying the person asked, undoes a stop.
 */

export const LIVE = { deleted: { $ne: true } };

export const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
const oid = (v: any) => new mongoose.Types.ObjectId(String(v));
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The country numbers without a code belong to: the one the project sends to. */
export const homeCountry = async (): Promise<string> => (await connectionDoc())?.countries?.[0] || 'BD';

/* --------------------------------------------------- extra details */

const RESERVED = new Set(['name', 'firstName', 'phone', 'email', 'group', 'groups']);
export const detailKey = (label: string) => {
	const k = label
		.trim()
		.replace(/[^\p{L}\p{N}]+(\p{L}|\p{N})?/gu, (_m, c) => (c ? c.toUpperCase() : ''))
		.replace(/^./, c => c.toLowerCase())
		.slice(0, 40);
	return RESERVED.has(k) ? `${k}2` : k;
};

/** Numbers stay numbers, so rules can say "more than"; a code with a leading 0 stays text. Dates become yyyy-mm-dd. */
export const detailValue = (v: any): string | number | undefined => {
	if (v === undefined || v === null || v === '') return undefined;
	if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
	if (typeof v === 'boolean') return v ? 'Yes' : 'No';
	if (v instanceof Date) return isNaN(v.getTime()) ? undefined : v.toISOString().slice(0, 10);
	if (typeof v === 'object') return Array.isArray(v) ? text(v.filter(x => typeof x !== 'object').join(', '), 200) || undefined : undefined;
	const s = text(v, 200);
	if (/^-?(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(s)) return Number(s);
	return /^\d{4}-\d\d-\d\dT[\d:.]+Z?$/.test(s) ? s.slice(0, 10) : s || undefined;
};

export const MAX_DETAILS = 30;

/** Adds the details not known yet (an import's new columns). */
export const addDetails = async (labels: string[]) => {
	const s = await settingsOf();
	const have = new Map((s?.details || []).map((d: any) => [d.key, d]));
	const out: Record<string, string> = {};
	const fresh: any[] = [];
	for (const label of labels.map(l => text(l, 60)).filter(Boolean)) {
		const key = detailKey(label);
		if (!key) continue;
		out[label] = key;
		if (have.has(key) || fresh.some(f => f.key === key)) continue;
		fresh.push({ key, label });
	}
	if (have.size + fresh.length > MAX_DETAILS) throw new TenancyError(400, `Contacts can have ${MAX_DETAILS} extra details. Leave some columns out.`);
	if (fresh.length) await MarketingSettings.updateOne({}, { $push: { details: { $each: fresh } } });
	return out;
};

/* ------------------------------------------------- adding many (E2) */

export type Row = { name?: any; phone?: any; email?: any; details?: Record<string, any>; record?: any };
export type RowResult = { state: 'new' | 'have' | 'again' | 'bad'; phone?: string; email?: string; why?: string; off?: boolean };

type Options = { home: string; agreed: boolean; how: string; file?: string; route?: string; groups?: any[]; save: boolean; timeZone: string };

/**
 * Up to a few thousand people at once: what each row is (new, already here, twice in the list, not usable), and —
 * with `save` — them added or filled in. An existing person keeps their own name and email when they have one.
 */
export const putPeople = async (rows: Row[], o: Options): Promise<RowResult[]> => {
	const scope = currentScope()!;
	const now = new Date();
	const read = await Promise.all(
		rows.map(async r => {
			const typed = String(r.phone ?? '').trim();
			const phone = toPhone(typed, o.home) || undefined;
			const mail = String(r.email ?? '').trim().toLowerCase();
			const email = EMAIL.test(mail) && mail.length <= 255 ? mail : undefined;
			return { row: r, phone, email, name: text(r.name, 120), country: phone ? await countryOfPhone(phone, o.home) : '', why: phone || email ? '' : typed ? phoneProblem(typed) : mail ? 'Not a valid email address' : 'No phone number or email' };
		})
	);
	const phones = read.map(r => r.phone).filter(Boolean);
	const emails = read.map(r => r.email).filter(Boolean);
	const records = read.map(r => r.row.record).filter(Boolean);
	const or = [...(phones.length ? [{ phone: { $in: phones } }] : []), ...(emails.length ? [{ email: { $in: emails } }] : []), ...(records.length ? [{ 'source.record': { $in: records } }] : [])];
	const found: any[] = or.length ? await MarketingContact.find({ $or: or }).lean() : [];
	const byPhone = new Map(found.filter(c => c.phone).map(c => [c.phone, c]));
	const byEmail = new Map(found.filter(c => c.email).map(c => [c.email, c]));
	const byRecord = new Map(found.filter(c => c.source?.record && c.source?.route === o.route).map(c => [String(c.source.record), c]));
	const seen = new Set<any>();
	const ops: any[] = [];
	let added = 0;
	const out = read.map(r => {
		if (r.why) return { state: 'bad' as const, why: r.why };
		const mine = r.row.record && byRecord.get(String(r.row.record));
		const was = mine || (r.phone && byPhone.get(r.phone)) || (r.email && byEmail.get(r.email)) || null;
		const base = { phone: r.phone, email: r.email };
		if (was && seen.has(was)) return { ...base, state: 'again' as const };
		const details = Object.fromEntries(Object.entries(r.row.details || {}).map(([k, v]) => [k, detailValue(v)]).filter(([, v]) => v !== undefined));
		const source = { how: o.how, ...(o.file && { file: o.file }), ...(o.route && { route: o.route, record: r.row.record }) };
		if (!was) {
			const consent = { can: o.agreed ? 'yes' : 'none', at: now, how: o.how };
			const doc: any = { _id: new mongoose.Types.ObjectId(), ...base, name: r.name, country: r.country, details, groups: o.groups || [], sms: consent, mail: consent, source };
			seen.add(doc);
			if (r.phone) byPhone.set(r.phone, doc);
			if (r.email && !byEmail.has(r.email)) byEmail.set(r.email, doc);
			added++;
			if (o.save) {
				const { phone, email, ...rest } = doc;
				ops.push({ insertOne: { document: { ...rest, ...(phone && { phone }), ...(email && { email }), organization: scope.organization, project: scope.project, createdAt: now, updatedAt: now } } });
			}
			return { ...base, state: 'new' as const };
		}
		seen.add(was);
		// Its own record's name is the newest; anyone else's only fills a gap.
		const set: any = { updatedAt: now };
		if (r.name && (!was.name || mine || was.source?.how === o.how)) set.name = r.name;
		if (r.phone && r.phone !== was.phone && (!was.phone || mine) && !byPhone.has(r.phone)) {
			set.phone = r.phone;
			set.country = r.country;
			byPhone.set(r.phone, was);
		}
		if (r.email && r.email !== was.email && (!was.email || mine) && !byEmail.has(r.email)) {
			set.email = r.email;
			byEmail.set(r.email, was);
		}
		for (const [k, v] of Object.entries(details)) set[`details.${k}`] = v;
		// "They agreed" lifts "hasn't agreed" — never a stop.
		if (o.agreed && was.sms?.can === 'none') set.sms = { can: 'yes', at: now, how: o.how };
		// Another address: the one that didn't exist says nothing about it.
		if ((o.agreed && was.mail?.can === 'none') || (set.email && was.mail?.can === 'bounced')) set.mail = { can: 'yes', at: now, how: o.how };
		if (o.save)
			ops.push({
				updateOne: {
					filter: { _id: was._id, organization: scope.organization, project: scope.project },
					update: { $set: set, $unset: { deleted: 1 }, ...(o.groups?.length && { $addToSet: { groups: { $each: o.groups } } }) },
				},
			});
		return { ...base, state: 'have' as const, off: (was.sms?.can === 'off' && !!(r.phone || was.phone)) || (was.mail?.can === 'off' && !!(r.email || was.email)) };
	});
	if (o.save && ops.length) {
		// Someone added meanwhile by another import: that row is already here.
		await MarketingContact.bulkWrite(ops, { ordered: false, timestamps: false } as any).catch((e: any) => {
			const errors = [].concat(e?.writeErrors || []);
			if (!errors.length || errors.some((x: any) => (x.code ?? x.err?.code) !== 11000)) throw e;
			added -= errors.length;
		});
		await count(o.timeZone, { added: Math.max(0, added) });
	}
	return out;
};

/** POST /contacts/import — { rows, agreed, groups, file, check }: a piece of a file (2,000 rows at most). */
export const importRows = async (body: any) => {
	const rows = Array.isArray(body?.rows) ? body.rows : [];
	if (!rows.length) throw new TenancyError(400, 'There are no rows to add.');
	if (rows.length > 2000) throw new TenancyError(400, 'Send 2,000 rows at a time.');
	if (typeof body?.agreed !== 'boolean') throw new TenancyError(400, 'Say whether these people agreed to hear from you.');
	const s = await settingsOf();
	const groups = await groupIds(body?.groups, true);
	const known = new Set((s?.details || []).map((d: any) => d.key));
	const clean = rows.map((r: any) => ({ name: r?.name, phone: r?.phone, email: r?.email, details: Object.fromEntries(Object.entries(r?.details || {}).filter(([k]) => known.has(k))) }));
	const results = await putPeople(clean, { home: await homeCountry(), agreed: body.agreed, how: 'import', file: text(body?.file, 120), groups, save: body?.check !== true, timeZone: s?.business?.timeZone || 'UTC' });
	return { results };
};

/** Groups by id, that exist — hand-made ones only when people are put in them. */
export const groupIds = async (ids: any, hand = false) => {
	const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter(isId).slice(0, 50);
	if (!list.length) return [];
	const found: any[] = await MarketingGroup.find({ _id: { $in: list }, ...(hand && { kind: 'hand' }) }, { _id: 1 }).lean();
	if (found.length !== list.length) throw new TenancyError(400, hand ? 'One of these groups fills itself or is gone. Choose a group you fill by hand.' : 'One of these groups is gone. Choose again.');
	return found.map(g => g._id);
};

/* --------------------------------------------------- one at a time */

const view = (c: any) => ({
	_id: String(c._id),
	name: c.name || '',
	phone: c.phone || '',
	phoneText: showPhone(c.phone),
	email: c.email || '',
	country: c.country || '',
	details: c.details || {},
	groups: (c.groups || []).map(String),
	sms: { can: c.sms?.can || 'yes', at: c.sms?.at || null, how: c.sms?.how || '' },
	mail: { can: c.mail?.can || 'yes', at: c.mail?.at || null, how: c.mail?.how || '' },
	source: c.source || { how: 'typed' },
	/** Signed up with the form, and hasn't pressed the button in the email yet. */
	waiting: c.mail?.can !== 'yes' && !!c.asked && !c.asked.done,
	lastSmsAt: c.lastSmsAt || null,
	lastMailAt: c.lastMailAt || null,
	lastOpenAt: c.lastOpenAt || null,
	lastClickAt: c.lastClickAt || null,
	createdAt: c.createdAt,
});

/** The list's search: a name, an email, or a number however it's typed. */
const searchFilter = (q: string) => {
	const s = q.trim().slice(0, 80);
	if (!s) return {};
	const digits = s.replace(/\D/g, '').replace(/^(880|0)/, '');
	return { $or: [{ name: { $regex: escapeRe(s), $options: 'i' } }, { email: { $regex: escapeRe(s.toLowerCase()) } }, ...(digits.length >= 3 && !/[a-z]/i.test(s) ? [{ phone: { $regex: digits } }] : [])] };
};

/** GET /contacts?search&group&sms&mail&page&limit */
export const listContacts = async (q: any) => {
	const limit = Math.min(100, Math.max(1, Number(q?.limit) || 25));
	const page = Math.max(1, Number(q?.page) || 1);
	const and: any[] = [LIVE, searchFilter(String(q?.search || ''))];
	if (['yes', 'off', 'none'].includes(q?.sms)) and.push({ 'sms.can': q.sms });
	if (q?.sms === 'nophone') and.push({ phone: { $exists: false } });
	if (['yes', 'off', 'none', 'bounced'].includes(q?.mail)) and.push({ 'mail.can': q.mail, ...(q.mail === 'yes' && { email: { $exists: true } }) });
	if (q?.mail === 'noemail') and.push({ email: { $exists: false } });
	if (q?.group && isId(q.group)) {
		const g: any = await MarketingGroup.findById(q.group).lean();
		if (g) and.push(await groupFilter(g));
	}
	const filter = { $and: and.filter(f => Object.keys(f).length) };
	const [rows, total] = await Promise.all([
		MarketingContact.find(filter)
			.sort({ createdAt: -1, _id: -1 })
			.skip((page - 1) * limit)
			.limit(limit)
			.lean(),
		MarketingContact.countDocuments(filter),
	]);
	return { doc: rows.map(view), total, page, limit };
};

/** GET /contacts/:id — with everything they were sent. */
export const getContact = async (id: any) => {
	const c: any = isId(id) && (await MarketingContact.findOne({ _id: id, ...LIVE }).lean());
	if (!c) throw new TenancyError(404, 'This contact isn’t here any more.');
	const sent: any[] = await CampaignRecipient.find({ contact: c._id }).sort({ createdAt: -1 }).limit(50).lean();
	const names = new Map((await MarketingCampaign.find({ _id: { $in: sent.map(s => s.campaign) } }, { name: 1, channel: 1 }).lean()).map((x: any) => [String(x._id), x]));
	// The page they came from by its name, still known after it's no longer read.
	const page: any = c.source?.route && (await ModelDefinition.findOne({ route: c.source.route }, { title: 1, name: 1 }).lean());
	return {
		...view(c),
		...(page && { source: { ...c.source, title: page.title || page.name } }),
		sent: sent.map(s => ({ _id: String(s._id), campaign: String(s.campaign), name: names.get(String(s.campaign))?.name || 'Deleted campaign', channel: s.channel || 'sms', state: s.state, reason: s.reason || '', at: s.sentAt || s.createdAt, opened: !!s.openedAt, clicked: !!s.clickedAt, stopped: !!s.stoppedAt })),
	};
};

const BACK = {
	sms: { was: 'They stopped your messages.', twin: 'This person was a contact before and stopped your messages.' },
	mail: { was: 'They unsubscribed from your emails.', twin: 'This person was a contact before and unsubscribed from your emails.' },
};
const ONLY_ASKED = 'Only switch them back on if they asked you to.';

/** POST /contacts, PUT /contacts/:id — { name, phone, email, details, groups, sms: 'yes'|'off'|'none', mail: the same, confirmed? } */
export const saveContact = async (req: any, id: string | null, body: any) => {
	const was: any = id ? isId(id) && (await MarketingContact.findOne({ _id: id, ...LIVE }).lean()) : null;
	if (id && !was) throw new TenancyError(404, 'This contact isn’t here any more.');
	const home = await homeCountry();
	const has = (k: string) => body?.[k] !== undefined;
	const typed = has('phone') ? String(body.phone || '').trim() : was?.phone || '';
	const phone = typed ? toPhone(typed, home) : null;
	if (typed && !phone) throw new TenancyError(400, `${phoneProblem(typed)}. Type it like 01712 345678.`, 'phone');
	const email = (has('email') ? String(body.email || '') : was?.email || '').trim().toLowerCase();
	if (email && !EMAIL.test(email)) throw new TenancyError(400, 'That isn’t a valid email address.', 'email');
	if (!phone && !email) throw new TenancyError(400, 'Give a phone number or an email address.');
	const s = await settingsOf();
	const known = new Set((s?.details || []).map((d: any) => d.key));
	const details = has('details') ? Object.fromEntries(Object.entries(body.details || {}).filter(([k]) => known.has(k)).map(([k, v]) => [k, detailValue(v)]).filter(([, v]) => v !== undefined)) : was?.details || {};
	const groups = has('groups') ? await groupIds(body.groups, true) : was?.groups || [];
	const now = new Date();
	const moved = !!was && email !== (was.email || '');
	/** What each channel becomes. Left out, it stays; a new person's goes by what was said of the other one, except a stop. */
	const next = (key: 'sms' | 'mail') => {
		const old = was?.[key];
		// An address that didn't exist, and now another one: they had agreed.
		if (key === 'mail' && old?.can === 'bounced') return moved ? { can: ['off', 'none'].includes(body?.mail) ? body.mail : 'yes', at: now, how: 'typed' } : ['off', 'none'].includes(body?.mail) ? { can: body.mail, at: now, how: 'typed' } : old;
		const said = ['yes', 'off', 'none'].includes(body?.[key]) ? body[key] : undefined;
		const other = body?.[key === 'mail' ? 'sms' : 'mail'];
		const can = said || old?.can || (['none', 'off'].includes(other) ? 'none' : 'yes');
		return old?.can === can ? old : { can, at: now, how: 'typed' };
	};
	const consent = { sms: next('sms'), mail: next('mail') };
	const back = (from: any, words: 'was' | 'twin') => {
		for (const key of ['sms', 'mail'] as const) if (from?.[key]?.can === 'off' && consent[key].can !== 'off' && body?.confirmed !== true) throw new TenancyError(409, `${BACK[key][words]} ${ONLY_ASKED}`, 'was_off');
	};
	back(was, 'was');
	const set: any = { name: has('name') ? text(body.name, 120) : was?.name || '', country: phone ? await countryOfPhone(phone, home) : '', details, groups, ...consent };
	const twin: any = await MarketingContact.findOne({ $or: [...(phone ? [{ phone }] : []), ...(email ? [{ email }] : [])], ...(was && { _id: { $ne: was._id } }) }).lean();
	if (twin && !twin.deleted) throw new TenancyError(409, `${twin.name || showPhone(twin.phone) || twin.email} is already a contact with this ${phone && twin.phone === phone ? 'number' : 'email'}.`, 'twin');
	if (twin && !was) {
		// Deleted after they stopped: they're back, and still stopped unless whoever adds them says they asked.
		back(twin, 'twin');
		await MarketingContact.updateOne({ _id: twin._id }, { $set: { ...set, ...(phone && { phone }), ...(email && { email }) }, $unset: { deleted: 1 } });
		return getContact(twin._id);
	}
	if (twin) throw new TenancyError(409, 'That number or email belonged to someone who doesn’t want your messages. Add them as a contact of their own.', 'twin');
	if (!was) {
		const c = await MarketingContact.create({ ...set, ...(phone && { phone }), ...(email && { email }), source: { how: 'typed' } });
		await count(s?.business?.timeZone || 'UTC', { added: 1 });
		return getContact(c._id);
	}
	const unset: any = { ...(!phone && { phone: 1 }), ...(!email && { email: 1 }) };
	await MarketingContact.updateOne({ _id: was._id }, { $set: { ...set, ...(phone && { phone }), ...(email && { email }) }, ...(Object.keys(unset).length && { $unset: unset }) });
	return getContact(was._id);
};

const picked = async (body: any) => {
	const ids = (Array.isArray(body?.ids) ? body.ids : []).filter(isId).slice(0, 1000).map(oid);
	if (!ids.length) throw new TenancyError(400, 'Choose some contacts first.');
	return ids;
};

/** POST /contacts/groups — { ids, group, put: true|false } */
export const moveContacts = async (body: any) => {
	const ids = await picked(body);
	const [group] = await groupIds([body?.group], true);
	if (!group) throw new TenancyError(400, 'Choose a group.');
	const r = await MarketingContact.updateMany({ _id: { $in: ids } }, body?.put === false ? { $pull: { groups: group } } : { $addToSet: { groups: group } });
	return { changed: r.modifiedCount };
};

/** POST /contacts/delete — { ids }. Someone who stopped is only hidden, so no import can message them again. */
export const deleteContacts = async (body: any) => {
	const ids = await picked(body);
	const off = { $or: [{ 'sms.can': 'off' }, { 'mail.can': 'off' }] };
	const kept = await MarketingContact.updateMany({ _id: { $in: ids }, ...off, ...LIVE }, { $set: { deleted: true, name: '', details: {}, groups: [], source: { how: 'typed' } } });
	const gone = await MarketingContact.deleteMany({ _id: { $in: ids }, ...LIVE });
	return { deleted: kept.modifiedCount + gone.deletedCount };
};

/** GET /contacts/export.csv — a row at a time, so a long list never sits in memory. */
export const exportContacts = async (res: any) => {
	const s = await settingsOf();
	const details = s?.details || [];
	const groups = new Map((await MarketingGroup.find({ kind: 'hand' }, { name: 1 }).lean()).map((g: any) => [String(g._id), g.name]));
	// A cell starting with =, +, - or @ would run as a formula in Excel — except our own +8801… numbers.
	const cell = (v: any) => {
		const t = String(v ?? '');
		const safe = /^[=+\-@\t\r]/.test(t) && !/^\+?-?[\d.]+$/.test(t) ? `'${t}` : t;
		return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
	};
	const can: Record<string, string> = { yes: 'Yes', off: 'Stopped', none: 'Hasn’t agreed', bounced: 'Address doesn’t exist' };
	res.setHeader('Content-Type', 'text/csv; charset=utf-8');
	res.setHeader('Content-Disposition', 'attachment; filename="contacts.csv"');
	res.write(`\ufeff${['Name', 'Phone', 'Email', 'Groups', 'Can get SMS', 'Can get email', ...details.map((d: any) => d.label), 'Added'].map(cell).join(',')}\n`);
	for await (const c of MarketingContact.find(LIVE).sort({ createdAt: -1 }).lean().cursor()) {
		const row = [c.name, c.phone, c.email, (c.groups || []).map((g: any) => groups.get(String(g))).filter(Boolean).join('; '), can[c.sms?.can] || '', can[c.mail?.can] || '', ...details.map((d: any) => c.details?.[d.key]), c.createdAt?.toISOString().slice(0, 10)];
		if (!res.write(`${row.map(cell).join(',')}\n`)) await new Promise(r => res.once('drain', r));
		if (res.destroyed) return;
	}
	res.end();
};

/* ----------------------------------------------------- groups (E3) */

/** What a rule can ask, by kind of value. */
const TEXT_OPS = ['is', 'isnt', 'has', 'filled', 'empty'];
const NUMBER_OPS = ['more', 'less'];
const DATE_OPS = ['within', 'older', 'empty'];
const DAY = 24 * 60 * 60 * 1000;

const pathOf = (field: string) => (field.startsWith('details.') ? field : ({ name: 'name', phone: 'phone', email: 'email', added: 'createdAt', lastSms: 'lastSmsAt', lastMail: 'lastMailAt', opened: 'lastOpenAt', clicked: 'lastClickAt', sms: 'sms.can', mail: 'mail.can', source: 'source.how' } as Record<string, string>)[field]);
const IS_DATE = new Set(['added', 'lastSms', 'lastMail', 'opened', 'clicked']);

const checkRules = async (rules: any[]) => {
	if (!Array.isArray(rules) || !rules.length) throw new TenancyError(400, 'Add at least one rule, like “City is Dhaka”.');
	if (rules.length > 10) throw new TenancyError(400, 'A group can have 10 rules.');
	const s = await settingsOf();
	const known = new Set((s?.details || []).map((d: any) => `details.${d.key}`));
	const out = [];
	for (const r of rules) {
		const field = String(r?.field || '');
		const op = String(r?.op || '');
		if (field === 'group') {
			if (!['is', 'isnt'].includes(op)) throw new TenancyError(400, 'A group rule says “is in” or “isn’t in”.');
			const [g] = await groupIds([r?.value], true);
			if (!g) throw new TenancyError(400, 'Choose a group for the rule.');
			out.push({ field, op, value: String(g) });
			continue;
		}
		if (!pathOf(field) || (field.startsWith('details.') && !known.has(field))) throw new TenancyError(400, 'Choose what the rule looks at.');
		const ops = IS_DATE.has(field) ? DATE_OPS : [...TEXT_OPS, ...(field.startsWith('details.') ? [...NUMBER_OPS, 'within', 'older'] : [])];
		if (!ops.includes(op)) throw new TenancyError(400, 'Choose how the rule compares.');
		if (['filled', 'empty'].includes(op)) {
			out.push({ field, op });
			continue;
		}
		if (['more', 'less', 'within', 'older'].includes(op)) {
			const n = Number(r?.value);
			if (r?.value === '' || r?.value === null || !Number.isFinite(n) || (['within', 'older'].includes(op) && (n < 0 || n > 3650))) throw new TenancyError(400, 'Type a number for the rule.');
			out.push({ field, op, value: n });
			continue;
		}
		const value = text(r?.value, 120);
		if (!value) throw new TenancyError(400, 'Fill in what the rule compares with.');
		out.push({ field, op, value });
	}
	return out;
};

const ruleFilter = (r: any): any => {
	if (r.field === 'group') return r.op === 'is' ? { groups: oid(r.value) } : { groups: { $ne: oid(r.value) } };
	const p = pathOf(r.field)!;
	const date = IS_DATE.has(r.field);
	const ago = (n: number) => (date ? new Date(Date.now() - n * DAY) : new Date(Date.now() - n * DAY).toISOString().slice(0, 10));
	if (r.op === 'empty') return { [p]: { $in: [null, ''] } };
	if (r.op === 'filled') return { [p]: { $nin: [null, ''] } };
	if (r.op === 'more') return { [p]: { $gt: r.value } };
	if (r.op === 'less') return { [p]: { $lt: r.value } };
	// A detail's dates are yyyy-mm-dd text, which sorts by day.
	if (r.op === 'within') return { [p]: { $gte: ago(r.value) } };
	if (r.op === 'older') return { [p]: date ? { $lt: ago(r.value) } : { $lt: ago(r.value), $regex: '^\\d{4}-\\d\\d-\\d\\d' } };
	const v = String(r.value);
	if (r.op === 'has') return { [p]: { $regex: escapeRe(v), $options: 'i' } };
	const n = detailValue(v);
	const same = { $in: [new RegExp(`^${escapeRe(v)}$`, 'i'), ...(typeof n === 'number' ? [n] : [])] };
	return r.op === 'is' ? { [p]: same } : { [p]: { $not: same } };
};

export const groupFilter = async (g: any) => {
	if (g.kind !== 'auto') return { groups: g._id };
	const parts = (g.rules || []).map(ruleFilter);
	// No rules left is nobody, never everybody.
	return parts.length ? (g.match === 'any' ? { $or: parts } : { $and: parts }) : { _id: null };
};

/** People, and how many of them can get an SMS and an email. */
const reached = (can: string, at: string) => ({ $sum: { $cond: [{ $and: [{ $eq: [can, 'yes'] }, { $gt: [at, null] }] }, 1, 0] } });
const countOf = async (filter: any) => {
	const [r] = await MarketingContact.aggregate([
		{ $match: { $and: [LIVE, filter] } },
		{ $group: { _id: null, people: { $sum: 1 }, sms: reached('$sms.can', '$phone'), mail: reached('$mail.can', '$email') } },
	]);
	return { people: r?.people || 0, sms: r?.sms || 0, mail: r?.mail || 0 };
};

const groupView = async (g: any) => ({ _id: String(g._id), name: g.name, kind: g.kind, match: g.match, rules: g.rules || [], updatedAt: g.updatedAt, ...(await countOf(await groupFilter(g))) });

export const listGroups = async () => {
	const list: any[] = await MarketingGroup.find({}).sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).limit(200).lean();
	const out = [];
	for (const g of list) out.push(await groupView(g));
	return { doc: out, everyone: await countOf({}) };
};

/** POST /groups/look — { match, rules }: who they'd be, before saving. */
export const lookGroup = async (body: any) => {
	const filter = await groupFilter({ kind: 'auto', match: body?.match, rules: await checkRules(body?.rules) });
	const [n, some] = await Promise.all([countOf(filter), MarketingContact.find({ $and: [LIVE, filter] }).sort({ createdAt: -1 }).limit(8).lean()]);
	return { ...n, some: some.map(view) };
};

export const saveGroup = async (id: string | null, body: any) => {
	const was: any = id ? isId(id) && (await MarketingGroup.findById(id).lean()) : null;
	if (id && !was) throw new TenancyError(404, 'This group isn’t here any more.');
	const name = text(body?.name ?? was?.name, 80);
	if (!name) throw new TenancyError(400, 'Give the group a name.');
	const kind = was?.kind || (body?.kind === 'auto' ? 'auto' : 'hand');
	const set: any = { name, kind };
	if (kind === 'auto') {
		set.match = (body?.match ?? was?.match) === 'any' ? 'any' : 'all';
		set.rules = body?.rules || !was ? await checkRules(body?.rules) : was.rules;
	} else if (!was && (await MarketingGroup.countDocuments({})) >= 200) throw new TenancyError(400, 'A project can have 200 groups.');
	try {
		const g: any = was ? await MarketingGroup.findOneAndUpdate({ _id: was._id }, { $set: set }, { new: true }).lean() : (await MarketingGroup.create(set)).toObject();
		return groupView(g);
	} catch (e: any) {
		if (e?.code === 11000) throw new TenancyError(409, `There’s already a group called ${name}.`);
		throw e;
	}
};

/** DELETE /groups/:id — its people stay contacts. Not while a campaign is waiting to go to it. */
export const deleteGroup = async (id: any) => {
	const g: any = isId(id) && (await MarketingGroup.findById(id).lean());
	if (!g) throw new TenancyError(404, 'This group isn’t here any more.');
	const using: any = await MarketingCampaign.findOne({ status: { $in: ['scheduled', 'sending', 'paused'] }, listed: { $ne: true }, $or: [{ groups: g._id }, { exclude: g._id }] }, { name: 1 }).lean();
	if (using) throw new TenancyError(409, `The campaign “${using.name}” is waiting to go to this group. Cancel it first.`);
	const leaning: any = await MarketingGroup.findOne({ kind: 'auto', rules: { $elemMatch: { field: 'group', value: String(g._id) } } }, { name: 1 }).lean();
	if (leaning) throw new TenancyError(409, `The group “${leaning.name}” has a rule about this one. Change that rule first.`);
	await MarketingGroup.deleteOne({ _id: g._id });
	await Promise.all([
		MarketingContact.updateMany({ groups: g._id }, { $pull: { groups: g._id } }),
		MarketingCampaign.updateMany({ status: 'draft' }, { $pull: { groups: g._id, exclude: g._id } }),
		MarketingSettings.updateMany({ 'sources.group': g._id }, { $set: { 'sources.$[s].group': null } }, { arrayFilters: [{ 's.group': g._id }] }),
	]);
	return { ok: true };
};

/** A campaign's people: everyone or any of its groups, minus the ones left out. */
export const audienceFilter = async (c: any) => {
	const groups: any[] = await MarketingGroup.find({ _id: { $in: [...(c.groups || []), ...(c.exclude || [])] } }).lean();
	const by = new Map(groups.map(g => [String(g._id), g]));
	const filters = async (ids: any[]) => Promise.all((ids || []).map(id => by.get(String(id))).filter(Boolean).map(groupFilter));
	const [take, leave] = [await filters(c.groups), await filters(c.exclude)];
	const who = c.everyone ? {} : take.length ? { $or: take } : { _id: null };
	return { $and: [LIVE, who, ...(leave.length ? [{ $nor: leave }] : [])].filter(f => Object.keys(f).length) };
};
