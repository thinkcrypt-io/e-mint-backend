import crypto from 'crypto';

/**
 * Meta's Graph API, shared by both ways a project's social bot reaches Meta (docs/social-connect MB-01):
 * the project's own Meta app (meta.ts, /public/meta/<project id>) and Mint's own app (socialConnect.ts, /public/meta).
 */

export const GRAPH_VERSION = 'v21.0';
export const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

export type GraphResult = { ok: boolean; status: number; out: any; error: string; code?: number };

/** One Graph call. `token` goes as access_token; `query` is added to the URL. Never throws for an answer Meta gave. */
export const graph = async (path: string, token: string, init?: { method?: string; body?: any; query?: Record<string, string> }): Promise<GraphResult> => {
	const qs = new URLSearchParams({ ...(init?.query || {}), ...(token && { access_token: token }) }).toString();
	const url = `${GRAPH}/${path}${qs ? (path.includes('?') ? '&' : '?') + qs : ''}`;
	const res = await fetch(url, {
		method: init?.method || 'GET',
		...(init?.body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) }),
		signal: AbortSignal.timeout(15_000),
	});
	const out: any = await res.json().catch(() => null);
	return {
		ok: res.ok,
		status: res.status,
		out,
		error: String(out?.error?.message || (res.ok ? '' : `Meta answered ${res.status}`)).slice(0, 300),
		...(out?.error?.code !== undefined && { code: Number(out.error.code) }),
	};
};

/** Meta's x-hub-signature-256 over the exact bytes it sent. */
export const signedByMeta = (raw: Buffer | undefined, header: string, secret: string) => {
	if (!raw || !secret || !header.startsWith('sha256=')) return false;
	const got = Buffer.from(header.slice(7), 'hex');
	const want = crypto.createHmac('sha256', secret).update(raw).digest();
	return got.length === want.length && crypto.timingSafeEqual(got, want);
};

/** The webhook fields a Page is subscribed to, for the bot. */
export const PAGE_FIELDS = 'messages,message_echoes';

/** Subscribe the app (the one that made the token) to the Page's messages, so Meta sends them to its webhook. */
export const subscribePage = async (pageId: string, token: string) => {
	const r = await graph(`${pageId}/subscribed_apps`, token, { method: 'POST', query: { subscribed_fields: PAGE_FIELDS } });
	return r.ok && r.out?.success !== false ? { ok: true as const } : { ok: false as const, error: r.error || 'Meta didn’t subscribe the Page.' };
};

/** The other way: stop Meta sending the Page's messages to the app that made the token. */
export const unsubscribePage = async (pageId: string, token: string) => {
	const r = await graph(`${pageId}/subscribed_apps`, token, { method: 'DELETE' });
	return r.ok && r.out?.success !== false ? { ok: true as const } : { ok: false as const, error: r.error || 'Meta didn’t unsubscribe the Page.' };
};

// Messenger allows 2000 characters a message, Instagram 1000: split on paragraphs / sentences
export const pieces = (text: string, max: number) => {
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

/** Error thrown when sending fails; `code` is Meta's (190 = the token no longer works). */
export class GraphError extends Error {
	code?: number;
	constructor(message: string, code?: number) {
		super(message);
		this.code = code;
	}
}

export const sendText = async (channel: string, to: string, text: string, token: string) => {
	for (const part of pieces(text, channel === 'instagram' ? 1000 : 2000)) {
		const r = await graph('me/messages', token, { method: 'POST', body: { recipient: { id: to }, messaging_type: 'RESPONSE', message: { text: part } } });
		if (!r.ok) throw new GraphError(`Sending on ${channel === 'instagram' ? 'Instagram' : 'Messenger'}: ${r.error}`, r.code);
	}
};

export const typingOn = (channel: string, to: string, token: string) =>
	channel === 'messenger' ? graph('me/messages', token, { method: 'POST', body: { recipient: { id: to }, sender_action: 'typing_on' } }).catch(() => null) : null;

// Their name, best effort (needs the profile permission; fine without it)
export const nameOf = async (channel: string, id: string, token: string) => {
	const r = await graph(`${id}`, token, { query: { fields: channel === 'instagram' ? 'name,username' : 'first_name,last_name' } }).catch(() => null);
	const p = r?.ok ? r.out : null;
	return String(p?.name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.username || '').slice(0, 120);
};

/** Meta's error codes that mean the token is dead: the person must connect again. */
export const TOKEN_DEAD = new Set([190, 102]);
