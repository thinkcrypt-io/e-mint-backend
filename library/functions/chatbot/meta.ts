import crypto from 'crypto';
import ChatbotSettings from '../../models/tenancy/chatbotSettings.model.js';
import { isSealed, open } from '../../../lib/crypto/secret.js';
import { reply, staffMessage } from './reply.js';
import { GRAPH, graph, nameOf, sendText, signedByMeta, subscribePage, typingOn } from './graph.js';

/**
 * The social bot (docs/chatbot, Social bot tab): a project's chatbot answering on its Facebook Page (Messenger) and
 * the Page's linked Instagram account.
 *
 * Two ways in, one engine (handleEvent below):
 * - the project's own Meta app → POST /public/meta/<project id>, signed with that app's secret (this file);
 * - Mint's own app, "Mint Social" → POST /public/meta, routed by Page (socialConnect.ts, docs/social-connect).
 * The answer to Meta goes out at once; each message is then answered in the project's scope with the same reply()
 * as the website chat, and sent back through the Graph API with the Page token. Instagram goes through the Page too
 * (Messenger API for Instagram), so one token serves both.
 */

export { GRAPH, signedByMeta, subscribePage };

/** Where Meta calls. Mint's API server; META_WEBHOOK_BASE only for a test server. */
export const apiBase = () => String(process.env.META_WEBHOOK_BASE || 'https://api.mintapp.cloud').replace(/\/$/, '');
export const metaWebhookUrl = (projectId: string) => `${apiBase()}/public/meta/${projectId}`;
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

/* ------------------------------------------------------------ Graph checks for the own-app mode */

/**
 * The Page a token belongs to. With the app's id and secret, Meta's debug_token says it (and that it's this app's
 * Page token) without any Page permission — `me?fields=id,name` needs pages_read_engagement, which Messenger-only
 * tokens often lack. The Page's name is best effort.
 */
export const pageOfToken = async (token: string, app?: { id: string; secret: string }) => {
	if (app?.id && app.secret) {
		const r = await graph('debug_token', `${app.id}|${app.secret}`, { query: { input_token: token } });
		const d = r.out?.data;
		if (!r.ok || !d) return { ok: false as const, error: r.error || 'Meta refused the token.' };
		if (!d.is_valid) return { ok: false as const, error: String(d.error?.message || 'The token is no longer valid — generate a new one.') };
		if (String(d.type || '').toUpperCase() !== 'PAGE' || !d.profile_id)
			return { ok: false as const, error: 'That’s not a Page access token — press Generate next to the Page in Messenger API Settings.' };
		if (String(d.app_id || '') !== String(app.id)) return { ok: false as const, error: 'That token was made by a different Meta app.' };
		const id = String(d.profile_id);
		const n = await graph(id, token, { query: { fields: 'name' } }).catch(() => null);
		return { ok: true as const, id, name: String((n?.ok && n.out?.name) || '') };
	}
	const r = await graph('me', token, { query: { fields: 'id,name' } });
	if (!r.ok) return { ok: false as const, error: r.error || 'Meta refused the token.' };
	return { ok: true as const, id: String(r.out?.id || ''), name: String(r.out?.name || '') };
};

/** Whether an App ID and secret belong together: Meta answers an app token (id|secret) only for its own app. */
export const appSecretFits = async (appId: string, secret: string) => {
	const r = await graph(appId, `${appId}|${secret}`, { query: { fields: 'id,name' } });
	return r.ok && String(r.out?.id || '') === appId ? { ok: true as const, name: String(r.out?.name || '') } : { ok: false as const, error: r.error || 'Meta didn’t accept that App ID and secret.' };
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

// When each person last wrote ("messenger:<id>" → Meta's ms timestamp), to tell the Page's instant replies from the team
const lastInbound = new Map<string, number>();

/** What answering one Page needs: which app sends (to tell its own echoes), the Page's own ids, and its token. */
export type PageLink = { appId: string; selfIds: string[]; pageToken: string; /** the Page's id, noted on its chats (socialChats.ts) */ pageId?: string };

/**
 * One messaging event. Call inside the project's scope. Throws a GraphError when sending fails (its `code` says
 * why — 190 is a dead token).
 */
export const handleEvent = async (project: any, link: PageLink, channel: 'messenger' | 'instagram', event: any) => {
	const m = event?.message;
	if (!m || m.is_deleted || !firstTime(m.mid)) return;

	if (m.is_echo) {
		// The bot's own replies echo back with the app's id; anything else is the team writing in Meta Business Suite
		if (link.appId && String(m.app_id || '') === String(link.appId)) return;
		if (!link.appId && !m.app_id) return; // without the app id we can't tell; don't guess
		// Seconds after the person wrote: the Page's own automation, not the team (staffMessage checks the saved
		// messages too; this catches the echo that beats the person's message to the database)
		const wrote = lastInbound.get(`${channel}:${event.recipient?.id}`);
		if (wrote && Number(event.timestamp || Date.now()) - wrote < 15_000) return;
		if (m.text && event.recipient?.id) await staffMessage({ channel, externalId: String(event.recipient.id), text: m.text });
		return;
	}

	const from = String(event.sender?.id || '');
	if (!from || link.selfIds.includes(from)) return;
	lastInbound.set(`${channel}:${from}`, Number(event.timestamp || Date.now()));
	if (lastInbound.size > 5000) lastInbound.delete(lastInbound.keys().next().value as string);
	const text = m.text || (m.attachments?.length ? '[sent an attachment]' : '');
	if (!text) return;
	const name = await nameOf(channel, from, link.pageToken);
	// Typing dots only once reply() knows the bot will answer — not in a chat the team has taken over
	const out = await reply({
		project,
		channel,
		externalId: from,
		text,
		name,
		page: channel === 'instagram' ? 'Instagram' : 'Facebook Page',
		account: link.pageId,
		onAnswering: () => typingOn(channel, from, link.pageToken),
	});
	if (out.reply) await sendText(channel, from, out.reply, link.pageToken);
};

/** The messaging events of one webhook call, with the channel they came on. */
export const eventsOf = (body: any) => {
	const channel = body?.object === 'instagram' ? 'instagram' : body?.object === 'page' ? 'messenger' : null;
	return { channel, entries: channel ? ((body.entry || []) as any[]) : [] } as { channel: 'messenger' | 'instagram' | null; entries: any[] };
};

const note = (fields: any) => ChatbotSettings.updateOne({}, { $set: fields }).catch(() => null);

/** A webhook call the project's own app signed: answer its messages. Call inside the project's scope, after answering Meta. */
export const handleMetaCall = async (project: any, s: any, body: any) => {
	const { channel, entries } = eventsOf(body);
	if (!channel) return;
	await note({ metaLastEventAt: new Date() });
	if (channel === 'messenger' ? s.metaMessenger === false : s.metaInstagram === false) return;
	if (!s.pageToken) return note({ metaLastError: 'A message came in, but there’s no Page access token to answer with.', metaLastErrorAt: new Date() });
	const link: PageLink = { appId: String(s.metaAppId || ''), selfIds: [String(s.metaPageId || '')].filter(Boolean), pageToken: s.pageToken, pageId: String(s.metaPageId || '') };
	for (const event of entries.flatMap((e: any) => e?.messaging || [])) {
		try {
			await handleEvent(project, link, channel, event);
		} catch (e: any) {
			console.error('meta webhook', channel, e?.message);
			await note({ metaLastError: String(e?.message || 'Something went wrong answering a message.').slice(0, 300), metaLastErrorAt: new Date() });
		}
	}
};
