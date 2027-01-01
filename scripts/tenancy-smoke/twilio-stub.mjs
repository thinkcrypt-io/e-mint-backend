// A stand-in for Twilio (docs/marketing/EMAIL_SMS.md §21): no SMS ever leaves this computer. Start it with
// `node twilio-stub.mjs [port]` (4589) and the backend with TWILIO_STUB_URL=http://127.0.0.1:4589. It answers for
// Twilio's three hosts (/api, /messaging, /pricing), takes one message per request, and calls the StatusCallback back,
// signed as Twilio signs: sent, then how it ended.
// POST /control { mode, ends, callbacks, numbers, balance, clear }:
//   mode  ok | geo (21408) | busy (429) | silent (takes it, never answers) | down (500)
//   ends  delivered | undelivered | unregistered (30034) | none        callbacks: after | before (the answer) | twice
// Numbers ending 000 are refused (21211), 111 have answered STOP (21610), 222 don't arrive (30003).
// GET /sent: everything taken, and the sender's settings. POST /hook { url, body }: a signed call, as from Twilio.
import http from 'http';
import crypto from 'crypto';
export const SID = `AC${'a'.repeat(32)}`;
export const TOKEN = 'b'.repeat(32);
export const SERVICE = `MG${'c'.repeat(32)}`;
const NUMBER = '+14155550100';
const fresh = () => ({ mode: 'ok', ends: 'delivered', callbacks: 'after', balance: '25.50', smsUrl: 'https://demo.twilio.com/welcome/sms/reply/', serviceUrl: null });
let state = fresh();
let sent = [];
let final = {};
let n = 0;
const sign = (url, body) => crypto.createHmac('sha1', TOKEN).update(Object.keys(body).sort().reduce((a, k) => a + k + body[k], url)).digest('base64');
const post = (url, body, signature = sign(url, body)) =>
	fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature }, body: new URLSearchParams(body).toString() }).then(async r => ({ status: r.status, type: r.headers.get('content-type') || '', text: await r.text() }));
const ENDS = { delivered: ['delivered'], undelivered: ['undelivered', '30003'], unregistered: ['undelivered', '30034'] };

http
	.createServer((req, res) => {
		let raw = '';
		req.on('data', d => (raw += d));
		req.on('end', async () => {
			const json = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
			const u = new URL(req.url, 'http://x');
			if (u.pathname === '/sent') return json({ sent, ...state });
			if (u.pathname === '/control') { const b = JSON.parse(raw || '{}'); state = { ...(b.clear ? { ...fresh(), smsUrl: state.smsUrl, serviceUrl: state.serviceUrl } : state), ...b }; if (b.clear) { sent = []; final = {}; } return json(state); }
			if (u.pathname === '/hook') { const b = JSON.parse(raw); return json(await post(b.url, b.body, b.signature)); }
			if (req.headers.authorization !== `Basic ${Buffer.from(`${SID}:${TOKEN}`).toString('base64')}`) return json({ code: 20003, message: 'Authenticate', status: 401 }, 401);
			const body = Object.fromEntries(new URLSearchParams(raw));
			const account = `/api/2010-04-01/Accounts/${SID}`;
			if (u.pathname === `${account}/Balance.json`) return json({ account_sid: SID, balance: state.balance, currency: 'USD' });
			if (u.pathname.startsWith('/pricing/v1/Messaging/Countries/')) {
				const c = u.pathname.split('/').pop();
				const p = { US: ['0.0083', '0.0079'], GB: ['0.056'], IN: ['0.0832'] }[c];
				return p ? json({ country: c, iso_country: c, price_unit: 'USD', outbound_sms_prices: p.map((x, i) => ({ carrier: `c${i}`, mcc: '1', mnc: '1', prices: [{ base_price: '0.9', current_price: x, number_type: 'local' }, { base_price: '9', current_price: '9', number_type: 'shortcode' }] })) }) : json({ code: 20404 }, 404);
			}
			if (u.pathname === `/messaging/v1/Services/${SERVICE}`) { if (req.method === 'POST') state.serviceUrl = body.InboundRequestUrl || null; return json({ sid: SERVICE, inbound_request_url: state.serviceUrl, use_inbound_webhook_on_number: false }); }
			if (u.pathname === `${account}/IncomingPhoneNumbers.json`) return json({ incoming_phone_numbers: u.searchParams.get('PhoneNumber') === NUMBER ? [{ sid: 'PN1', phone_number: NUMBER, sms_url: state.smsUrl, sms_application_sid: '' }] : [] });
			if (u.pathname === `${account}/IncomingPhoneNumbers/PN1.json`) { state.smsUrl = body.SmsUrl || ''; return json({ sid: 'PN1' }); }
			const one = u.pathname.match(/\/Messages\/(\w+)\.json$/);
			if (one) return json({ sid: one[1], ...(final[one[1]] || { status: 'sent', error_code: null }) });
			if (u.pathname !== `${account}/Messages.json` || req.method !== 'POST') return json({ code: 20404, message: 'not found' }, 404);

			if (state.mode === 'geo') return json({ code: 21408, message: 'Permission to send an SMS has not been enabled' }, 400);
			if (state.mode === 'busy') return json({ code: 20429 }, 429);
			if (state.mode === 'down') return json({}, 500);
			if (/000$/.test(body.To)) return json({ code: 21211, message: 'Invalid To' }, 400);
			if (/111$/.test(body.To)) return json({ code: 21610, message: 'Attempt to send to unsubscribed recipient' }, 400);
			const sid = `SM${String(++n).padStart(32, '0')}`;
			sent.push({ sid, ...body });
			const how = /222$/.test(body.To) ? 'undelivered' : state.ends;
			const tell = async () => {
				const [status, code] = ENDS[how] || [];
				if (status) final[sid] = { status, error_code: code ? Number(code) : null };
				if (!body.StatusCallback) return;
				const base = { MessageSid: sid, SmsSid: sid, AccountSid: SID, From: body.From || NUMBER, To: body.To, ApiVersion: '2010-04-01' };
				const end = status && { ...base, MessageStatus: status, SmsStatus: status, ...(code && { ErrorCode: code }) };
				// Out of order on purpose: Twilio doesn't promise any.
				if (end) await post(body.StatusCallback, end);
				await post(body.StatusCallback, { ...base, MessageStatus: 'sent', SmsStatus: 'sent' });
				if (end && state.callbacks === 'twice') await post(body.StatusCallback, end);
			};
			if (state.callbacks === 'before') await tell().catch(() => null);
			else setTimeout(() => tell().catch(() => null), 40);
			if (state.mode === 'silent') return req.socket.destroy();
			json({ sid, status: 'queued', num_segments: '1', price: null, price_unit: 'USD', error_code: null, error_message: null }, 201);
		});
	})
	.listen(Number(process.argv[2]) || 4589, '127.0.0.1', () => console.log('twilio stub ready'));
