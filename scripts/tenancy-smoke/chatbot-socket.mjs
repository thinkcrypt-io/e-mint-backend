// The website chat over socket.io and chat.js (docs/chatbot CB-07…CB-11): the bubble's look saved and served, chat.js
// and the mint-chat Worker file served, the `/chat` namespace spoken the way chat.js speaks it (raw Engine.IO 4 over a
// WebSocket) — a wrong key refused, another site's page refused, hello with the thread, a message answered (the
// fallback: the AI key is fake), the visitor's other tab seeing the turn, the thread over HTTP, a team reply from the
// panel pushed to the open chat and pausing the bot — and visitors through the Worker counted by their own address.
// Stands alone; turns the chatbot on straight in the scratch DB (SMOKE_MONGO).
import { call, ok, done, ROOT } from './lib.mjs';

const SMOKE_MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(SMOKE_MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const { default: WebSocket } = await import('../../node_modules/ws/index.js');
const { MongoClient, ObjectId } = await import('../../node_modules/mongodb/lib/index.js');

const stamp = Date.now();
const SITE = 'https://shop.chat-test.example.com';
const P = (pid, path = '') => `/tenant/api/p/${pid}${path}`;
let r = await call('POST', '/tenant/api/auth/register', { name: 'Sky Chat', email: `sky${stamp}@example.com`, password: 'tenant-pass-123', organization: `Sky ${stamp}`, country: 'BD' });
const T = r.body?.token;
r = await call('POST', '/tenant/api/projects', { name: 'Sky shop', type: 'website', domains: ['shop.chat-test.example.com'] }, T);
const site = r.body;
ok('a tenant and a website project with a domain', !!(T && site?._id), `${r.status} ${r.body?.message}`);
const mongo = await new MongoClient(SMOKE_MONGO).connect();
await mongo.db().collection('tenantprojects').updateOne({ _id: new ObjectId(site._id) }, { $set: { chatbotEnabled: true } });
const KEY = (await call('GET', P(site._id, '/project-key'), null, T)).body?.apiKey;
ok('the project key', /^mint_pk_/.test(KEY || ''), String(KEY));

/* ------------------------------------------------------------ the bubble's look (CB-09) */
r = await call('PUT', P(site._id, '/chatbot'), {
	live: true,
	provider: 'anthropic',
	apiKey: 'sk-ant-fake-key-654321',
	name: 'Sky',
	greeting: 'Hello there',
	fallback: 'FALLBACK-TEXT',
	bubble: { color: '#1a73e8', position: 'left', label: 'Chat with us', openAfter: 5 },
}, T);
ok('settings with a bubble saved', r.status === 200 && r.body.settings?.bubble?.color === '#1a73e8', `${r.status} ${JSON.stringify(r.body?.settings?.bubble || r.body?.message)}`);
r = await call('PUT', P(site._id, '/chatbot'), { bubble: { label: 'Ask us' } }, T);
ok('a partial bubble keeps the rest', r.body.settings?.bubble?.label === 'Ask us' && r.body.settings.bubble.color === '#1a73e8' && r.body.settings.bubble.position === 'left', JSON.stringify(r.body.settings?.bubble));
r = await call('PUT', P(site._id, '/chatbot'), { bubble: { color: 'blue' } }, T);
ok('a colour that isn’t a hex is refused', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call('GET', `/public/api/chatbot?apiKey=${KEY}`);
ok('GET /chatbot gives the look', r.body?.on === true && r.body.name === 'Sky' && r.body.look?.color === '#1a73e8' && r.body.look.position === 'left' && r.body.look.label === 'Ask us' && r.body.look.openAfter === 5 && r.body.look.show === true, JSON.stringify(r.body));

/* ------------------------------------------------------------ the files */
let res = await fetch(`${ROOT}/public/chat.js`);
let text = await res.text();
ok('chat.js served', res.status === 200 && /javascript/.test(res.headers.get('content-type')) && text.includes("'chat:send'") && !text.includes('${'), `${res.status} ${text.length} chars`);
res = await fetch(`${ROOT}/public/edge/mint-chat.js`);
text = await res.text();
ok('the mint-chat Worker file served', res.status === 200 && text.startsWith('// mint-chat ') && res.headers.get('x-mint-chat-version') === '1.0.0' && !/^export (?!default)/m.test(text), `${res.status} ${text.slice(0, 40)}`);

/* ------------------------------------------------------------ socket.io, as chat.js speaks it */
const socketUrl = ROOT.replace(/^http/, 'ws') + '/socket.io/?EIO=4&transport=websocket';
const NS = '/chat,';
/** Opens /chat; resolves { emit, events, close } or rejects with the refusal. */
const open = (auth, origin) =>
	new Promise((resolve, reject) => {
		const ws = new WebSocket(socketUrl, { headers: origin ? { origin } : {} });
		const acks = new Map();
		const events = [];
		let n = 0;
		const api = {
			events,
			emit: (name, data = {}) =>
				new Promise(done => {
					const id = n++;
					acks.set(String(id), done);
					ws.send(`42${NS}${id}${JSON.stringify([name, data])}`);
					setTimeout(() => acks.has(String(id)) && (acks.delete(String(id)), done({ ok: false, status: 'timeout' })), 20000);
				}),
			next: (ms = 4000) =>
				new Promise(done => {
					const seen = events.length;
					const t0 = Date.now();
					const tick = () => (events.length > seen ? done(events[events.length - 1]) : Date.now() - t0 > ms ? done(null) : setTimeout(tick, 50));
					tick();
				}),
			close: () => ws.close(),
		};
		ws.on('message', buf => {
			const d = String(buf);
			if (d === '2') return ws.send('3');
			if (d[0] === '0') return ws.send(`40${NS}${JSON.stringify(auth)}`);
			if (d.slice(2, 2 + NS.length) !== NS) return;
			const kind = d[1];
			const rest = d.slice(2 + NS.length);
			if (kind === '0') resolve(api);
			else if (kind === '4') reject(JSON.parse(rest));
			else if (kind === '2') events.push(JSON.parse(rest.replace(/^\d*/, '')));
			else if (kind === '3') {
				const m = rest.match(/^(\d+)(\[.*\])$/s);
				const done = m && acks.get(m[1]);
				if (done) acks.delete(m[1]), done(JSON.parse(m[2])[0]);
			}
		});
		ws.on('error', reject);
		setTimeout(() => reject(new Error('no connect')), 8000);
	});

const visitor = `v_test_${stamp}`;
let refused = await open({ key: 'mint_pk_not-a-key!', visitor }, SITE).then(() => null, e => e);
ok('a key that isn’t one is refused at connect', !!refused?.message, JSON.stringify(refused));
refused = await open({ key: KEY, visitor: 'x' }, SITE).then(() => null, e => e);
ok('a visitor id that isn’t one is refused at connect', !!refused?.message, JSON.stringify(refused));

const evil = await open({ key: KEY, visitor }, 'https://evil.example.org');
r = await evil.emit('chat:hello');
ok('another site’s page is refused', r.ok === false && r.status === 403 && r.code === 'origin_not_allowed', JSON.stringify(r));
r = await evil.emit('chat:send', { text: 'hi' });
ok('…and can’t send', r.ok === false && r.status === 403, JSON.stringify(r));
evil.close();

const wrong = await open({ key: 'mint_pk_00000000000000000000', visitor }, SITE);
r = await wrong.emit('chat:hello');
ok('a key no project has: hello answers 401', r.ok === false && r.status === 401, JSON.stringify(r));
wrong.close();

const A = await open({ key: KEY, visitor }, SITE);
r = await A.emit('chat:hello');
ok('hello: on, name, greeting, look, no thread yet', r.ok && r.on === true && r.name === 'Sky' && r.greeting === 'Hello there' && r.look?.position === 'left' && r.conversation === null && r.messages.length === 0, JSON.stringify(r));
r = await A.emit('chat:send', { text: '   ' });
ok('an empty message is refused', r.ok === false && r.status === 400, JSON.stringify(r));
r = await A.emit('chat:send', { text: 'Do you deliver to Dhaka?', page: '/shop' });
const conversation = r.conversation;
ok('a message answered (the fallback — the key is fake)', r.ok && r.reply === 'FALLBACK-TEXT' && /^[0-9a-f]{24}$/.test(conversation || ''), JSON.stringify(r));

const B = await open({ key: KEY, visitor }, SITE);
r = await B.emit('chat:hello');
ok('the same visitor in another tab sees the thread', r.ok && r.conversation === conversation && r.messages.map(m => m.role).join(',') === 'user,assistant', JSON.stringify(r.messages));
const waitB = B.next(6000);
r = await A.emit('chat:send', { text: 'And to Chittagong?' });
await new Promise(x => setTimeout(x, 300));
ok('…and gets the new turn live', B.events.some(e => e[0] === 'chat:message' && e[1].role === 'user' && e[1].text === 'And to Chittagong?') && B.events.some(e => e[0] === 'chat:message' && e[1].role === 'assistant'), JSON.stringify(B.events));
await waitB;

r = await call('GET', `/public/api/chatbot/thread?apiKey=${KEY}&visitorId=${visitor}`);
ok('the thread over HTTP', r.status === 200 && r.body.conversation === conversation && r.body.messages.length === 4 && r.body.messages[0].text === 'Do you deliver to Dhaka?', JSON.stringify(r.body).slice(0, 300));
r = await fetch(`${ROOT}/public/api/chatbot/thread?apiKey=${KEY}&visitorId=${visitor}`, { headers: { origin: 'https://evil.example.org' } }).then(x => x.status);
ok('…not to another site’s page', r === 403, String(r));
r = await call('GET', `/public/api/chatbot/thread?apiKey=${KEY}&visitorId=v_nobody_${stamp}`);
ok('a visitor with no chat gets an empty thread', r.status === 200 && r.body.conversation === null && r.body.messages.length === 0, JSON.stringify(r.body));

/* ------------------------------------------------------------ the team answers (CB-10) */
const before = A.events.length;
r = await call('POST', P(site._id, '/chat-messages'), { conversation, role: 'staff', text: 'Hi, Rina from the team here.' }, T);
ok('the team’s reply saved from the panel', r.status === 201, `${r.status} ${r.body?.message}`);
await new Promise(x => setTimeout(x, 1500));
const pushed = A.events.slice(before).find(e => e[0] === 'chat:message' && e[1].role === 'staff');
ok('…and pushed to the visitor’s open chat', pushed?.[1]?.text === 'Hi, Rina from the team here.', JSON.stringify(A.events.slice(before)));
ok('…to the other tab too', B.events.some(e => e[0] === 'chat:message' && e[1].role === 'staff'), '');
r = await A.emit('chat:send', { text: 'Great, thanks!' });
ok('the bot stays quiet after the team writes', r.ok && r.reply === '', JSON.stringify(r));
const otherVisitor = await open({ key: KEY, visitor: `v_other_${stamp}` }, SITE);
await otherVisitor.emit('chat:hello');
await call('POST', P(site._id, '/chat-messages'), { conversation, role: 'staff', text: 'Second reply' }, T);
await new Promise(x => setTimeout(x, 1200));
ok('another visitor never gets it', !otherVisitor.events.some(e => e[1]?.text === 'Second reply'), JSON.stringify(otherVisitor.events));
A.close();
B.close();
otherVisitor.close();

/* ------------------------------------------------------------ through the Worker: per visitor (CB-11) */
const viaWorker = ip =>
	fetch(`${ROOT}/public/api/chatbot/chat?apiKey=${KEY}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-mint-chat': '1.0.0', 'x-mint-visitor-ip': ip },
		body: JSON.stringify({ visitorId: `v_ip_${ip.replace(/\./g, '_')}_${stamp}`, message: 'hello' }),
	}).then(x => x.status);
const ipA = `10.${stamp % 200}.9.9`;
const ipB = `10.${stamp % 200}.9.8`;
const statuses = [];
for (let i = 0; i < 21; i++) statuses.push(await viaWorker(ipA));
ok('one visitor through the Worker is limited (20 in 10 minutes)', statuses.slice(0, 20).every(s => s === 200) && statuses[20] === 429, statuses.join(','));
ok('…another visitor through the same Worker isn’t', (await viaWorker(ipB)) === 200, '');

await mongo.close();
done();
process.exit(0);
