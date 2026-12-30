// A stand-in for BulkSMSBD (docs/marketing/EMAIL_SMS.md): no SMS ever leaves this computer. Start it with
// `node sms-stub.mjs [port]` (4587) and the backend with SMS_STUB_URL=http://127.0.0.1:4587.
// POST /control { mode, balance, ip }: mode ok | low | sender | down | silent | odd | busy, once? for one request only.
// Numbers ending 000 are refused as wrong (1001). GET /sent: everything "sent".
import http from 'http';
const port = Number(process.argv[2]) || 4587;
let state = { mode: 'ok', balance: 500, once: false };
let sent = [];
let requests = 0;
const read = req => new Promise(r => { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
http
	.createServer(async (req, res) => {
		const json = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
		if (req.url === '/sent') return json({ sent, requests });
		const body = await read(req);
		if (req.url === '/control') { state = { ...state, once: false, ...body }; if (body.clear) { sent = []; requests = 0; } return json(state); }
		if (body.api_key !== 'good-key') return json({ response_code: 1011, error_message: 'User Id not found' });
		if (req.url === '/getBalanceApi') return json({ balance: state.balance });
		if (req.url !== '/smsapimany') return json({}, 404);
		requests++;
		const mode = state.mode;
		if (state.once) state = { ...state, mode: 'ok', once: false };
		if (mode === 'low') return json({ response_code: 1007, error_message: 'Balance Insufficient' });
		if (mode === 'sender' || body.senderid === '8809600000000') return json({ response_code: 1002 });
		if (mode === 'ip') return json({ response_code: 1032 });
		if (mode === 'busy') return json({}, 429);
		const list = body.messages || [];
		if (mode !== 'refuse' && list.some(m => /000$/.test(m.to))) return json({ response_code: 1001, error_message: 'Invalid Number' });
		sent.push(...list.map(m => ({ ...m, senderid: body.senderid })));
		// Took it, then never answered (or said something nobody knows).
		if (mode === 'silent') return req.socket.destroy();
		if (mode === 'odd') return json({ hello: 1 });
		state.balance -= list.length * 0.35;
		return json({ response_code: 202, message_id: 9000 + requests, success_message: 'SMS Submitted Successfully', error_message: '' });
	})
	.listen(port, '127.0.0.1', () => console.log(`sms stub on ${port}`));
