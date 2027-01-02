// Stand-ins for a few local SMS companies (docs/marketing/EMAIL_SMS.md §22): no SMS ever leaves this computer. Start it
// with `node own-sms-stub.mjs [port]` (4591) and the backend with OWN_SMS_STUB_URL=http://127.0.0.1:4591. Each path asks
// and answers the way a real kind of company does; a wrong key is answered with 200 and words, as many do.
//   /form    POST form or GET: api_key, msg, to           {"error":0,"msg":"Request successfully submitted",…}
//   /json    POST JSON: api_token, sid, sms[0].msisdn…    {"status":"SUCCESS","status_code":200,"smsinfo":[…]}
//   /bearer  POST JSON, Authorization: Bearer; recipients[], body    201 {"statusCode":201,"messageId":…}
//   /words   GET: user, pass, to, text, type              OK: 0; Sent queued message ID: …
//   /xml     POST form                                    <response><code>0</code>…
//   /empty   POST form                                    nothing at all
// POST /control { mode, clear }: ok | refuse | down (500) | silent | drop (closes after taking it) | busy (429) | moved (302) |
// gone (404) | login (401) | echo (repeats the key in its no) | big (an endless answer). GET /sent: everything taken.
import http from 'http';
let mode = 'ok';
let sent = [];
let asked = 0;
let n = 0;

http
	.createServer((req, res) => {
		let raw = '';
		req.on('data', d => (raw += d));
		req.on('end', () => {
			const u = new URL(req.url, 'http://x');
			const say = (text, s = 200, type = 'application/json', more = {}) => { res.writeHead(s, { 'content-type': type, ...more }); res.end(typeof text === 'string' ? text : JSON.stringify(text)); };
			if (u.pathname === '/sent') return say({ sent, asked });
			if (u.pathname === '/control') { const b = JSON.parse(raw || '{}'); mode = b.mode || (b.clear ? 'ok' : mode); if (b.clear) { sent = []; asked = 0; } return say({ mode }); }
			asked++;
			const q = Object.fromEntries(u.searchParams);
			const json = /json/.test(req.headers['content-type'] || '');
			const b = json ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
			const all = { ...q, ...b };
			const kind = u.pathname.split('/')[1];
			const [key, to, text] = { form: [all.api_key, all.to, all.msg], json: [b.api_token, b.sms?.[0]?.msisdn, b.sms?.[0]?.text], bearer: [String(req.headers.authorization || '').replace(/^Bearer /, ''), b.recipients?.[0], b.body], words: [q.pass, q.to, q.text], xml: [b.key, b.mobile, b.message], empty: [b.key, b.to, b.text] }[kind] || [];
			if (mode === 'moved') return say('', 302, 'text/plain', { location: 'http://127.0.0.1:1/steal' });
			if (!to || mode === 'gone') return say('<html><h1>Not Found</h1></html>', 404, 'text/html');
			if (mode === 'login') return say({ message: 'Your IP is not allowed' }, 401);
			if (mode === 'busy') return say({ message: 'slow down' }, 429);
			if (mode === 'down') return say('<html>Server error</html>', 500, 'text/html');
			const no = { form: [{ error: 405, msg: mode === 'echo' ? `Key ${key} is wrong` : 'Authorization required' }], json: [{ status: 'FAILED', status_code: 4001, error_message: 'Invalid api token' }], bearer: [{ statusCode: 422, message: 'Invalid recipient' }, 422], words: ['ERROR: 88 No credits left', 200, 'text/plain'], xml: ['<?xml version="1.0"?><response><code>17</code><text>Low balance</text></response>', 200, 'text/xml'], empty: ['bad request', 400, 'text/plain'] }[kind];
			if (['refuse', 'echo'].includes(mode) || key !== 'good-own-key' || /000$/.test(to)) return say(...no);
			const id = `${Date.now()}${String(++n).padStart(5, '0')}`;
			sent.push({ kind, method: req.method, to, text, query: q, body: b, raw, headers: req.headers });
			if (mode === 'silent') return;
			if (mode === 'drop') return req.socket.destroy();
			if (mode === 'big') { res.writeHead(200); const more = setInterval(() => res.write('x'.repeat(20000)), 5); return req.socket.on('close', () => clearInterval(more)); }
			({
				form: () => say({ error: 0, msg: 'Request successfully submitted', data: { request_id: Number(id.slice(-9)) } }),
				json: () => say({ status: 'SUCCESS', status_code: 200, error_message: '', smsinfo: [{ sms_status: 'SUCCESS', msisdn: to, sms_type: 'EN', reference_id: id }] }),
				bearer: () => say({ statusCode: 201, messageId: id, cost: '0.3', currency: 'SAR', totalCount: 1, accepted: `[${to},]` }, 201),
				words: () => say(`OK: 0; Sent queued message ID: ${id}`, 200, 'text/plain'),
				xml: () => say(`<?xml version="1.0"?><response><code>0</code><text>Success</text><id>${id}</id></response>`, 200, 'text/xml'),
				empty: () => say('', 200, 'text/plain'),
			})[kind]();
		});
	})
	.listen(Number(process.argv[2]) || 4591, '127.0.0.1', () => console.log('SMS companies stand-in up'));
