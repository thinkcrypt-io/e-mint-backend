import crypto from 'crypto';
import ChatbotSettings from '../../models/tenancy/chatbotSettings.model.js';
import { isSealed, open } from '../../../lib/crypto/secret.js';
import { reply, staffMessage } from './reply.js';
import { GraphError, graph, pieces } from './graph.js';
import { apiBase } from './meta.js';

/**
 * The social bot on WhatsApp (docs/social-connect/WHATSAPP.md): the project's chatbot answering messages sent to the
 * business's WhatsApp number, through the WhatsApp Cloud API.
 *
 * Two ways in, one engine (handleWaChange below):
 * - Mint's own app → POST /public/meta, object whatsapp_business_account, routed by phone_number_id
 *   (whatsappConnect.ts, WhatsAppConnection);
 * - the project's own Meta app → POST /public/whatsapp/<project id>, signed with that app's secret (ChatbotSettings wa*).
 */

export const waWebhookUrl = (projectId: string) => `${apiBase()}/public/whatsapp/${projectId}`;
export const newWaVerifyToken = () => `mint_wa_${crypto.randomBytes(18).toString('base64url')}`;

const unseal = (v?: string) => {
	try {
		return v && isSealed(v) ? open(v) : '';
	} catch {
		return '';
	}
};

/** The project's own-app WhatsApp settings with the secret and token opened. Call inside the project's scope. */
export const waSettings = async () => {
	const s: any = await ChatbotSettings.findOne({}).select('+waAppSecret +waToken').lean();
	if (!s) return null;
	return { ...s, appSecret: unseal(s.waAppSecret), token: unseal(s.waToken) };
};

/* ------------------------------------------------------------ Graph */

/** A phone number's own details — also the check that a token may use it. */
export const phoneOf = async (phoneNumberId: string, token: string) => {
	const r = await graph(phoneNumberId, token, { query: { fields: 'id,display_phone_number,verified_name,quality_rating,code_verification_status' } });
	if (!r.ok || !r.out?.id) return { ok: false as const, error: r.error || 'Meta didn’t find that phone number.', code: r.code };
	return {
		ok: true as const,
		id: String(r.out.id),
		number: String(r.out.display_phone_number || ''),
		name: String(r.out.verified_name || ''),
		quality: String(r.out.quality_rating || ''),
		verified: String(r.out.code_verification_status || 'VERIFIED').toUpperCase() !== 'NOT_VERIFIED',
	};
};

/** A WhatsApp Business account's numbers. */
export const numbersOf = async (wabaId: string, token: string) => {
	const r = await graph(`${wabaId}/phone_numbers`, token, { query: { fields: 'id,display_phone_number,verified_name,quality_rating,code_verification_status', limit: '50' } });
	if (!r.ok) return { ok: false as const, error: r.error, numbers: [] as any[] };
	return {
		ok: true as const,
		numbers: ((r.out?.data || []) as any[]).map((p) => ({
			id: String(p.id),
			number: String(p.display_phone_number || ''),
			name: String(p.verified_name || ''),
			quality: String(p.quality_rating || ''),
			verified: String(p.code_verification_status || 'VERIFIED').toUpperCase() !== 'NOT_VERIFIED',
		})),
	};
};

/** Subscribe the app that made the token to the WABA's webhooks (messages): without it Meta sends nothing. */
export const subscribeWaba = async (wabaId: string, token: string) => {
	const r = await graph(`${wabaId}/subscribed_apps`, token, { method: 'POST' });
	return r.ok && r.out?.success !== false ? { ok: true as const } : { ok: false as const, error: r.error || 'Meta didn’t subscribe the WhatsApp account.' };
};

export const unsubscribeWaba = async (wabaId: string, token: string) => {
	const r = await graph(`${wabaId}/subscribed_apps`, token, { method: 'DELETE' });
	return r.ok && r.out?.success !== false;
};

/**
 * Register the number for the Cloud API with its two-step PIN (W5). A number that is already registered answers with
 * an error that says so; that's fine.
 */
export const registerNumber = async (phoneNumberId: string, token: string, pin: string) => {
	const r = await graph(`${phoneNumberId}/register`, token, { method: 'POST', body: { messaging_product: 'whatsapp', pin } });
	if (r.ok && r.out?.success !== false) return { ok: true as const };
	if (/already registered/i.test(r.error)) return { ok: true as const };
	return { ok: false as const, error: r.error || 'Meta didn’t register the number.', code: r.code };
};

/** WhatsApp allows 4096 characters a text message. */
export const sendWa = async (phoneNumberId: string, to: string, text: string, token: string) => {
	for (const part of pieces(text, 4096)) {
		const r = await graph(`${phoneNumberId}/messages`, token, {
			method: 'POST',
			body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: true, body: part } },
		});
		if (!r.ok) throw new GraphError(`Sending on WhatsApp: ${r.error}`, r.code);
	}
};

/** Blue ticks and the typing indicator in one call (W7). Best effort. */
export const readAndTyping = (phoneNumberId: string, messageId: string, token: string) =>
	graph(`${phoneNumberId}/messages`, token, {
		method: 'POST',
		body: { messaging_product: 'whatsapp', status: 'read', message_id: messageId, typing_indicator: { type: 'text' } },
	}).catch(() => null);

/* ------------------------------------------------------------ events */

const seen = new Set<string>();
const firstTime = (id?: string) => {
	if (!id) return true;
	if (seen.has(id)) return false;
	seen.add(id);
	if (seen.size > 5000) seen.delete(seen.values().next().value as string);
	return true;
};

const KIND: Record<string, string> = { image: 'an image', video: 'a video', audio: 'a voice message', document: 'a document', sticker: 'a sticker' };

/** What a WhatsApp message says, as text for the bot ('' = nothing to answer, e.g. a reaction). */
export const textOf = (m: any): string => {
	switch (m?.type) {
		case 'text':
			return String(m.text?.body || '');
		case 'button':
			return String(m.button?.text || m.button?.payload || '');
		case 'interactive': {
			const r = m.interactive?.button_reply || m.interactive?.list_reply || {};
			return [r.title, r.description].filter(Boolean).join(' — ');
		}
		case 'image':
		case 'video':
		case 'audio':
		case 'document':
		case 'sticker': {
			const caption = String(m[m.type]?.caption || '').trim();
			return caption ? `${caption}\n[sent ${KIND[m.type]}]` : `[sent ${KIND[m.type]}]`;
		}
		case 'location': {
			const l = m.location || {};
			return `[shared a location: ${[l.name, l.address].filter(Boolean).join(', ') || `${l.latitude}, ${l.longitude}`}]`;
		}
		case 'contacts':
			return '[shared a contact]';
		case 'order':
			return `[sent an order${m.order?.text ? `: ${m.order.text}` : ''}]`;
		default:
			return ''; // reaction, system, request_welcome, unsupported
	}
};

/** What answering one number needs. */
export type WaLink = { phoneNumberId: string; token: string };

/** The `changes` of one webhook body, each with its number. */
export const waChangesOf = (body: any) => {
	if (body?.object !== 'whatsapp_business_account') return [] as { phoneNumberId: string; field: string; value: any }[];
	return ((body.entry || []) as any[]).flatMap((e) =>
		((e?.changes || []) as any[])
			.filter((c) => c?.value)
			.map((c) => ({ phoneNumberId: String(c.value?.metadata?.phone_number_id || ''), field: String(c.field || ''), value: c.value }))
	);
};

/** Meta's failed delivery codes that need a word in the panel (W9). */
const failureText = (st: any) => {
	const e = (st?.errors || [])[0] || {};
	const why = String(e.error_data?.details || e.message || e.title || 'WhatsApp didn’t deliver a reply.');
	return `${why}${e.code ? ` (${e.code})` : ''}`.slice(0, 300);
};

/**
 * One `changes[].value` for a number. Call inside the project's scope. Throws a GraphError when sending fails (190 = a
 * dead token). Returns `failed` when Meta reported a reply it couldn't deliver.
 */
export const handleWaChange = async (project: any, link: WaLink, field: string, value: any) => {
	let failed = '';

	// The team writing from the WhatsApp Business app (coexistence): the bot pauses in that chat (W8)
	if (field === 'smb_message_echoes') {
		for (const e of value?.message_echoes || []) {
			if (!firstTime(e?.id)) continue;
			const text = textOf(e);
			if (text && e?.to) await staffMessage({ channel: 'whatsapp', externalId: String(e.to), text });
		}
		return { failed };
	}

	for (const st of value?.statuses || []) if (st?.status === 'failed') failed = failureText(st);

	const names = new Map<string, string>(((value?.contacts || []) as any[]).map((c) => [String(c.wa_id || ''), String(c.profile?.name || '')]));
	for (const m of value?.messages || []) {
		if (!m?.from || !firstTime(m.id)) continue;
		const text = textOf(m).trim();
		if (!text) continue;
		const from = String(m.from);
		const out = await reply({
			project,
			channel: 'whatsapp',
			externalId: from,
			text,
			name: (names.get(from) || '').slice(0, 120),
			phone: `+${from}`,
			page: 'WhatsApp',
			account: link.phoneNumberId,
			onAnswering: () => (m.id ? readAndTyping(link.phoneNumberId, String(m.id), link.token) : null),
		});
		if (out.reply) await sendWa(link.phoneNumberId, from, out.reply, link.token);
	}
	return { failed };
};

const note = (fields: any) => ChatbotSettings.updateOne({}, { $set: fields }).catch(() => null);

/** A webhook call the project's own app signed: answer its messages. Call inside the project's scope, after answering Meta. */
export const handleOwnWaCall = async (project: any, s: any, body: any) => {
	const changes = waChangesOf(body);
	if (!changes.length) return;
	await note({ waLastEventAt: new Date() });
	if (s.waOn === false) return;
	if (!s.token || !s.waPhoneNumberId) return note({ waLastError: 'A message came in, but there’s no access token or phone number to answer with.', waLastErrorAt: new Date() });
	const link: WaLink = { phoneNumberId: String(s.waPhoneNumberId), token: s.token };
	for (const c of changes) {
		// Another number of the same WhatsApp account: not the one this project answers for
		if (c.phoneNumberId && c.phoneNumberId !== link.phoneNumberId) continue;
		try {
			const r = await handleWaChange(project, link, c.field, c.value);
			if (r.failed) await note({ waLastError: r.failed, waLastErrorAt: new Date() });
		} catch (e: any) {
			console.error('whatsapp webhook:', e?.message);
			await note({ waLastError: String(e?.message || 'Something went wrong answering a message.').slice(0, 300), waLastErrorAt: new Date() });
		}
	}
};
