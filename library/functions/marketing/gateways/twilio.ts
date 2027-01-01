import crypto from 'crypto';
import type { Balance, Conn, Outcome, Replies, Reply, SendResult, SmsGateway, SmsMessage } from './types.js';
import { neverLeft, stubOf } from './http.js';

/**
 * Twilio (docs/marketing EMAIL_SMS.md §8, §21), from its documentation: one request per person, which answers "queued";
 * what became of it comes later, to the address sent along (StatusCallback), signed with the account's auth token. That
 * token is why set-up asks for it and not for an API key: an API key can send, but can't check a signature.
 *
 * Smoke tests point all three of its hosts at a local stub with TWILIO_STUB_URL — ignored in production.
 */

const host = (name: 'api' | 'messaging' | 'pricing') => {
	const stub = stubOf('TWILIO_STUB_URL');
	return stub ? `${stub}/${name}` : `https://${name}.twilio.com`;
};
const account = (keys: Record<string, string>) => `${host('api')}/2010-04-01/Accounts/${keys.accountSid}`;
const TIMEOUT = 30_000;

const call = async (keys: Record<string, string>, url: string, form?: Record<string, string>) => {
	const r = await fetch(url, {
		method: form ? 'POST' : 'GET',
		headers: { authorization: `Basic ${Buffer.from(`${keys.accountSid}:${keys.authToken}`).toString('base64')}`, accept: 'application/json', ...(form && { 'content-type': 'application/x-www-form-urlencoded' }) },
		...(form && { body: new URLSearchParams(form).toString() }),
		signal: AbortSignal.timeout(TIMEOUT),
	});
	const json: any = await r.json().catch(() => null);
	return { status: r.status, ok: r.ok, json };
};

/* ------------------------------------------------------ what went wrong */

type Trouble = { text: string; fix?: boolean; number?: boolean; busy?: boolean; stopped?: boolean };

/**
 * Its error codes, in words the owner can act on. The same codes come back at once or, for many, only with the delivery
 * report: a US number that isn't registered is taken first and refused by the phone networks after. `fix`: it's the
 * account or the sender, so everyone else's would fail too.
 */
const ERRORS: Record<string, Trouble> = {
	20003: { text: 'Twilio doesn’t accept this Account SID and auth token, or the account is suspended. Copy them again from the Twilio Console', fix: true },
	20404: { text: 'Twilio doesn’t know this account or Messaging Service. Check the Account SID and the sender', fix: true },
	20429: { text: 'Twilio is busy', busy: true },
	21211: { text: 'This isn’t a number Twilio can text', number: true },
	21212: { text: 'Twilio can’t send from this sender. Check it in the Twilio Console', fix: true },
	21408: { text: 'Your Twilio account isn’t allowed to send to this country. In the Twilio Console, open Messaging, Settings, Geo permissions and switch the country on', fix: true },
	21606: { text: 'This sender isn’t a number of your Twilio account that can send SMS', fix: true },
	21608: { text: 'Your Twilio account is a trial, so it only sends to numbers you verified there. Upgrade it in the Twilio Console', fix: true },
	21610: { text: 'They answered STOP', number: true, stopped: true },
	21612: { text: 'Twilio can’t reach this number from your sender', number: true },
	21614: { text: 'This isn’t a mobile number', number: true },
	21617: { text: 'The message is longer than Twilio sends (1,600 characters)', number: true },
	21659: { text: 'The sender isn’t a number of your Twilio account', fix: true },
	21660: { text: 'The sender belongs to another Twilio account', fix: true },
	21703: { text: 'Your Messaging Service has no number that can reach this country. Add one in the Twilio Console', fix: true },
	30001: { text: 'Twilio had too many messages waiting' },
	30002: { text: 'Your Twilio account is suspended. Open the Twilio Console to see why', fix: true },
	30003: { text: 'Their phone was off or out of reach' },
	30004: { text: 'The phone or its network blocked it' },
	30005: { text: 'This number doesn’t exist any more' },
	30006: { text: 'It’s a landline, or a network that can’t be reached' },
	30007: { text: 'The phone networks filtered it as spam' },
	30008: { text: 'It didn’t arrive, and the phone network didn’t say why' },
	30032: { text: 'Your toll-free number isn’t verified yet. Verify it in the Twilio Console', fix: true },
	30034: { text: 'Your US number isn’t registered with the phone networks yet (A2P 10DLC). Register it in the Twilio Console, under Messaging, Regulatory Compliance', fix: true },
	30036: { text: 'It waited at Twilio until the sending hours were over, so it wasn’t sent' },
	30044: { text: 'A Twilio trial account only sends short messages. Upgrade it in the Twilio Console', fix: true },
	30410: { text: 'Twilio’s own provider didn’t answer' },
	63038: { text: 'Your Twilio account reached its limit of messages a day. It goes on tomorrow, or upgrade the account in the Twilio Console', fix: true },
};

const refusal = (json: any, status: number): SendResult => {
	const code = String(json?.code ?? '');
	const e = ERRORS[code];
	if (e?.busy || status === 429) return { state: 'unreached', message: 'Twilio is busy.' };
	if (e) return { state: 'refused', message: `${e.text}.`, code, fix: e.fix, number: e.number, stopped: e.stopped };
	if (status === 401 || status === 403) return { state: 'refused', message: `${ERRORS[20003].text}.`, code: code || String(status), fix: true };
	if (status >= 400 && status < 500) return { state: 'refused', message: `Twilio refused the message${code ? ` (error ${code})` : ''}.`, code, fix: true };
	return { state: 'unsure', message: 'Twilio had an error of its own, so we can’t tell if this one went out.' };
};

/** queued, sending and sent say nothing yet; these do. */
const outcomeFrom = (status: any, code: any): Outcome | null => {
	const s = String(status || '');
	if (s === 'delivered' || s === 'read') return { state: 'delivered' };
	if (s !== 'undelivered' && s !== 'failed' && s !== 'canceled') return null;
	const e = ERRORS[String(code ?? '')];
	return { state: 'undelivered', message: e ? `${e.text}.` : `It didn’t arrive${code ? ` (Twilio error ${String(code).replace(/\D/g, '').slice(0, 6)})` : ''}.`, code: String(code ?? ''), fix: e?.fix, stopped: e?.stopped };
};

/* ------------------------------------------------------------ the sender */

const SERVICE = /^MG[0-9a-f]{32}$/i;
/** +14155550100, or a short code of 5 or 6 digits. */
const NUMBER = /^(\+\d{8,15}|\d{5,6})$/;
const NAME = /^(?=.*[A-Za-z])[A-Za-z0-9 ._&-]{2,11}$/;
const kindOf = (sender = '') => (SERVICE.test(sender) ? ('service' as const) : NUMBER.test(sender) ? ('number' as const) : ('name' as const));

/* --------------------------------------------- what Twilio calls back */

/** Base64 HMAC-SHA1, by the auth token, of the address and then every field's name and value in the order of their names. */
export const signatureOf = (token: string, url: string, body: Record<string, any>) =>
	crypto
		.createHmac('sha1', token)
		.update(Object.keys(body).sort().reduce((all, k) => all + k + (Array.isArray(body[k]) ? [...new Set(body[k])].sort().join(k) : body[k]), url), 'utf8')
		.digest('base64');

const STOP = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'END', 'QUIT', 'REVOKE', 'OPTOUT', 'CANCEL']);
const START = new Set(['START', 'UNSTOP']);

/** Where the sender passes answers on: the number itself, or the Messaging Service it's named by. */
const answersOf = async (keys: Record<string, string>): Promise<{ url: string; field: string; now: string; byNumber?: boolean } | null> => {
	if (kindOf(keys.sender) === 'service') {
		const url = `${host('messaging')}/v1/Services/${keys.sender}`;
		const { ok, json } = await call(keys, url);
		return ok ? { url, field: 'InboundRequestUrl', now: json?.inbound_request_url || '', byNumber: !!json?.use_inbound_webhook_on_number } : null;
	}
	const { ok, json } = await call(keys, `${account(keys)}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(keys.sender)}`);
	const n = ok && json?.incoming_phone_numbers?.find((x: any) => x.phone_number === keys.sender);
	// An application set on the number wins over its address.
	return n ? { url: `${account(keys)}/IncomingPhoneNumbers/${n.sid}.json`, field: 'SmsUrl', now: n.sms_application_sid || n.sms_url || '' } : null;
};
/** A number nobody has set up yet answers with Twilio's own demo. */
const UNUSED = /^(https?:\/\/demo\.twilio\.com\/.*)?$/;

export const twilio: SmsGateway = {
	id: 'twilio',
	name: 'Twilio',
	countries: ['*'],
	ready: true,
	summary: 'Sends to almost every country, and says whether each SMS arrived.',
	needs: 'An account with some balance, and a number, a name or a Messaging Service to send from.',
	price: { from: 0.0083, to: 0.0832, currency: 'USD', note: 'US $0.0083 plus the networks’ fee, UK $0.056, India $0.0832' },
	links: { signUp: 'https://www.twilio.com/try-twilio', help: 'https://www.twilio.com/docs/messaging' },
	guide: 'marketing-twilio',
	fields: [
		{ key: 'accountSid', label: 'Account SID', secret: false, placeholder: 'AC…', helper: 'On the first page of the Twilio Console, under Account Info.' },
		{ key: 'authToken', label: 'Auth token', secret: true, helper: 'Right below it. An API key won’t do: Mint needs the token to check that delivery reports are really from Twilio.' },
		{ key: 'sender', label: 'Sender', secret: false, placeholder: '+14155550100', helper: 'A number you have at Twilio, a name of up to 11 letters (not for the US and Canada), or a Messaging Service (MG…), which picks the right number for each country.' },
	],
	batch: 20,
	// One number sends about one SMS a second in the US. Going faster would only queue them at Twilio, where Stop can't reach them.
	pace: k => (kindOf(k.sender) === 'number' ? { batch: 3, seconds: 2 } : { batch: 20, seconds: 2 }),
	tidy: (key, v) => (key === 'sender' && /^\+?[\d\s().-]+$/.test(v) ? v.replace(/[^\d+]/g, '') : v),
	senderOf: k => ({ kind: kindOf(k.sender), show: k.sender || '' }),
	checkKeys: k =>
		!/^AC[0-9a-f]{32}$/i.test(k.accountSid || '')
			? 'The Account SID starts with AC and has 34 characters. An API key (SK…) isn’t the same thing'
			: !/^[0-9a-f]{32}$/i.test(k.authToken || '')
				? 'The auth token is 32 letters and numbers. Copy it again from the Twilio Console'
				: SERVICE.test(k.sender || '') || NUMBER.test(k.sender || '') || NAME.test(k.sender || '')
					? ''
					: /^\d{7,}$/.test(k.sender || '')
						? 'Write the sender’s number with + and its country code, like +14155550100'
						: 'The sender is a number like +14155550100, a name of up to 11 letters, or a Messaging Service that starts with MG',
	senderProblem: (k, country) => (kindOf(k.sender) === 'name' && (country === 'US' || country === 'CA') ? 'The US and Canada don’t take a name as the sender. Use a Twilio number, or a Messaging Service with one.' : ''),

	balance: async ({ keys }: Conn): Promise<Balance> => {
		try {
			const { ok, status, json } = await call(keys, `${account(keys)}/Balance.json`);
			const amount = Number(json?.balance);
			if (ok && json?.balance !== undefined && Number.isFinite(amount)) return { ok: true, amount, currency: String(json.currency || 'USD').toUpperCase() };
			const r = refusal(json, status);
			return { ok: false, message: r.state === 'refused' ? r.message : 'Twilio didn’t say what your balance is. Try again in a minute.' };
		} catch {
			return { ok: false, message: 'Twilio didn’t answer. Try again in a minute.' };
		}
	},

	priceIn: async ({ keys }, country) => {
		const { ok, json } = await call(keys, `${host('pricing')}/v1/Messaging/Countries/${country}`);
		if (!ok) return null;
		// Networks differ a little: the dearest, so a campaign never costs more than it said.
		const all = (json?.outbound_sms_prices || []).flatMap((c: any) => (c.prices || []).filter((p: any) => p.number_type !== 'shortcode').map((p: any) => Number(p.current_price)));
		const amount = Math.max(0, ...all.filter((n: number) => Number.isFinite(n)));
		return amount ? { amount, currency: String(json.price_unit || 'USD').toUpperCase() } : null;
	},

	sendOne: async ({ keys }: Conn, m: SmsMessage): Promise<SendResult> => {
		let a: Awaited<ReturnType<typeof call>>;
		try {
			a = await call(keys, `${account(keys)}/Messages.json`, {
				To: m.to,
				[kindOf(keys.sender) === 'service' ? 'MessagingServiceSid' : 'From']: keys.sender,
				Body: m.text,
				...(m.report && { StatusCallback: m.report }),
				...(m.validFor && { ValidityPeriod: String(Math.min(36_000, Math.max(60, Math.floor(m.validFor)))) }),
			});
		} catch (e: any) {
			if (neverLeft(e)) return { state: 'unreached', message: 'Twilio can’t be reached right now.' };
			return { state: 'unsure', message: 'Twilio didn’t answer, so we can’t tell if this one went out.' };
		}
		if (!a.ok) return refusal(a.json, a.status);
		if (!a.json?.sid) return { state: 'unsure', message: 'Twilio gave an answer we don’t know, so we can’t tell if this one went out.' };
		const o = outcomeFrom(a.json.status, a.json.error_code);
		if (o?.state === 'undelivered') return { state: 'refused', message: o.message, code: o.code, fix: o.fix, number: !o.fix, stopped: o.stopped };
		return { state: 'sent', id: String(a.json.sid) };
	},

	outcomeOf: async ({ keys }, id) => {
		const { ok, json } = await call(keys, `${account(keys)}/Messages/${encodeURIComponent(id)}.json`);
		return ok ? outcomeFrom(json?.status, json?.error_code) : null;
	},

	hooks: {
		genuine: ({ keys }, url, body, headers) => {
			const given = Buffer.from(String(headers['x-twilio-signature'] || ''));
			const ours = Buffer.from(signatureOf(keys.authToken, url, body));
			return !!keys.authToken && given.length === ours.length && crypto.timingSafeEqual(given, ours);
		},
		outcome: b => ({ id: String(b.MessageSid || b.SmsSid || ''), outcome: outcomeFrom(b.MessageStatus || b.SmsStatus, b.ErrorCode) }),
		reply: (b): Reply | null => {
			const from = String(b.From || '');
			if (!/^\+\d{8,15}$/.test(from)) return null;
			// Advanced Opt-Out says what it took it for, in any language; otherwise it's the word alone, as Twilio reads it.
			const word = String(b.OptOutType || b.Body || '').trim().replace(/[.!]+$/, '').toUpperCase();
			return { from, says: STOP.has(word) ? 'stop' : START.has(word) ? 'start' : '' };
		},
		listen: async ({ keys }, url, take): Promise<Replies> => {
			if (kindOf(keys.sender) === 'name') return { state: 'off' };
			try {
				const at = await answersOf(keys);
				if (!at) return { state: 'off', message: 'Twilio didn’t show us this sender’s settings.' };
				if (at.now === url && !at.byNumber) return { state: 'on' };
				if (!take && (at.byNumber || !UNUSED.test(at.now))) return { state: 'taken' };
				const form: Record<string, string> = at.field === 'SmsUrl' ? { SmsUrl: url, SmsMethod: 'POST', SmsApplicationSid: '' } : { InboundRequestUrl: url, InboundMethod: 'POST', UseInboundWebhookOnNumber: 'false' };
				const { ok } = await call(keys, at.url, form);
				return ok ? { state: 'on' } : { state: 'off', message: 'Twilio didn’t let us set where answers go.' };
			} catch {
				return { state: 'off', message: 'Twilio didn’t answer.' };
			}
		},
		leave: async ({ keys }, url) => {
			if (kindOf(keys.sender) === 'name') return;
			const at = await answersOf(keys);
			if (at?.now === url) await call(keys, at.url, { [at.field]: '' });
		},
	},
};
