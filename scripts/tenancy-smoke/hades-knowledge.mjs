// Hades learns from files and websites, paid in credits (docs/hades-panel HD-35): a project's own files and websites,
// choosing pages, the estimate in credits, what writing takes, too few credits, a failed or stopped build, answers in
// chat from what was written (whole and looked up), the on/off switch, other projects, deleting.
// Stands in for Anthropic (127.0.0.1:5099) and serves a small website (127.0.0.1:5097). Start the server with
// ANTHROPIC_BASE_URL=http://127.0.0.1:5099, WEB_EXTRACT_TEST_HOST=127.0.0.1:5097 and any SECRET_ENCRYPTION_KEY of 32+
// characters. Never against the real API: it saves a made-up key.
import http from 'http';
import { call, ok, done, ROOT, projectKey } from './lib.mjs';

const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const stamp = Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, tries = 100, ms = 150) => {
	for (let i = 0; i < tries; i++) {
		const v = await fn();
		if (v) return v;
		await sleep(ms);
	}
	return null;
};

/* ----------------------------------------------------------- the stand-ins */

const words = (n, w = 40) => Array.from({ length: w }, (_, i) => `word${n}x${i}`).join(' ');
const wrap = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main>${body}</main></body></html>`;
const PAGES = {
	'/': wrap('Clinic', `<h1>Clinic</h1><p>${words('home')}</p><a href="/prices">Prices</a><a href="/team">Team</a><a href="/hours">Hours</a>`),
	'/prices': wrap('Prices', `<h1>Prices</h1><p>A root canal costs 8000 taka. ${words('price')}</p>`),
	'/team': wrap('Team', `<h1>Team</h1><p>Dr Zebunnesa leads the clinic. ${words('team')}</p>`),
	'/hours': wrap('Hours', `<h1>Hours</h1><p>Open until 9 at night. ${words('hours')}</p>`),
};
const site = http.createServer((req, res) => {
	const page = PAGES[new URL(req.url, 'http://x').pathname];
	res.writeHead(page ? 200 : 404, { 'content-type': 'text/html' }).end(page || 'no');
});
await new Promise(r => site.listen(5097, '127.0.0.1', r));

let mode = 'ok';
let wait = 0;
const chats = [];
let searches = 0;
let writes = 0;
const WRITE = { input_tokens: 60_000, output_tokens: 20_000 };
const CHAT = { input_tokens: 500, output_tokens: 300, cache_read_input_tokens: 8000, cache_creation_input_tokens: 0 };
const FIND = { input_tokens: 700, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const claude = http.createServer((req, res) => {
	let raw = '';
	req.on('data', d => (raw += d)).on('end', () => {
		const b = JSON.parse(raw);
		const send = (status, json, ms = 0) => setTimeout(() => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json)), ms);
		const says = (text, usage, ms) => send(200, { id: 'm', type: 'message', role: 'assistant', model: b.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', usage }, ms);
		const system = typeof b.system === 'string' ? b.system : (b.system || []).map(s => s.text).join('\n\n');
		const text = typeof b.messages[0].content === 'string' ? b.messages[0].content : b.messages[0].content.map(c => c.text).join('\n');
		if (/search words/.test(system)) return (searches += 1), says('zebunnesa leader', FIND);
		const chunks = [...text.matchAll(/^\[(\w+)\][^\n]*\n([\s\S]*?)(?=\n\n\[|\n\n=== |(?![\s\S]))/gm)];
		if (!chunks.length) return chats.push({ system, parts: Array.isArray(b.system) ? b.system.length : 1 }), says('stub answer', CHAT);
		writes += 1;
		if (mode === 'badkey') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid' } });
		const entries = chunks.flatMap(([, id, t]) => [
			{ kind: 'fact', title: `About ${t.trim().split(/\s+/).slice(0, 5).join(' ')}`, content: t.slice(0, 400), chunks: [id] },
			...(/root canal|refund/i.test(t) ? [{ kind: 'qa', title: 'A made-up number', content: 'It costs 987654 taka.', chunks: [id] }] : []),
		]);
		says(JSON.stringify({ entries }), WRITE, wait);
	});
});
await new Promise(r => claude.listen(5099, '127.0.0.1', r));

const { MongoClient } = await import('../../node_modules/mongodb/lib/index.js');
const mongo = await new MongoClient(MONGO).connect();
const db = mongo.db();
const ObjectId = (await import('../../node_modules/mongodb/lib/index.js')).ObjectId;

/* ------------------------------------------------------------- the set-up */

const A = (await call('POST', '/admin/api/auth/login', { email: 'admin@example.com', password: 'tenancy-dev-pass-1' })).body?.token;
await call('PUT', '/admin/api/hades-payments', { gateway: 'none' }, A);
let r = await call('PUT', '/admin/api/hades-ai', { provider: 'anthropic', ai: 'anthropic', apiKey: 'sk-ant-made-up-0001', model: 'claude-haiku-5-5', dailyCap: 5000 }, A);
ok('Hades AI has a (made-up) key', r.status === 200, r.status);
const pricing = (await call('GET', '/admin/api/hades-pricing', null, A)).body;
const factor = ((1 + pricing.vatRate) * (1 + pricing.overheadRate) * pricing.markup) / (1 - pricing.gatewayRate) / pricing.creditUsd;
/** Worked out here again, not by the server's own code. Haiku 5.5: $0.1 in, $0.5 out for a million, up to 100K tokens a request. */
const WROTE = ((WRITE.input_tokens * 0.1 + WRITE.output_tokens * 0.5) / 1e6) * factor * 1000;
const near = (a, b) => Math.abs(a - b) <= 2;

const signUp = async (who, email, product = 'hades') => (await call('POST', '/tenant/api/auth/register', { name: who, email, password: 'tenant-pass-123', organization: `${who} ${stamp}`, country: 'BD', product })).body;
const [me, them] = [await signUp('Know Dental', `know${stamp}@example.com`), await signUp('Other Know', `knowother${stamp}@example.com`)];
const T = me.token;
const P = `/tenant/api/p/${me.project._id}`;
const K = `${P}/hades/knowledge`;
const OK = `/tenant/api/p/${them.project._id}/hades/knowledge`;
const get = p => call('GET', p, null, T);
const org = (await db.collection('tenantprojects').findOne({ publicSlug: me.project.publicSlug })).organization;
await call('PUT', `${P}/chatbot`, { name: 'Hades', live: true, dailyLimit: 5000, fallback: 'We will get back to you.' }, T);
const wallet = async () => (await db.collection('hades-wallets').findOne({ organization: org, mode: 'live' })).balance;
const setWallet = balance => db.collection('hades-wallets').updateOne({ organization: org, mode: 'live' }, { $set: { balance } });
const lines = () => db.collection('hades-ledger').find({ organization: org, kind: 'knowledge' }).sort({ _id: 1 }).toArray();
const upload = async (name, text, token = T, base = K) => {
	const f = new FormData();
	f.append('files', new Blob([text], { type: 'text/plain' }), name);
	const x = await fetch(`${ROOT}${base}/files`, { method: 'POST', headers: { authorization: token }, body: f });
	return { status: x.status, body: await x.json() };
};
const settle = (path, what = d => d.knowledge) => until(async () => { const d = (await get(path)).body; return ['done', 'failed'].includes(what(d)?.status) && d; });

/* ---------------------------------------------------------------- packages */

r = await get(K);
const plan = r.body.plan;
ok('the overview names the plan with its credits, and what is left', r.status === 200 && plan?.credits > 0 && r.body.credits === plan.credits && r.body.ready === true && r.body.files === 0, JSON.stringify(r.body));

/* ------------------------------------------------------------------- files */

r = await upload('policy.txt', `Refund policy\n\nA refund takes 14 days. ${words('policy', 200)}\n`);
const file = r.body.runs?.[0];
ok('a file is taken in', r.status === 200 && !!file?._id, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
const F = `${K}/files/${file._id}`;
let d = await settle(F, x => x);
ok('…and read, for free', d?.status === 'done' && (await wallet()) === plan.credits * 1000, `${d?.status} ${d?.error}`);
r = await get(`${F}/knowledge/plan`);
ok('the plan has credits, no dollars and no model makers', r.status === 200 && r.body.models.length === 3 && r.body.models.every(m => m.credits.low > 0 && m.credits.high > m.credits.low && !m.usd) && !/claude [a-z]|usd|anthropic/i.test(JSON.stringify(r.body).replace(/"value":"[^"]+"/g, '')), JSON.stringify(r.body).slice(0, 500));
const low = r.body.models[0].credits.low;

await setWallet(1);
let before = writes;
r = await call('POST', `${F}/knowledge`, {}, T);
ok('too few credits: refused with how many it needs, nothing written', r.status === 402 && r.body.code === 'out_of_credits' && /at least/.test(r.body.message) && writes === before, `${r.status} ${r.body.message}`);
await setWallet(plan.credits * 1000);

mode = 'badkey';
r = await call('POST', `${F}/knowledge`, {}, T);
d = await settle(F);
ok('a build that fails takes nothing and says so without naming the AI', d?.knowledge.status === 'failed' && /no credits were taken/.test(d.knowledge.error) && !/anthropic|claude|config/i.test(d.knowledge.error) && (await wallet()) === plan.credits * 1000, `${d?.knowledge.status} ${d?.knowledge.error}`);
mode = 'ok';

wait = 700;
r = await call('POST', `${F}/knowledge`, {}, T);
ok('writing starts', r.status === 200 && r.body.knowledge?.status === 'queued', `${r.status} ${r.body.message || ''}`);
const during = (await get(K)).body;
ok('…what it needs is held meanwhile', during.credits === plan.credits && Math.abs(during.credits - during.free - low) < 0.01, `${during.credits} ${during.free} ${low}`);
r = await call('DELETE', F, null, T);
ok('…and its file can’t be deleted', r.status === 409, r.status);
d = await settle(F);
wait = 0;
let l = (await lines()).at(-1);
ok('writing takes the credits it used', d?.knowledge.status === 'done' && l && near(-l.amount, WROTE) && (await wallet()) === plan.credits * 1000 + l.amount, `${l?.amount} vs ${WROTE}`);
ok('…once, with its name and use on the line', (await lines()).length === 1 && l.note === 'policy.txt' && l.usage.input === WRITE.input_tokens && l.calls === 1, JSON.stringify(l).slice(0, 300));
ok('…and the file says what it took', near(d.knowledge.credits * 1000, -l.amount) && d.knowledge.usd === undefined && d.knowledge.modelName === 'Standard', JSON.stringify(d.knowledge).slice(0, 300));
r = await get(`${P}/hades/billing`);
ok('Billing lists it', r.body.use.history[0].knowledge === 1 && r.body.use.history[0].replies === 0, JSON.stringify(r.body.use.history[0]));

r = await get(`${F}/knowledge?check=1`);
const odd = r.body.entries[0];
ok('a number the file doesn’t have is marked to check', r.body.total === 1 && /987654/.test(odd.content), JSON.stringify(r.body).slice(0, 200));

/* -------------------------------------------------------------- the answers */

const key = await projectKey(me.project.publicSlug);
let sent = 0;
const say = async message => {
	const x = await fetch(`${ROOT}/public/api/chatbot/chat?apiKey=${key}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.2.0.${sent++}` }, body: JSON.stringify({ visitorId: `visitor-know-${sent}`, message }) });
	await x.json();
	return chats.at(-1);
};
let had = await wallet();
let c = await say('how long does a refund take?');
ok('Hades answers from the file, without the unchecked entry', /refund takes 14 days/.test(c.system) && !/987654/.test(c.system), c.system.slice(-300));
ok('…and chatting takes credits too', (await wallet()) < had, `${had} → ${await wallet()}`);
await call('PATCH', `${F}/knowledge/${odd._id}`, { checked: true }, T);
c = await say('and now?');
ok('once a person has checked it, he uses it', /987654/.test(c.system));
await call('PUT', `${F}/use`, { on: false }, T);
c = await say('and now?');
ok('switched off, he doesn’t use the file', !/refund takes 14 days/.test(c.system));
await call('PUT', `${F}/use`, { on: true }, T);

/* ---------------------------------------------------------------- websites */

r = await call('POST', `${K}/websites`, { url: 'http://127.0.0.1:5097/', robots: false }, T);
ok('a website is read', r.status === 200 && !!r.body._id, `${r.status} ${r.body.message || ''}`);
const W = `${K}/websites/${r.body._id}`;
d = await settle(W, x => x);
ok('…always by its robots.txt, whatever was asked', d?.status === 'done' && d.options?.robots === true, `${d?.status} ${JSON.stringify(d?.options)}`);
r = await call('POST', `${W}/knowledge`, {}, T);
ok('nothing selected: nothing to write', r.status >= 400 && r.status < 500, `${r.status} ${r.body.message}`);
r = await get(`${W}/contents?limit=100`);
const pages = r.body.items || [];
ok('its pages are listed to choose from', pages.length === 4, JSON.stringify(r.body).slice(0, 300));
r = await call('PUT', `${W}/picks`, { on: true }, T);
r = await get(`${W}/knowledge/plan`);
ok('the plan for them is in credits', r.status === 200 && r.body.models?.[0]?.credits.low > 0 && r.body.balance > 0, JSON.stringify(r.body).slice(0, 300));
had = await wallet();
r = await call('POST', `${W}/knowledge`, {}, T);
d = await settle(W);
l = (await lines()).at(-1);
ok('writing from the website takes credits', d?.knowledge.status === 'done' && (await lines()).length === 2 && (await wallet()) === had + l.amount && l.calls >= 1, `${d?.knowledge.status} ${d?.knowledge.error} ${l?.amount}`);
c = await say('what does a root canal cost?');
ok('Hades answers from the website too', /root canal costs 8000/.test(c.system) && /refund takes 14 days/.test(c.system));
had = await wallet();
before = (await lines()).length;
r = await call('POST', `${W}/knowledge`, {}, T);
ok('nothing changed: writing again takes nothing', (await sleep(500), (await wallet()) === had && (await lines()).length === before), `${r.status} ${r.body.message || r.body.knowledge?.status}`);

wait = 1500;
await call('POST', `${W}/knowledge`, { again: true }, T);
await sleep(300);
r = await call('POST', `${W}/knowledge/stop`, {}, T);
await sleep(2000);
wait = 0;
d = (await get(W)).body;
c = await say('root canal?');
ok('stopped: the knowledge from before stays', r.status === 200 && d.knowledge.status !== 'running' && /root canal costs 8000/.test(c.system), `${r.status} ${d.knowledge.status}`);

/* --------------------------------------------------- more than fits a reply */

const run = new ObjectId(W.split('/').pop());
const like = await db.collection('webknowledges').findOne({ run, live: true }) || await db.collection('web-knowledge').findOne({ run, live: true });
const col = (await db.collection('webknowledges').findOne({ run })) ? 'webknowledges' : 'web-knowledge';
await db.collection(col).insertMany(Array.from({ length: 400 }, (_, i) => ({ ...like, _id: new ObjectId(), title: `Filler ${i}`, content: words(`f${i}`, 60), check: [], order: 1000 + i })));
await db.collection(col).insertOne({ ...like, _id: new ObjectId(), title: 'Who leads', content: 'Dr Zebunnesa has led the clinic since it opened.', check: [], order: 5000 });
await call('PUT', `${W}/use`, { on: true }, T);
had = await wallet();
c = await say('who is in charge?');
ok('too much to send whole: the matching entries go, apart from the cached part', searches === 1 && c.parts === 2 && /has led the clinic/.test(c.system) && c.system.length < 150_000, `${searches} ${c.parts} ${c.system.length}`);
await db.collection(col).deleteMany({ run, title: /^(Filler|Who leads)/ });
const reply = (await db.collection('hades-ledger').find({ organization: org, kind: 'reply' }).sort({ _id: -1 }).limit(1).toArray())[0];
ok('…and looking it up is paid with the reply', reply.calls === 2 && (await wallet()) === had + reply.amount, `${reply.calls}`);

/* ------------------------------------------------------------- other people */

const theirs = await Promise.all([
	call('GET', `${OK}/files/${file._id}`, null, them.token),
	call('GET', `${OK}/files/${file._id}/knowledge`, null, them.token),
	call('DELETE', `${OK}/files/${file._id}`, null, them.token),
	call('PUT', `${OK}/files/${file._id}/use`, { on: false }, them.token),
	call('GET', `${OK}/websites/${run}`, null, them.token),
	call('POST', `${OK}/websites/${run}/knowledge`, {}, them.token),
]);
ok('another Hades can’t see or touch them', theirs.every(x => x.status === 404), theirs.map(x => x.status).join());
const out = await Promise.all([call('GET', `${K}/files`, null, them.token), call('GET', K), call('GET', `/admin/api/doc-extraction/${file._id}`, null, A), call('GET', `/admin/api/doc-extraction/${file._id}`, null, T), call('GET', '/admin/api/doc-extraction', null, T), call('GET', '/admin/api/web-extraction', null, T)]);
ok('nor another organization, nobody signed in, or the super admin’s page', out.every(x => x.status >= 401 && x.status <= 404), out.map(x => x.status).join());
r = await call('GET', '/admin/api/doc-extraction', null, A);
ok('the super admin’s own list has none of them', r.status === 200 && !JSON.stringify(r.body).includes(file._id), r.status);
r = await get(`${W}/chat`);
ok('the super admin’s test chat isn’t open to projects', r.status === 404, r.status);

/* ---------------------------------------------------------------- deleting */

r = await call('DELETE', F, null, T);
c = await say('refund?');
ok('a deleted file is forgotten', r.status === 200 && !/refund takes 14 days/.test(c.system), r.status);
const mine = { project: new ObjectId(String(me.project._id)) };
const names = (await db.listCollections().toArray()).map(x => x.name).filter(x => /extraction/i.test(x));
const left = async () => (await Promise.all(names.map(async x => await db.collection(x).countDocuments(mine)))).reduce((a, b) => a + b, 0) + (await db.collection(col).countDocuments({ run }));
const was = await left();
r = await call('DELETE', `/tenant/api/projects/${me.project._id}?force=1`, null, T);
await until(async () => (await left()) === 0, 40);
ok('deleting the project deletes its websites and what was written', was > 0 && (await left()) === 0, `${r.status} ${r.body?.message || ''} ${was} → ${await left()}`);

await mongo.close();
site.close();
claude.close();
site.closeAllConnections();
claude.closeAllConnections();
done();
