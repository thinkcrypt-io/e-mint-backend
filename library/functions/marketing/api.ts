import { MarketingContact, MarketingGroup } from '../../models/tenancy/marketing.model.js';
import { serverKeyOf } from '../apiEndpoints.function.js';
import { TenancyError, isId } from '../tenancy.function.js';
import { EMAIL, LIVE, homeCountry, putPeople } from './contacts.js';
import { settingsOn, text } from './common.js';
import { phoneProblem, toPhone } from './phone.js';

/**
 * Contacts over the public API (docs/marketing/EMAIL_SMS.md §20, ES-14), for the business's own server: always with a server
 * key. Whoever has one speaks for the business, so unlike the Sign-up form it fills in and renames people — but it can't
 * undo a stop either.
 */

const enter = async (req: any) => {
	if (!(await serverKeyOf(req))) throw new TenancyError(401, 'This needs a server key (API → Keys), sent as Authorization: Bearer mint_sk_… from your own server.', 'key_required');
	return settingsOn();
};

const oneOf = async (from: any) => {
	const typed = text(from?.phone, 40);
	const phone = typed ? toPhone(typed, await homeCountry()) : null;
	if (typed && !phone) throw new TenancyError(400, `phone: ${phoneProblem(typed)}`, 'phone');
	const email = text(from?.email, 300).toLowerCase();
	if (email && (!EMAIL.test(email) || email.length > 255)) throw new TenancyError(400, 'email: not a valid email address', 'email');
	if (!phone && !email) throw new TenancyError(400, 'Send an email, a phone, or both.', 'who');
	return { phone, email };
};

const find = ({ phone, email }: { phone: string | null; email: string }): Promise<any> =>
	(phone ? MarketingContact.findOne({ phone }).lean() : Promise.resolve(null)).then((c: any) => c || (email ? MarketingContact.findOne({ email }).lean() : null)) as any;

const groupList = async (): Promise<any[]> => MarketingGroup.find({}, { name: 1, kind: 1 }).sort({ name: 1 }).lean() as any;

const view = async (c: any, s: any) => {
	const names = new Map((await groupList()).map(g => [String(g._id), g.name]));
	const label = new Map((s.details || []).map((d: any) => [d.key, d.label]));
	return {
		_id: String(c._id),
		name: c.name || '',
		email: c.email || '',
		phone: c.phone || '',
		groups: (c.groups || []).map((g: any) => names.get(String(g))).filter(Boolean),
		details: Object.fromEntries(Object.entries(c.details || {}).map(([k, v]) => [label.get(k) || k, v])),
		/** yes, no (they stopped), not-agreed, wrong-address — and none without a number or an address. */
		canGetSms: !c.phone ? 'none' : c.sms?.can === 'off' ? 'no' : c.sms?.can === 'none' ? 'not-agreed' : 'yes',
		canGetEmail: !c.email ? 'none' : ({ off: 'no', none: 'not-agreed', bounced: 'wrong-address' } as any)[c.mail?.can] || 'yes',
		createdAt: c.createdAt,
	};
};

/** Groups by name or id: ones filled by hand. */
const groupsOf = async (list: any) => {
	if (list === undefined) return [];
	if (!Array.isArray(list) || list.length > 20) throw new TenancyError(400, 'groups: send a list of group names, 20 at most', 'groups');
	const all = (await groupList()).filter(g => g.kind !== 'auto');
	return list.map(v => {
		const hit = all.find(g => (isId(v) && String(g._id) === String(v)) || g.name.toLowerCase() === text(v, 80).toLowerCase());
		if (!hit) throw new TenancyError(400, `groups: there’s no group “${text(v, 80)}” that you fill by hand${all.length ? ` — there is ${all.map(g => g.name).slice(0, 10).join(', ')}` : ''}`, 'groups');
		return hit._id;
	});
};

/** Details by their label or key. One that isn't known is refused: a typing mistake would become a detail of its own. */
const detailsOf = (from: any, s: any) => {
	if (from === undefined || from === null) return {};
	if (typeof from !== 'object' || Array.isArray(from)) throw new TenancyError(400, 'details: send an object, like { "City": "Dhaka" }', 'details');
	const known: any[] = s.details || [];
	return Object.fromEntries(
		Object.entries(from).map(([k, v]) => {
			const hit = known.find(d => d.key === k || d.label.toLowerCase() === k.trim().toLowerCase());
			if (!hit) throw new TenancyError(400, `details: “${text(k, 60)}” isn’t one of your contacts’ details${known.length ? ` — they are ${known.map(d => d.label).join(', ')}` : '. Add it in Marketing → Contacts first'}`, 'details');
			return [hit.key, v];
		})
	);
};

/** POST /marketing/contacts — { email?, phone?, name?, details?, groups?, agreed }: adds them, or fills in who's there. */
export const apiPutContact = async (req: any) => {
	const s = await enter(req);
	const b = req.body || {};
	if (typeof b.agreed !== 'boolean') throw new TenancyError(400, 'agreed: send true if this person agreed to hear from you, false if not', 'agreed');
	const who = await oneOf(b);
	const groups = await groupsOf(b.groups);
	const [r] = await putPeople([{ name: b.name, phone: who.phone, email: who.email, details: detailsOf(b.details, s) }], { home: await homeCountry(), agreed: b.agreed, how: 'api', groups, save: true, timeZone: s.business?.timeZone || 'UTC' });
	if (r.state === 'bad') throw new TenancyError(400, r.why || 'This contact can’t be saved');
	return { added: r.state === 'new', contact: await view(await find(who), s) };
};

/** GET /marketing/contacts?email= or ?phone= */
export const apiGetContact = async (req: any) => {
	const s = await enter(req);
	const c = await find(await oneOf(req.query));
	if (!c || c.deleted) throw new TenancyError(404, 'There’s no contact with that email or phone', 'not_found');
	return view(c, s);
};

/** POST /marketing/contacts/stop — { email?, phone?, channels? }: they asked, somewhere else, not to be messaged. */
export const apiStopContact = async (req: any) => {
	await enter(req);
	const who = await oneOf(req.body);
	const all = ['sms', 'email'];
	const channels = req.body?.channels === undefined ? all : req.body.channels;
	if (!Array.isArray(channels) || !channels.length || channels.some((c: any) => !all.includes(c))) throw new TenancyError(400, 'channels: send ["sms"], ["email"] or both', 'channels');
	const off = { can: 'off', at: new Date(), how: 'api' };
	const set = { ...(channels.includes('sms') && { sms: off }), ...(channels.includes('email') && { mail: off }) };
	const ids = [...(who.email ? [{ email: who.email }] : []), ...(who.phone ? [{ phone: who.phone }] : [])];
	const found: any[] = await MarketingContact.find({ $or: ids }, { email: 1, phone: 1 }).lean();
	await MarketingContact.updateMany({ _id: { $in: found.map(c => c._id) } }, { $set: set });
	// Not a contact yet: kept out of sight, so a later import can't message them.
	const unknown = ids.filter((i: any) => !found.some(c => (i.email ? c.email === i.email : c.phone === i.phone)));
	const kept = { sms: { can: 'none' }, mail: { can: 'none' }, ...set, deleted: true, source: { how: 'api' } };
	if (unknown.length) await MarketingContact.create((unknown.length === 2 ? [Object.assign({}, ...unknown)] : unknown).map((i: any) => ({ ...i, ...kept })));
	return { ok: true };
};

/** GET /marketing/groups */
export const apiGroups = async (req: any) => {
	await enter(req);
	return { doc: (await groupList()).map(g => ({ _id: String(g._id), name: g.name, fillsItself: g.kind === 'auto' })) };
};
