import { WhatsAppConnection, WhatsAppPending } from '../../models/tenancy/whatsappConnection.model.js';
import { open, seal, last4 } from '../../../lib/crypto/secret.js';
import { GRAPH_VERSION, graph } from './graph.js';
import { deleteChats } from './socialChats.js';
import { ConnectError, mintMetaApp } from './socialConnect.js';
import { numbersOf, phoneOf, registerNumber, subscribeWaba, unsubscribeWaba } from './whatsapp.js';

/**
 * WhatsApp through Mint's own Meta app, "Mint Social" (docs/social-connect/WHATSAPP.md WA-03).
 *
 *   connectInfo()     what the panel's Embedded Signup popup needs (app id, configuration id)
 *   finishSignup()    the popup's code (+ the WABA and number it reported) → the numbers to pick, kept 15 min
 *   connectNumber()   subscribe the WABA, register the number with its PIN, save it (one number, one project)
 *   connectionForNumber()  the webhook's lookup by phone_number_id
 */

export const waConfigId = () => String(process.env.META_WA_CONFIG_ID || '');
export const mintWaReady = () => {
	const a = mintMetaApp();
	return !!(a.id && a.secret && waConfigId());
};

export const connectInfo = () => ({ ready: mintWaReady(), appId: mintMetaApp().id, configId: waConfigId(), graphVersion: GRAPH_VERSION });

/* ------------------------------------------------------------ Embedded Signup */

/** The WABAs a business token may manage, from debug_token's granular scopes (when the popup didn't say). */
const wabasOfToken = async (token: string) => {
	const app = mintMetaApp();
	const r = await graph('debug_token', `${app.id}|${app.secret}`, { query: { input_token: token } });
	const d = r.out?.data || {};
	const ids = new Set<string>();
	for (const s of d.granular_scopes || []) if (['whatsapp_business_management', 'whatsapp_business_messaging'].includes(s?.scope)) for (const id of s.target_ids || []) ids.add(String(id));
	return { ids: [...ids], userId: String(d.user_id || '') };
};

/**
 * The code from Embedded Signup → the numbers the person can pick, kept 15 minutes. The JS SDK's code is exchanged
 * without a redirect_uri. The token is a Business Integration System User token: it doesn't expire (W10).
 */
export const finishSignup = async (a: { code: string; wabaId?: string; phoneNumberId?: string; project: string; organization: string; user: string }) => {
	const app = mintMetaApp();
	const t = await graph('oauth/access_token', '', { query: { client_id: app.id, client_secret: app.secret, code: a.code } });
	const token = String(t.out?.access_token || '');
	if (!t.ok || !token) throw new ConnectError(400, `Meta didn’t finish the WhatsApp sign-up: ${t.error || 'no token'}`, 'wa_code');

	const scopes = await wabasOfToken(token).catch(() => ({ ids: [] as string[], userId: '' }));
	const wabas = [...new Set([a.wabaId, ...scopes.ids].filter(Boolean) as string[])].slice(0, 10);
	if (!wabas.length) throw new ConnectError(400, 'Meta didn’t share a WhatsApp Business account. Run Connect WhatsApp again and finish every step of the pop-up.', 'wa_no_waba');

	const numbers: any[] = [];
	for (const wabaId of wabas) {
		const w = await graph(wabaId, token, { query: { fields: 'id,name' } }).catch(() => null);
		const list = await numbersOf(wabaId, token);
		for (const n of list.numbers) numbers.push({ ...n, wabaId, wabaName: String(w?.out?.name || '') });
	}
	if (!numbers.length) throw new ConnectError(400, 'That WhatsApp Business account has no phone number yet. Add one in the pop-up (or in WhatsApp Manager) and connect again.', 'wa_no_number');
	if (a.phoneNumberId) numbers.sort((x, y) => (x.id === a.phoneNumberId ? -1 : y.id === a.phoneNumberId ? 1 : 0));

	const p: any = await WhatsAppPending.create({ organization: a.organization, project: a.project, user: a.user, fbUserId: scopes.userId, token: seal(token), numbers });
	return String(p._id);
};

const pendingOf = async (id: string, project: string, user: string) => {
	const gone = () => new ConnectError(404, 'That WhatsApp sign-up has expired — press Connect WhatsApp again.', 'wa_pending');
	if (!/^[a-f0-9]{24}$/i.test(String(id || ''))) throw gone();
	const p: any = await WhatsAppPending.findOne({ _id: id, project, user }).lean();
	if (!p) throw gone();
	return p;
};

/** The numbers to choose from, each with where it is connected now. Never a token. */
export const waPendingView = async (id: string, project: string, user: string, projectName: (id: string) => Promise<string>) => {
	const p = await pendingOf(id, project, user);
	const existing: any[] = await WhatsAppConnection.find({ phoneNumberId: { $in: p.numbers.map((n: any) => n.id) } }, { phoneNumberId: 1, project: 1 }).lean();
	const where = new Map(existing.map((c) => [c.phoneNumberId, String(c.project)]));
	const numbers = await Promise.all(
		p.numbers.map(async (n: any) => {
			const in_ = where.get(n.id);
			return {
				id: n.id,
				wabaId: n.wabaId,
				wabaName: n.wabaName,
				number: n.number,
				name: n.name,
				quality: n.quality,
				verified: n.verified !== false,
				connected: in_ === String(project) ? 'here' : in_ ? 'elsewhere' : '',
				...(in_ && in_ !== String(project) && { elsewhere: await projectName(in_) }),
			};
		})
	);
	return { id: String(p._id), numbers, expiresAt: new Date(new Date(p.createdAt).getTime() + 15 * 60 * 1000) };
};

/** What the panel shows: never a token. */
export const waView = (c: any) => ({
	phoneNumberId: c.phoneNumberId,
	wabaId: c.wabaId,
	number: c.number || '',
	name: c.name || '',
	quality: c.quality || '',
	on: c.on !== false,
	status: c.status || 'active',
	tokenLast4: c.tokenLast4 || '',
	connectedAt: c.connectedAt || null,
	lastEventAt: c.lastEventAt || null,
	lastError: c.lastError || '',
	lastErrorAt: c.lastErrorAt || null,
});

/**
 * Connect the picked number to the project: the WABA subscribed to Mint's app, the number registered for the Cloud
 * API with the person's PIN, then saved. A number in another project is refused unless `move`.
 */
export const connectNumber = async (a: { pending: string; phoneNumberId: string; pin: string; move?: boolean; project: string; organization: string; user: string }) => {
	const p = await pendingOf(a.pending, a.project, a.user);
	const n = p.numbers.find((x: any) => x.id === a.phoneNumberId);
	if (!n) throw new ConnectError(400, 'Pick one of the numbers from the sign-up.', 'wa_none');

	const taken: any = await WhatsAppConnection.findOne({ phoneNumberId: n.id, project: { $ne: a.project } }, { project: 1 }).lean();
	if (taken && !a.move) throw new ConnectError(409, `${n.number || 'That number'} is connected to another project. Move it here?`, 'wa_taken', { numbers: [n.id] });

	const token = open(p.token);
	const sub = await subscribeWaba(n.wabaId, token);
	if (!sub.ok) throw new ConnectError(400, `Meta didn’t send this WhatsApp account’s messages to Mint: ${sub.error}`, 'wa_subscribe');
	const reg = await registerNumber(n.id, token, a.pin);
	if (!reg.ok)
		throw new ConnectError(
			400,
			/pin|two.?step|2fa/i.test(reg.error) ? `That PIN didn’t work: ${reg.error} If the number already has a two-step PIN, use that one.` : `Meta didn’t register ${n.number || 'the number'}: ${reg.error}`,
			'wa_register'
		);
	const fresh = await phoneOf(n.id, token);

	const c: any = await WhatsAppConnection.findOneAndUpdate(
		{ phoneNumberId: n.id },
		{
			$set: {
				wabaId: n.wabaId,
				number: (fresh.ok && fresh.number) || n.number,
				name: (fresh.ok && fresh.name) || n.name,
				quality: (fresh.ok && fresh.quality) || n.quality,
				organization: a.organization,
				project: a.project,
				token: seal(token),
				tokenLast4: last4(token),
				connectedBy: a.user,
				connectedAt: new Date(),
				fbUserId: p.fbUserId || '',
				status: 'active',
				lastError: '',
			},
			$setOnInsert: { on: true },
		},
		{ upsert: true, new: true }
	).lean();
	await WhatsAppPending.deleteOne({ _id: p._id });
	return { connected: waView(c), moved: taken ? { phoneNumberId: n.id, from: String(taken.project) } : null };
};

export const listWa = async (project: string) => ((await WhatsAppConnection.find({ project, status: { $ne: 'disconnected' } }).sort({ connectedAt: 1 }).lean()) as any[]).map(waView);

export const updateWa = async (project: string, phoneNumberId: string, set: { on?: boolean }) => {
	const c: any = await WhatsAppConnection.findOneAndUpdate({ project, phoneNumberId }, { $set: set }, { new: true }).lean();
	if (!c) throw new ConnectError(404, 'That number isn’t connected to this project.', 'wa_no_number');
	return waView(c);
};

/**
 * Forget the number. The WABA stops sending to Mint's app only when no other connected number uses it. With `chats`, its
 * saved chats are deleted for good first (socialChats.ts); if that fails, the number stays connected.
 */
export const disconnectWa = async (project: string, phoneNumberId: string, { chats = false } = {}) => {
	const c: any = await WhatsAppConnection.findOne({ project, phoneNumberId }).select('+token').lean();
	if (!c) throw new ConnectError(404, 'That number isn’t connected to this project.', 'wa_no_number');
	let deletedChats = 0;
	if (chats) {
		await WhatsAppConnection.updateOne({ _id: c._id }, { $set: { status: 'disconnected' } });
		try {
			deletedChats = await deleteChats(project, 'whatsapp', phoneNumberId);
		} catch (e: any) {
			console.error('disconnect WhatsApp, chats:', e?.message);
			await WhatsAppConnection.updateOne({ _id: c._id }, { $set: { status: c.status } });
			throw new ConnectError(500, 'Its chats couldn’t all be deleted, so the number is still connected. Try again.', 'chats_not_deleted');
		}
	}
	await WhatsAppConnection.deleteOne({ _id: c._id });
	let unsubscribed = false;
	if (!(await WhatsAppConnection.exists({ wabaId: c.wabaId }))) {
		try {
			unsubscribed = await unsubscribeWaba(c.wabaId, open(c.token));
		} catch {
			unsubscribed = false;
		}
	}
	return { phoneNumberId, unsubscribed, deletedChats };
};

/* ------------------------------------------------------------ the webhook's lookup and token health */

export const connectionForNumber = async (phoneNumberId: string) => {
	if (!phoneNumberId) return null;
	const c: any = await WhatsAppConnection.findOne({ phoneNumberId, status: { $ne: 'disconnected' } }).select('+token').lean();
	if (!c) return null;
	let token = '';
	try {
		token = open(c.token);
	} catch {
		token = '';
	}
	return { ...c, token };
};

export const noteWa = (id: any, fields: Record<string, any>) => WhatsAppConnection.updateOne({ _id: id }, { $set: fields }).catch(() => null);

/** The number's token stopped working: mark it, and tell the project's chatbot builders once. */
export const markWaDead = async (c: any, why: string) => {
	const before: any = await WhatsAppConnection.findOneAndUpdate(
		{ _id: c._id },
		{ $set: { status: 'token_invalid', lastError: why.slice(0, 300), lastErrorAt: new Date() } },
		{ new: false, projection: { status: 1, number: 1, name: 1, project: 1, organization: 1 } }
	).lean();
	if (!before || before.status !== 'active') return;
	try {
		const { notifyTenant, projectAudience, projectHrefFor } = await import('../tenantNotify.function.js');
		const people = await projectAudience({ organization: before.organization, project: before.project, permission: 'build' });
		const href = await projectHrefFor(before.project, '/social-bot?tab=whatsapp');
		const label = before.number || before.name || 'your WhatsApp number';
		await notifyTenant(
			people.map((recipient: any) => ({
				recipient,
				organization: before.organization,
				project: before.project,
				type: 'social_bot',
				title: `Reconnect ${label}`,
				message: `The social bot can’t answer on WhatsApp (${label}) any more: ${why}`,
				href,
			}))
		);
	} catch (e: any) {
		console.error('whatsapp notify:', e?.message);
	}
};

/** Deauthorize (W10): every number the person connected stops working. */
export const deauthorizeWa = async (fbUserId: string) => {
	if (!fbUserId) return 0;
	const list: any[] = await WhatsAppConnection.find({ fbUserId, status: 'active' }).lean();
	for (const c of list) await markWaDead(c, 'The person who connected it removed Mint Social from their Facebook account.');
	await WhatsAppPending.deleteMany({ fbUserId });
	return list.length;
};

export const deleteWaUserData = async (fbUserId: string) => {
	if (!fbUserId) return 0;
	const r = await WhatsAppConnection.deleteMany({ fbUserId });
	await WhatsAppPending.deleteMany({ fbUserId });
	return r.deletedCount || 0;
};

/** The daily sweep's WhatsApp half: debug_token on each active number's token. */
export const sweepWaTokens = async () => {
	const app = mintMetaApp();
	if (!app.id || !app.secret) return 0;
	const list: any[] = await WhatsAppConnection.find({ status: 'active' }).select('+token').lean();
	let dead = 0;
	for (const c of list) {
		let token = '';
		try {
			token = open(c.token);
		} catch {
			token = '';
		}
		const r = token ? await graph('debug_token', `${app.id}|${app.secret}`, { query: { input_token: token } }).catch(() => null) : null;
		if (r && !r.ok) continue;
		const d = r?.out?.data;
		if (!token || d?.is_valid === false) {
			dead++;
			await markWaDead(c, String(d?.error?.message || 'Meta no longer accepts this number’s token — connect WhatsApp again.'));
		}
		await new Promise((res) => setTimeout(res, 200));
	}
	return dead;
};
