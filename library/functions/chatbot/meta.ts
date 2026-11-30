import crypto from 'crypto';
import ChatbotSettings from '../../models/tenancy/chatbotSettings.model.js';
import { isSealed, open } from '../../../lib/crypto/secret.js';
import { reply, staffMessage } from './reply.js';

/**
 * The social bot (docs/chatbot, Social bot tab): a project's chatbot answering on its Facebook Page (Messenger) and
 * the Page's linked Instagram account, through the project's own Meta app.
 *
 * Meta → POST /public/meta/<project id> (routes-public/meta.ts), signed with the app secret. The answer to Meta goes
 * out at once; each message is then answered here, in the project's scope, with the same reply() as the website chat,
 * and sent back through the Graph API with the Page token. Instagram goes through the Page too (Messenger API for
 * Instagram), so one token serves both.
 */

export const GRAPH = 'https://graph.facebook.com/v21.0';
/** Where Meta calls. Mint's API server; META_WEBHOOK_BASE only for a test server. */
export const metaWebhookUrl = (projectId: string) => `${String(process.env.META_WEBHOOK_BASE || 'https://api.mintapp.cloud').replace(/\/$/, '')}/public/meta/${projectId}`;
export const newVerifyToken = () => `mint_${crypto.randomBytes(18).toString('base64url')}`;

const unseal = (v?: string) => {
	try {
		return v && isSealed(v) ? open(v) : '';
	} catch {
		return '';
	}
};

/** The project's Meta settings with the secret and token opened. Call inside the project's scope. */
export const metaSettings = async () => {
	const s: any = await ChatbotSettings.findOne({}).select('+metaAppSecret +metaPageToken').lean();
	if (!s) return null;
	return { ...s, appSecret: unseal(s.metaAppSecret), pageToken: unseal(s.metaPageToken) };
};

/** Meta's x-hub-signature-256 over the exact bytes it sent. */
export const signedByMeta = (raw: Buffer | undefined, header: string, secret: string) => {
	if (!raw || !secret || !header.startsWith('sha256=')) return false;
	const got = Buffer.from(header.slice(7), 'hex');
	const want = crypto.createHmac('sha256', secret).update(raw).digest();
	return got.length === want.length && crypto.timingSafeEqual(got, want);
};

/* ------------------------------------------------------------ Graph API */

const graph = async (path: string, token: string, init?: { method?: string; body?: any }) => {
	const url = `${GRAPH}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`;
	const res = await fetch(url, {
		method: init?.method || 'GET',
		...(init?.body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) }),
		signal: AbortSignal.timeout(15_000),
	});
	const out: any = await res.json().catch(() => null);
	return { ok: res.ok, status: res.status, out, error: String(out?.error?.message || (res.ok ? '' : `Meta answered ${res.status}`)).slice(0, 300) };
};

/**
 * The Page a token belongs to. With the app's id and secret, Meta's debug_token says it (and that it's this app's
 * Page token) without any Page permission — `me?fields=id,name` needs pages_read_engagement, which Messenger-only
 * tokens often lack. The Page's name is best effort.
 */
export const pageOfToken = async (token: string, app?: { id: string; secret: string }) => {
	if (app?.id && app.secret) {
		const r = await graph(`debug_token?input_token=${encodeURIComponent(token)}`, `${app.id}|${app.secret}`);
		const d = r.out?.data;
		if (!r.ok || !d) return { ok: false as const, error: r.error || 'Meta refused the token.' };
		if (!d.is_valid) return { ok: false as const, error: String(d.error?.message || 'The token is no longer valid — generate a new one.') };
		if (String(d.type || '').toUpperCase() !== 'PAGE' || !d.profile_id)
			return { ok: false as const, error: 'That’s not a Page access token — press Generate next to the Page in Messenger API Settings.' };
		if (String(d.app_id || '') !== String(app.id)) return { ok: false as const, error: 'That token was made by a different Meta app.' };
		const id = String(d.profile_id);
		const n = await graph(`${id}?fields=name`, token).catch(() => null);
		return { ok: true as const, id, name: String((n?.ok && n.out?.name) || '') };
	}
	const r = await graph('me?fields=id,name', token);
	if (!r.ok) return { ok: false as const, error: r.error || 'Meta refused the token.' };
	return { ok: true as const, id: String(r.out?.id || ''), name: String(r.out?.name || '') };
};

/** Whether an App ID and secret belong together: Meta answers an app token (id|secret) only for its own app. */
export const appSecretFits = async (appId: string, secret: string) => {
	const r = await graph(`${appId}?fields=id,name`, `${appId}|${secret}`);
	return r.ok && String(r.out?.id || '') === appId ? { ok: true as const, name: String(r.out?.name || '') } : { ok: false as const, error: r.error || 'Meta didn’t accept that App ID and secret.' };
};

/** Subscribe the app to the Page's messages, so Meta sends them to the webhook. Needs pages_manage_metadata. */
export const subscribePage = async (pageId: string, token: string) => {
	const r = await graph(`${pageId}/subscribed_apps?subscribed_fields=messages,message_echoes`, token, { method: 'POST' });
	return r.ok && r.out?.success !== false ? { ok: true as const } : { ok: false as const, error: r.error || 'Meta didn’t subscribe the Page.' };
};

// Messenger allows 2000 characters a message, Instagram 1000: split on paragraphs / sentences
const pieces = (text: string, max: number) => {
	const out: string[] = [];
	let rest = text.trim();
	while (rest.length > max) {
		let cut = Math.max(rest.lastIndexOf('\n', max), rest.lastIndexOf('. ', max) + 1);
		if (cut < max / 2) cut = max;
		out.push(rest.slice(0, cut).trim());
		rest = rest.slice(cut).trim();
	}
	if (rest) out.push(rest);
	return out;
};

const send = async (channel: string, to: string, text: string, token: string) => {
	for (const part of pieces(text, channel === 'instagram' ? 1000 : 2000)) {
		const r = await graph('me/messages', token, { method: 'POST', body: { recipient: { id: to }, messaging_type: 'RESPONSE', message: { text: part } } });
		if (!r.ok) throw new Error(`Sending on ${channel === 'instagram' ? 'Instagram' : 'Messenger'}: ${r.error}`);
	}
};

const typing = (channel: string, to: string, token: string) =>
	channel === 'messenger' ? graph('me/messages', token, { method: 'POST', body: { recipient: { id: to }, sender_action: 'typing_on' } }).catch(() => null) : null;

// Their name, best effort (needs the profile permission; fine without it)
const nameOf = async (channel: string, id: string, token: string) => {
	const r = await graph(`${id}?fields=${channel === 'instagram' ? 'name,username' : 'first_name,last_name'}`, token).catch(() => null);
	const p = r?.ok ? r.out : null;
	return String(p?.name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.username || '').slice(0, 120);
};

/* ------------------------------------------------------------ events */

// Meta sometimes sends the same message twice
const seen = new Set<string>();
const firstTime = (mid?: string) => {
	if (!mid) return true;
	if (seen.has(mid)) return false;
	seen.add(mid);
	if (seen.size > 5000) seen.delete(seen.values().next().value as string);
	return true;
};

const note = (fields: any) => ChatbotSettings.updateOne({}, { $set: fields }).catch(() => null);

// When each person last wrote ("messenger:<id>" → Meta's ms timestamp), to tell the Page's instant replies from the team
const lastInbound = new Map<string, number>();

/** One messaging event. Call inside the project's scope. */
const handleEvent = async (project: any, s: any, channel: 'messenger' | 'instagram', event: any) => {
	const m = event?.message;
	if (!m || m.is_deleted || !firstTime(m.mid)) return;

	if (m.is_echo) {
		// The bot's own replies echo back with the app's id; anything else is the team writing in Meta Business Suite
		if (s.metaAppId && String(m.app_id || '') === String(s.metaAppId)) return;
		if (!s.metaAppId && !m.app_id) return; // without the app id we can't tell; don't guess
		// Seconds after the person wrote: the Page's own automation, not the team (staffMessage checks the saved
		// messages too; this catches the echo that beats the person's message to the database)
		const wrote = lastInbound.get(`${channel}:${event.recipient?.id}`);
		if (wrote && Number(event.timestamp || Date.now()) - wrote < 15_000) return;
		if (m.text && event.recipient?.id) await staffMessage({ channel, externalId: String(event.recipient.id), text: m.text });
		return;
	}

	const from = String(event.sender?.id || '');
	if (!from || from === s.metaPageId) return;
	lastInbound.set(`${channel}:${from}`, Number(event.timestamp || Date.now()));
	if (lastInbound.size > 5000) lastInbound.delete(lastInbound.keys().next().value as string);
	const text = m.text || (m.attachments?.length ? '[sent an attachment]' : '');
	if (!text) return;
	const name = await nameOf(channel, from, s.pageToken);
	// Typing dots only once reply() knows the bot will answer — not in a chat the team has taken over
	const out = await reply({
		project,
		channel,
		externalId: from,
		text,
		name,
		page: channel === 'instagram' ? 'Instagram' : 'Facebook Page',
		onAnswering: () => typing(channel, from, s.pageToken),
	});
	if (out.reply) await send(channel, from, out.reply, s.pageToken);
};

/** A webhook call Meta signed: answer its messages. Call inside the project's scope, after answering Meta. */
export const handleMetaCall = async (project: any, s: any, body: any) => {
	const channel = body?.object === 'instagram' ? 'instagram' : body?.object === 'page' ? 'messenger' : null;
	if (!channel) return;
	await note({ metaLastEventAt: new Date() });
	if (channel === 'messenger' ? s.metaMessenger === false : s.metaInstagram === false) return;
	if (!s.pageToken) return note({ metaLastError: 'A message came in, but there’s no Page access token to answer with.', metaLastErrorAt: new Date() });
	const events = (body.entry || []).flatMap((e: any) => e?.messaging || []);
	for (const event of events) {
		try {
			await handleEvent(project, s, channel, event);
		} catch (e: any) {
			console.error('meta webhook', channel, e?.message);
			await note({ metaLastError: String(e?.message || 'Something went wrong answering a message.').slice(0, 300), metaLastErrorAt: new Date() });
		}
	}
};
