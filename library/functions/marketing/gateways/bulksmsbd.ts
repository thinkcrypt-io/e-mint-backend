import type { Balance, Conn, SendResult, SmsGateway, SmsMessage } from './types.js';
import { hasBangla } from '../sms.js';

/**
 * BulkSMSBD (docs/marketing EMAIL_SMS.md §7), from its API page: `smsapimany` — a text of its own per number, since
 * every SMS has its own stop link — and `getBalanceApi`. Its 202 means submitted, not delivered; it documents no
 * delivery report and no limit of numbers per request (100 until we know).
 *
 * Smoke tests point it at a local stub with SMS_STUB_URL — ignored in production, and nothing is ever sent for real
 * outside it.
 */

const base = () => {
	const stub = process.env.NODE_ENV !== 'production' && process.env.SMS_STUB_URL;
	return stub ? stub.replace(/\/$/, '') : 'https://bulksmsbd.net/api';
};
const TIMEOUT = 30_000;

/** Each error code in words the owner can act on. `fix`: the campaign waits until they do. */
const ERRORS: Record<string, { text: string; fix?: boolean; number?: boolean; unsure?: boolean }> = {
	1001: { text: 'This isn’t a number BulkSMSBD can text', number: true },
	1002: { text: 'The sender ID isn’t right, or BulkSMSBD has switched it off. Check it in your BulkSMSBD panel', fix: true },
	1003: { text: 'BulkSMSBD says something is missing from the request. Ask its support', fix: true },
	// Its own fault, after taking the request: it may have sent some.
	1005: { text: 'BulkSMSBD had an error of its own', unsure: true },
	1006: { text: 'Your BulkSMSBD balance has expired. Recharge it, then carry on', fix: true },
	1007: { text: 'Your BulkSMSBD balance is too low. Recharge it, then carry on', fix: true },
	1011: { text: 'BulkSMSBD doesn’t know this API key. Copy it again from your BulkSMSBD panel', fix: true },
	1012: { text: 'A brand-name sender can only send Bangla. Write the message in Bangla, or use a number sender', fix: true },
	1031: { text: 'Your BulkSMSBD account isn’t verified yet. Ask its support to verify it', fix: true },
	1032: { text: 'BulkSMSBD is blocking our server. In your BulkSMSBD panel, switch off the IP check (IP whitelist)', fix: true },
};
for (const c of [1013, 1014, 1015]) ERRORS[c] = { text: 'This sender ID isn’t set up for your BulkSMSBD account. Ask its support', fix: true };
for (const c of [1016, 1017, 1019, 1021]) ERRORS[c] = { text: 'BulkSMSBD has no price set for this sender on your account. Ask its support', fix: true };
for (const c of [1018, 1020]) ERRORS[c] = { text: 'Your BulkSMSBD account is disabled. Ask its support', fix: true };

/** Errors before the request left: the address couldn't be found or refused the connection. */
const NEVER_LEFT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'CERT_HAS_EXPIRED']);

const post = async (path: string, body: any) => {
	const r = await fetch(`${base()}/${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(TIMEOUT),
	});
	const text = await r.text();
	let json: any = null;
	try {
		json = JSON.parse(text);
	} catch {
		/* a page instead of an answer */
	}
	return { status: r.status, json };
};

const codeOf = (json: any) => String(json?.response_code ?? json?.code ?? '');

export const bulksmsbd: SmsGateway = {
	id: 'bulksmsbd',
	name: 'BulkSMSBD',
	countries: ['BD'],
	ready: true,
	summary: 'A Bangladeshi gateway. You pay it directly, and recharge with bKash, Nagad or a card.',
	price: { from: 0.28, to: 0.55, currency: 'BDT', note: 'Number sender about ৳0.28 to 0.35, brand name ৳0.48 to 0.55' },
	needs: 'An account with some balance, and a sender ID. A number sender is ready at once; a brand name takes 3 to 5 working days.',
	links: { signUp: 'https://bulksmsbd.net/register', help: 'https://bulksmsbd.com/bulksms-api-bangladesh.php' },
	fields: [
		{ key: 'apiKey', label: 'API key', secret: true, helper: 'In your BulkSMSBD panel, open Developer / API and copy the API key.' },
		{ key: 'senderId', label: 'Sender ID', secret: false, placeholder: '8809617XXXXXX', helper: 'The number or brand name people see. In your BulkSMSBD panel, open Sender ID and copy it exactly.' },
	],
	batch: 100,
	checkKeys: k => (/^[A-Za-z0-9 ._-]{3,20}$/.test(k.senderId || '') ? '' : 'The sender ID is a number like 8809617XXXXXX, or a brand name of up to 11 letters'),
	textProblem: (k, text) => (/[a-z]/i.test(k.senderId || '') && !hasBangla(text) ? 'Your sender ID is a brand name, and BulkSMSBD only sends Bangla from those. Write the message in Bangla, or use a number sender.' : ''),

	balance: async ({ keys }: Conn): Promise<Balance> => {
		try {
			const { json } = await post('getBalanceApi', { api_key: keys.apiKey });
			// Its page doesn't say how the answer looks: a balance under one of these names, or an error code.
			const raw = json?.balance ?? json?.data?.balance ?? json?.current_balance;
			const amount = Number(String(raw ?? '').replace(/[^\d.-]/g, ''));
			if (raw !== undefined && raw !== null && Number.isFinite(amount)) return { ok: true, amount };
			const e = ERRORS[codeOf(json)];
			return { ok: false, message: e ? `${e.text}.` : 'BulkSMSBD didn’t say what your balance is. Check the API key.' };
		} catch {
			return { ok: false, message: 'BulkSMSBD didn’t answer. Try again in a minute.' };
		}
	},

	send: async ({ keys }: Conn, messages: SmsMessage[]): Promise<SendResult> => {
		let a: { status: number; json: any };
		try {
			a = await post('smsapimany', { api_key: keys.apiKey, senderid: keys.senderId, messages: messages.map(m => ({ to: m.to.replace(/^\+/, ''), message: m.text })) });
		} catch (e: any) {
			const code = e?.cause?.code || e?.code || '';
			if (NEVER_LEFT.has(code)) return { state: 'unreached', message: 'BulkSMSBD can’t be reached right now.' };
			return { state: 'unsure', message: 'BulkSMSBD didn’t answer, so we can’t tell if this one went out.' };
		}
		const code = codeOf(a.json);
		if (code === '202') return { state: 'sent', id: String(a.json?.message_id ?? '') };
		const e = ERRORS[code];
		if (e?.unsure) return { state: 'unsure', message: `${e.text}, so we can’t tell if this one went out.` };
		if (e) return { state: 'refused', message: `${e.text}.`, code, fix: e.fix, number: e.number };
		// No code we know. Busy or broken servers may still have taken it; a plain refusal didn't.
		if (a.status === 429) return { state: 'unreached', message: 'BulkSMSBD is busy.' };
		if (a.status >= 400 && a.status < 500) return { state: 'refused', message: `BulkSMSBD refused the message (${a.status}).`, code: String(a.status), fix: true };
		return { state: 'unsure', message: 'BulkSMSBD gave an answer we don’t know, so we can’t tell if this one went out.' };
	},
};
