import crypto from 'crypto';
import { SocialConnection, SocialConnectPending, SocialDataDeletion } from '../../models/tenancy/socialConnection.model.js';
import { open, seal, last4 } from '../../../lib/crypto/secret.js';
import { GRAPH_VERSION, graph, subscribePage, unsubscribePage } from './graph.js';
import { apiBase } from './meta.js';
import { deleteChats } from './socialChats.js';

/**
 * Mint's own Meta app, "Mint Social" (docs/social-connect): a project connects its Facebook Page (and the Page's
 * Instagram) with Facebook Login for Business, and Meta's one webhook (/public/meta) is routed here by Page.
 *
 *   connectUrl()      the Facebook sign-in address, with a signed state (project, person, 15 minutes)  MB-02
 *   finishLogin()     the callback: code → user token → long-lived token → the person's Pages, kept 15 min  MB-02
 *   connectPages()    the picked Pages: subscribe each to the app and save it (one Page, one project)  MB-03
 *   disconnectPage()  unsubscribe and forget  MB-03
 *   connectionFor()   the webhook's lookup by Page id or Instagram id  MB-04
 */

export const mintMetaApp = () => ({
	id: String(process.env.META_APP_ID || ''),
	secret: String(process.env.META_APP_SECRET || ''),
	configId: String(process.env.META_LOGIN_CONFIG_ID || ''),
	verifyToken: String(process.env.META_VERIFY_TOKEN || ''),
});
export const mintMetaReady = () => {
	const a = mintMetaApp();
	return !!(a.id && a.secret && a.configId);
};

export const callbackUrl = () => `${apiBase()}/tenant/api/meta/callback`;
export const tenantUrl = () => String(process.env.TENANT_FRONTEND_URL || 'http://localhost:3001').replace(/\/$/, '');

export class ConnectError extends Error {
	status: number;
	code: string;
	extra?: any;
	constructor(status: number, message: string, code: string, extra?: any) {
		super(message);
		this.status = status;
		this.code = code;
		this.extra = extra;
	}
}

/* ------------------------------------------------------------ state */

const STATE_TTL = 15 * 60 * 1000;
const stateKey = () => crypto.createHash('sha256').update(`mint-social-state:${mintMetaApp().secret}`).digest();
const sign = (body: string) => crypto.createHmac('sha256', stateKey()).update(body).digest('base64url');

export const makeState = (s: { project: string; organization: string; user: string }) => {
	const body = Buffer.from(JSON.stringify({ p: s.project, o: s.organization, u: s.user, x: Date.now() + STATE_TTL, n: crypto.randomBytes(6).toString('hex') })).toString('base64url');
	return `${body}.${sign(body)}`;
};

export const readState = (state: string) => {
	const [body, sig] = String(state || '').split('.');
	if (!body || !sig) return null;
	const want = Buffer.from(sign(body));
	const got = Buffer.from(sig);
	if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
	try {
		const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
		if (!v?.p || !v?.u || !v?.o || Number(v.x) < Date.now()) return null;
		return { project: String(v.p), organization: String(v.o), user: String(v.u) };
	} catch {
		return null;
	}
};

/** The Facebook Login for Business address for this project and person. */
export const connectUrl = (s: { project: string; organization: string; user: string }) => {
	const app = mintMetaApp();
	const q = new URLSearchParams({
		client_id: app.id,
		redirect_uri: callbackUrl(),
		config_id: app.configId,
		response_type: 'code',
		override_default_response_type: 'true',
		state: makeState(s),
	});
	return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${q.toString()}`;
};

/* ------------------------------------------------------------ the callback */

const pictureOf = (p: any) => String(p?.picture?.data?.url || '').slice(0, 1000);

/** All the person's Pages (a few pages of results at most). */
const pagesOf = async (userToken: string) => {
	const out: any[] = [];
	let after = '';
	for (let i = 0; i < 5; i++) {
		const r = await graph('me/accounts', userToken, {
			query: { fields: 'id,name,picture{url},access_token,instagram_business_account{id,username}', limit: '100', ...(after && { after }) },
		});
		if (!r.ok) throw new ConnectError(400, `Facebook didn’t list your Pages: ${r.error}`, 'meta_pages');
		out.push(...(r.out?.data || []));
		after = r.out?.paging?.next ? String(r.out?.paging?.cursors?.after || '') : '';
		if (!after) break;
	}
	return out.filter((p) => p?.id && p?.access_token);
};

/**
 * The code Meta sent back → the person's Pages, kept 15 minutes for them to pick from. Returns the pending id.
 * Page tokens made from a long-lived user token don't expire (D8).
 */
export const finishLogin = async (code: string, s: { project: string; organization: string; user: string }) => {
	const app = mintMetaApp();
	const short = await graph('oauth/access_token', '', { query: { client_id: app.id, client_secret: app.secret, redirect_uri: callbackUrl(), code } });
	if (!short.ok || !short.out?.access_token) throw new ConnectError(400, `Facebook didn’t finish the sign-in: ${short.error || 'no token'}`, 'meta_code');
	const long = await graph('oauth/access_token', '', {
		query: { grant_type: 'fb_exchange_token', client_id: app.id, client_secret: app.secret, fb_exchange_token: short.out.access_token },
	});
	const userToken = String(long.out?.access_token || short.out.access_token);
	const me = await graph('me', userToken, { query: { fields: 'id' } });
	const pages = await pagesOf(userToken);
	const pending: any = await SocialConnectPending.create({
		organization: s.organization,
		project: s.project,
		user: s.user,
		fbUserId: String(me.out?.id || ''),
		pages: pages.map((p) => ({
			id: String(p.id),
			name: String(p.name || '').slice(0, 200),
			picture: pictureOf(p),
			token: seal(String(p.access_token)),
			igId: String(p.instagram_business_account?.id || ''),
			igUsername: String(p.instagram_business_account?.username || ''),
		})),
	});
	return String(pending._id);
};

/* ------------------------------------------------------------ pick, connect, disconnect */

/** What the panel shows: never a token. */
export const connectionView = (c: any) => ({
	pageId: c.pageId,
	pageName: c.pageName || '',
	pagePicture: c.pagePicture || '',
	igId: c.igId || '',
	igUsername: c.igUsername || '',
	messenger: c.messenger !== false,
	instagram: c.instagram !== false,
	status: c.status || 'active',
	tokenLast4: c.tokenLast4 || '',
	connectedAt: c.connectedAt || null,
	connectedBy: c.connectedBy || null,
	lastEventAt: c.lastEventAt || null,
	lastError: c.lastError || '',
	lastErrorAt: c.lastErrorAt || null,
});

const pendingOf = async (id: string, project: string, user: string) => {
	if (!/^[a-f0-9]{24}$/i.test(String(id || ''))) throw new ConnectError(404, 'That Facebook sign-in has expired — press Connect Facebook again.', 'meta_pending');
	const p: any = await SocialConnectPending.findOne({ _id: id, project, user }).lean();
	if (!p) throw new ConnectError(404, 'That Facebook sign-in has expired — press Connect Facebook again.', 'meta_pending');
	return p;
};

/**
 * The Pages to choose from after signing in, each with where it is connected now (this project, another one, or
 * nowhere). `projectName` resolves another project's name for the panel.
 */
export const pendingView = async (id: string, project: string, user: string, projectName: (id: string) => Promise<string>) => {
	const p = await pendingOf(id, project, user);
	const ids = p.pages.map((x: any) => x.id);
	const existing: any[] = await SocialConnection.find({ pageId: { $in: ids }, status: { $ne: 'disconnected' } }, { pageId: 1, project: 1 }).lean();
	const where = new Map(existing.map((c) => [c.pageId, String(c.project)]));
	const pages = await Promise.all(
		p.pages.map(async (x: any) => {
			const in_ = where.get(x.id);
			return {
				id: x.id,
				name: x.name,
				picture: x.picture,
				igId: x.igId,
				igUsername: x.igUsername,
				connected: in_ === String(project) ? 'here' : in_ ? 'elsewhere' : '',
				...(in_ && in_ !== String(project) && { elsewhere: await projectName(in_) }),
			};
		})
	);
	return { id: String(p._id), pages, expiresAt: new Date(new Date(p.createdAt).getTime() + 15 * 60 * 1000) };
};

/**
 * Connect the picked Pages to the project. A Page already in another project is refused unless `move` (then it
 * leaves that project). Each Page is subscribed to Mint's app first; a Page Meta won't subscribe isn't saved.
 */
export const connectPages = async (a: { pending: string; pages: string[]; move?: boolean; project: string; organization: string; user: string }) => {
	const p = await pendingOf(a.pending, a.project, a.user);
	const chosen = p.pages.filter((x: any) => a.pages.includes(x.id));
	if (!chosen.length) throw new ConnectError(400, 'Pick at least one Page.', 'meta_none');

	const taken: any[] = await SocialConnection.find({ pageId: { $in: chosen.map((x: any) => x.id) }, project: { $ne: a.project }, status: { $ne: 'disconnected' } }, { pageId: 1, pageName: 1, project: 1 }).lean();
	if (taken.length && !a.move)
		throw new ConnectError(409, `${taken.map((t) => t.pageName || t.pageId).join(', ')} ${taken.length > 1 ? 'are' : 'is'} connected to another project. Move ${taken.length > 1 ? 'them' : 'it'} here?`, 'meta_taken', {
			pages: taken.map((t) => t.pageId),
		});

	const connected: any[] = [];
	const failed: { pageId: string; name: string; error: string }[] = [];
	for (const x of chosen) {
		const token = open(x.token);
		const sub = await subscribePage(x.id, token);
		if (!sub.ok) {
			failed.push({ pageId: x.id, name: x.name, error: sub.error });
			continue;
		}
		const c: any = await SocialConnection.findOneAndUpdate(
			{ pageId: x.id },
			{
				$set: {
					pageName: x.name,
					pagePicture: x.picture,
					igId: x.igId,
					igUsername: x.igUsername,
					organization: a.organization,
					project: a.project,
					pageToken: seal(token),
					tokenLast4: last4(token),
					connectedBy: a.user,
					connectedAt: new Date(),
					fbUserId: p.fbUserId || '',
					status: 'active',
					lastError: '',
				},
				$setOnInsert: { messenger: true, instagram: true },
			},
			{ upsert: true, new: true }
		).lean();
		connected.push(connectionView(c));
	}
	if (connected.length) await SocialConnectPending.deleteOne({ _id: p._id });
	return { connected, failed, moved: taken.filter((t) => connected.some((c) => c.pageId === t.pageId)).map((t) => ({ pageId: t.pageId, from: String(t.project) })) };
};

export const listConnections = async (project: string) => {
	const list: any[] = await SocialConnection.find({ project, status: { $ne: 'disconnected' } }).sort({ connectedAt: 1 }).lean();
	return list.map(connectionView);
};

export const updateConnection = async (project: string, pageId: string, set: { messenger?: boolean; instagram?: boolean }) => {
	const c: any = await SocialConnection.findOneAndUpdate({ project, pageId }, { $set: set }, { new: true }).lean();
	if (!c) throw new ConnectError(404, 'That Page isn’t connected to this project.', 'meta_no_page');
	return connectionView(c);
};

/**
 * Stop Meta sending the Page's messages (best effort: a dead token can't) and forget the Page. With `chats`, its saved
 * chats are deleted for good first (socialChats.ts); if that fails, the Page stays connected so it can be tried again.
 */
export const disconnectPage = async (project: string, pageId: string, { chats = false } = {}) => {
	const c: any = await SocialConnection.findOne({ project, pageId }).select('+pageToken').lean();
	if (!c) throw new ConnectError(404, 'That Page isn’t connected to this project.', 'meta_no_page');
	let deletedChats = 0;
	if (chats) {
		// Its messages stop being answered now, so none is saved behind the delete
		await SocialConnection.updateOne({ _id: c._id }, { $set: { status: 'disconnected' } });
		try {
			deletedChats = await deleteChats(project, 'page', pageId);
		} catch (e: any) {
			console.error('disconnect Page, chats:', e?.message);
			await SocialConnection.updateOne({ _id: c._id }, { $set: { status: c.status } });
			throw new ConnectError(500, 'Its chats couldn’t all be deleted, so the Page is still connected. Try again.', 'chats_not_deleted');
		}
	}
	let unsubscribed = false;
	try {
		unsubscribed = (await unsubscribePage(pageId, open(c.pageToken))).ok;
	} catch {
		unsubscribed = false;
	}
	await SocialConnection.deleteOne({ _id: c._id });
	return { pageId, unsubscribed, deletedChats };
};

/* ------------------------------------------------------------ the webhook's lookup */

/** The connection a webhook entry belongs to: by Page id for Messenger, by Instagram account id for Instagram. */
export const connectionFor = async (channel: 'messenger' | 'instagram', id: string) => {
	if (!id) return null;
	const c: any = await SocialConnection.findOne({ ...(channel === 'instagram' ? { igId: id } : { pageId: id }), status: { $ne: 'disconnected' } })
		.select('+pageToken')
		.lean();
	if (!c) return null;
	let pageToken = '';
	try {
		pageToken = open(c.pageToken);
	} catch {
		pageToken = '';
	}
	return { ...c, pageToken };
};

export const noteConnection = (id: any, fields: Record<string, any>) => SocialConnection.updateOne({ _id: id }, { $set: fields }).catch(() => null);

/* ------------------------------------------------------------ token health (MB-05, D8) */

/**
 * The Page's token stopped working: mark it, and tell the project's chatbot builders once (not on every message).
 * `why` is what the panel shows.
 */
export const markDead = async (c: any, why: string) => {
	const before: any = await SocialConnection.findOneAndUpdate(
		{ _id: c._id },
		{ $set: { status: 'token_invalid', lastError: why.slice(0, 300), lastErrorAt: new Date() } },
		{ new: false, projection: { status: 1, pageName: 1, pageId: 1, project: 1, organization: 1 } }
	).lean();
	if (!before || before.status !== 'active') return;
	try {
		const { notifyTenant, projectAudience, projectHrefFor } = await import('../tenantNotify.function.js');
		const people = await projectAudience({ organization: before.organization, project: before.project, permission: 'build' });
		const href = await projectHrefFor(before.project, '/social-bot');
		await notifyTenant(
			people.map((recipient: any) => ({
				recipient,
				organization: before.organization,
				project: before.project,
				type: 'social_bot',
				title: `Reconnect ${before.pageName || 'your Facebook Page'}`,
				message: `The social bot can’t answer on ${before.pageName || 'the Page'} any more: ${why}`,
				href,
			}))
		);
	} catch (e: any) {
		console.error('social bot notify:', e?.message);
	}
};

/** Meta's signed_request (deauthorize, data deletion): `<sig>.<payload>`, HMAC-SHA256 of the payload with the app secret. */
export const readSignedRequest = (signed: string) => {
	const secret = mintMetaApp().secret;
	const [sig, payload] = String(signed || '').split('.');
	if (!secret || !sig || !payload) return null;
	const want = crypto.createHmac('sha256', secret).update(payload).digest();
	const got = Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
	if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
	try {
		const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
		if (String(data?.algorithm || '').toUpperCase() !== 'HMAC-SHA256' || !data?.user_id) return null;
		return { userId: String(data.user_id) };
	} catch {
		return null;
	}
};

/** The person removed Mint Social from their Facebook account: every Page they connected stops working. */
export const deauthorize = async (fbUserId: string) => {
	const list: any[] = await SocialConnection.find({ fbUserId, status: 'active' }).lean();
	for (const c of list) await markDead(c, 'The person who connected it removed Mint Social from their Facebook account.');
	await SocialConnectPending.deleteMany({ fbUserId });
	// WhatsApp numbers they connected too (docs/social-connect/WHATSAPP.md W10)
	const { deauthorizeWa } = await import('./whatsappConnect.js');
	return list.length + (await deauthorizeWa(fbUserId));
};

/** The person asked Facebook to delete what Mint holds for them: their connections and pending choices go. */
export const deleteUserData = async (fbUserId: string) => {
	const pages = await SocialConnection.deleteMany({ fbUserId });
	await SocialConnectPending.deleteMany({ fbUserId });
	const { deleteWaUserData } = await import('./whatsappConnect.js');
	const numbers = await deleteWaUserData(fbUserId);
	const code = crypto.randomBytes(9).toString('base64url');
	await SocialDataDeletion.create({ code, pages: (pages.deletedCount || 0) + numbers });
	return { code, url: `${apiBase()}/public/meta/deletion/${code}` };
};

/** Once a day: ask Meta whether each active Page token still works (catches the silent breaks). */
export const sweepTokens = async () => {
	const app = mintMetaApp();
	if (!app.id || !app.secret) return 0;
	const list: any[] = await SocialConnection.find({ status: 'active' }).select('+pageToken').lean();
	let dead = 0;
	for (const c of list) {
		let token = '';
		try {
			token = open(c.pageToken);
		} catch {
			token = '';
		}
		const r = token ? await graph('debug_token', `${app.id}|${app.secret}`, { query: { input_token: token } }).catch(() => null) : null;
		if (r && !r.ok) continue; // Meta itself failing: try again tomorrow
		const d = r?.out?.data;
		if (!token || d?.is_valid === false) {
			dead++;
			await markDead(c, String(d?.error?.message || 'Facebook no longer accepts this Page’s token — connect the Page again.'));
		}
		await new Promise((res) => setTimeout(res, 200));
	}
	return dead;
};

let sweeping = false;
export const scheduleSocialSweep = () => {
	const ms = Number(process.env.SOCIAL_SWEEP_MS) || 24 * 3600 * 1000;
	setInterval(async () => {
		if (sweeping) return;
		sweeping = true;
		try {
			await sweepTokens();
			const { sweepWaTokens } = await import('./whatsappConnect.js');
			await sweepWaTokens();
		} catch (e: any) {
			console.error('social sweep:', e?.message);
		} finally {
			sweeping = false;
		}
	}, ms).unref();
};
