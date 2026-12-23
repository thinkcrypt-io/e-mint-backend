// Asking a website's knowledge base questions (docs/web-extraction WX-13), with a stand-in for Anthropic served here:
// nothing real is sent or paid for.
// Usage: npm run build && MONGO_CONNECTION_URI=mongodb://127.0.0.1:<port>/<scratch db> node test/fixtures/web-extraction/check-chat.mjs
import http from 'http';
import path from 'path';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';

const uri = process.env.MONGO_CONNECTION_URI || '';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) throw new Error('Point MONGO_CONNECTION_URI at a scratch database on this machine.');
process.env.SECRET_ENCRYPTION_KEY ||= 'scratch-only-encryption-key';
process.env.JWT_PRIVATE_KEY ||= 'scratch-only-secret-value';
const load = f => import(pathToFileURL(path.join(path.resolve(process.env.DIST || 'dist'), f)).href);

/* ---- the stand-in for Anthropic: says whatever the check tells it to */
let say = {}, words = ['delivery'], stop = 'end_turn', status = 200, message = '', searchFails = false, asked = [];
const ai = http.createServer((req, res) => {
	let b = '';
	req.on('data', c => (b += c)).on('end', () => {
		const body = JSON.parse(b);
		const search = typeof body.system === 'string';
		asked.push({ search, body });
		const send = (code, o) => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)));
		if (search && searchFails) return send(500, { type: 'error', error: { type: 'api_error', message: 'x' } });
		if (!search && status !== 200) return send(status, { type: 'error', error: { type: 'x', message } });
		send(200, { type: 'message', stop_reason: search ? 'end_turn' : stop, content: [{ type: 'text', text: search ? JSON.stringify({ words }) : typeof say === 'string' ? say : JSON.stringify(say) }], usage: { input_tokens: 100, output_tokens: 100, cache_creation_input_tokens: 10_000, cache_read_input_tokens: 0 } });
	});
});
await new Promise(r => ai.listen(0, '127.0.0.1', r));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${ai.address().port}`;

const express = (await import('express')).default;
const jwt = (await import('jsonwebtoken')).default;
await mongoose.connect(uri);
const { saveHadesAi } = await load('library/functions/chatbot/hadesAi.js');
const { bestOf, NOT_FOUND } = await load('library/functions/webExtract/chat.js');
const Runs = (await load('library/models/tenancy/webExtraction.model.js')).default;
const Know = (await load('library/models/tenancy/webKnowledge.model.js')).default;
const HadesAi = (await load('library/models/tenancy/hadesAi.model.js')).default;
const Admin = (await load('library/models/admin/model.js')).default;
const Role = (await load('library/models/admin-role/model.js')).default;
const router = (await load('routes-admin/webExtraction.router.js')).default;
await HadesAi.deleteMany({});

const made = [];
const person = async (name, permissions) => {
	const role = await Role.create({ name: `${name}-${Date.now()}`, permissions });
	const a = await Admin.collection.insertOne({ name, email: `${name}-${Date.now()}@example.com`, role: role._id, isActive: true });
	made.push([Role, role._id], [Admin, a.insertedId]);
	return jwt.sign({ _id: a.insertedId }, process.env.JWT_PRIVATE_KEY);
};
const full = await person('full', ['*']), viewer = await person('viewer', ['view-web-extraction']);
const app = express();
app.use(express.json());
app.use('/x', router);
const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const api = async (m, p, body, token = full) => {
	const r = await fetch(`http://127.0.0.1:${server.address().port}/x${p}`, { method: m, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
	return { s: r.status, b: await r.json() };
};
let bad = 0;
const ok = (name, pass, got) => {
	if (!pass) bad += 1;
	console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : ` → ${JSON.stringify(got)?.slice(0, 900)}`}`);
};

const build = new mongoose.Types.ObjectId();
const make = name => Runs.create({ url: `http://${name}.example`, origin: `http://${name}.example`, name, status: 'done', scope: 'admin' });
const entry = (run, order, kind, title, content, x = {}) => ({ run, build, live: true, page: '/faq', url: 'http://tea.example/faq', pageTitle: 'Questions', pageOrder: 1, order, kind, title, content, ...x });
const runs = [];
try {
	const tea = await make('tea'), big = await make('big'), empty = await make('empty');
	runs.push(tea._id, big._id, empty._id);
	await Know.insertMany([
		entry(tea._id, 0, 'qa', 'How long does delivery take?', 'Three days inside Dhaka. It costs 60 taka.'),
		entry(tea._id, 1, 'fact', 'Phone', '01711-000000'),
		entry(tea._id, 2, 'article', 'Old text', 'SECRETDRAFT', { live: false }),
		entry(empty._id, 0, 'article', 'Unfinished', 'text', { live: false }),
		...Array.from({ length: 900 }, (_, i) => entry(big._id, i, 'article', `Product number ${i}`, `Leaves from garden ${i}. ${'Tea needs water just off the boil and a little patience. '.repeat(6)}`, { page: `/p/${i}`, pageOrder: i })),
		entry(big._id, 0, 'fact', 'Deliveries to Sylhet', 'They take nine days.', { page: '/sylhet', pageTitle: 'Sylhet', pageOrder: 950 }),
	]);
	const ask = (id, messages, x = {}, t) => api('POST', `/${id}/chat`, { messages: typeof messages === 'string' ? [{ role: 'user', text: messages }] : messages, ...x }, t);

	let r = await api('GET', `/${tea._id}/chat`);
	ok('ready: entries, models, questions to try, no key yet', r.b.hasKey === false && r.b.entries === 2 && r.b.models.length === 3 && r.b.ideas.join() === 'How long does delivery take?', r);
	r = await ask(tea._id, 'hi');
	ok('no key: refused, with where to add it', r.s === 400 && /Hades/.test(r.b.message), r);
	await saveHadesAi({ ai: 'anthropic', apiKey: 'sk-fake-for-tests', model: 'claude-haiku-5-5' });
	ok('viewers can’t spend money', [401, 403].includes((await ask(tea._id, 'hi', {}, viewer)).s));
	ok('nothing written yet: refused before any call', (await ask(empty._id, 'hi')).s === 409 && !asked.length, asked.length);
	for (const [n, m, x] of [['no question', []], ['ends with an answer', [{ role: 'assistant', text: 'x' }]], ['an unknown role', [{ role: 'system', text: 'x' }]], ['blank', ' '], ['too long', 'x'.repeat(2001)], ['not text', [{ role: 'user', text: { $gt: '' } }]], ['unknown model', 'hi', { model: 'gpt' }]])
		ok(`refused: ${n}`, (await ask(tea._id, m, x)).s === 400);
	ok('none of those were sent', !asked.length);

	say = { kind: 'answer', sources: ['[e1]', 'e99'], text: 'Three days inside Dhaka, for 60 taka.' };
	r = await ask(tea._id, 'How long is delivery?');
	ok('an answer with where it’s from', r.b.kind === 'answer' && r.b.sources.length === 1 && r.b.sources[0].title === 'How long does delivery take?' && r.b.sources[0].url === 'http://tea.example/faq' && !r.b.check.length, r);
	const sent = asked.at(-1).body;
	const system = sent.system[0].text;
	ok('every live entry is sent, cached, and nothing else', asked.length === 1 && system.includes('01711-000000') && system.includes('[e2] Phone') && !system.includes('SECRETDRAFT') && !!sent.system[0].cache_control, system.slice(-500));
	ok('told to use nothing else', /only thing you know/.test(system) && /Never use anything else/.test(system));
	// 100 in + 10,000 written to the cache at 1.25 times, $0.10; 100 out at $0.50, a million
	ok('its cost', Math.abs(r.b.usd - (12600 * 0.1 + 100 * 0.5) / 1e6) < 1e-9 && r.b.looked.of === 2, r.b);

	say = { kind: 'answer', sources: [], text: 'Paris is the capital of France.' };
	r = await ask(tea._id, 'What is the capital of France?');
	ok('an answer from nowhere isn’t shown', r.b.kind === 'not_found' && r.b.text === NOT_FOUND, r);
	say = { kind: 'answer', sources: ['e99'], text: 'Paris.' };
	ok('nor one naming an entry that doesn’t exist', (await ask(tea._id, 'Capital?')).b.text === NOT_FOUND);
	say = { kind: 'not_found', sources: ['e1'], text: 'জ্ঞানভান্ডারে এটি পাইনি।' };
	r = await ask(tea._id, 'ফ্রান্সের রাজধানী?');
	ok('not found, in the person’s language, with no sources', r.b.kind === 'not_found' && /পাইনি/.test(r.b.text) && !r.b.sources.length, r);
	say = { kind: 'chat', sources: ['e1'], text: 'Hello! What would you like to know?' };
	r = await ask(tea._id, 'Hi');
	ok('a greeting', r.b.kind === 'chat' && !r.b.sources.length, r);
	say = { kind: 'answer', sources: ['e1'], text: 'It costs 75 taka, for your 3 boxes. Two entries.' };
	r = await ask(tea._id, 'What do 3 boxes cost?');
	ok('a number that isn’t in the entries is marked, the person’s own isn’t', r.b.check.join() === '75', r);
	say = { kind: 'answer', sources: ['e1'], text: 'It has 2 options.' };
	ok('an entry’s id doesn’t count as its number', (await ask(tea._id, 'Options?')).b.check.join() === '2');

	say = { kind: 'chat', sources: [], text: 'ok' };
	const long = Array.from({ length: 21 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `turn ${i}` }));
	await ask(tea._id, long);
	let turns = asked.at(-1).body.messages;
	ok('the last turns go along, the person’s first', turns[0].role === 'user' && turns.at(-1).content === 'turn 20' && turns.length <= 12 && turns.every((t, i) => !i || t.role !== turns[i - 1].role), turns);
	await ask(tea._id, [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }]);
	turns = asked.at(-1).body.messages;
	ok('two in a row become one', turns.length === 1 && turns[0].content === 'a\n\nb', turns);

	// Too big to send whole
	asked = [];
	words = ['Deliveries', 'Sylhet'];
	say = { kind: 'answer', sources: ['e901'], text: 'Nine days.' };
	r = await ask(big._id, [{ role: 'user', text: 'Do you go to Sylhet?' }, { role: 'assistant', text: 'Yes' }, { role: 'user', text: 'how long does it take' }]);
	let main = asked.find(a => !a.search)?.body;
	ok('a big one is searched first', asked.length === 2 && asked[0].search && asked[0].body.messages[0].content.includes('go to Sylhet'), asked.length);
	ok('only what matches is sent, with the same ids', main?.system[0].text.includes('[e901] Deliveries to Sylhet') && main.system[0].text.length < 90_000 && !main.system[0].cache_control && r.b.sources[0]?.title === 'Deliveries to Sylhet' && r.b.looked.entries < r.b.looked.of, [main?.system[0].text.length, r]);
	asked = [];
	searchFails = true;
	r = await ask(big._id, 'delivery to Sylhet');
	main = asked.find(a => !a.search)?.body;
	ok('without search words, the question’s own are used', r.b.kind === 'answer' && main.system[0].text.includes('Deliveries to Sylhet'), r);
	words = ['zzzz'];
	searchFails = false;
	say = { kind: 'not_found', sources: [], text: '' };
	r = await ask(big._id, 'qqqq');
	ok('nothing matches: says so', r.b.text === NOT_FOUND && r.b.looked.entries === 0, r);
	const pick = bestOf([{ title: 'ডেলিভারির সময়', content: 'তিন দিন' }, { title: 'Phone', content: '1' }].map((e, i) => ({ ...e, _id: i, url: '', pageTitle: '' })), 'ডেলিভারি কত দিন');
	ok('Bangla words match past their endings', pick.length === 1 && pick[0]._id === 0, pick);

	// When it goes wrong
	say = 'not json';
	ok('an unreadable answer', (await ask(tea._id, 'x')).s === 502);
	stop = 'refusal';
	ok('a refusal', (await ask(tea._id, 'x')).s === 422);
	stop = 'max_tokens';
	ok('too long an answer', (await ask(tea._id, 'x')).s === 502);
	stop = 'end_turn';
	status = 401;
	r = await ask(tea._id, 'x');
	ok('a refused key', r.s === 400 && /refused the API key/.test(r.b.message), r);
	status = 400;
	message = 'Your credit balance is too low';
	r = await ask(tea._id, 'x');
	ok('out of credit', r.s === 400 && /out of credit/.test(r.b.message), r);
	ok('nothing is saved', (await Know.countDocuments({ run: tea._id })) === 3 && !(await Runs.findById(tea._id).lean()).chat);
} finally {
	await Know.deleteMany({ run: { $in: runs } });
	await Runs.deleteMany({ _id: { $in: runs } });
	await HadesAi.deleteMany({});
	for (const [M, id] of made) await M.collection.deleteOne({ _id: id });
	await mongoose.disconnect();
	[ai, server].forEach(s => (s.closeAllConnections?.(), s.close()));
}
console.log(bad ? `\n${bad} FAILED` : '\nALL PASS');
process.exit(bad ? 1 : 0);
