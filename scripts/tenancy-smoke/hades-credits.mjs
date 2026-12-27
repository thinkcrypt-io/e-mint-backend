// Hades AI paid in credits (docs/hades-panel HD-23): the trial's credits, what a reply, the demo chat and a website
// analysis take, what costs nothing, running out with and without anything to buy, being told once, and buying more.
// This script stands in for Anthropic and Polar: start the server with ANTHROPIC_BASE_URL=http://127.0.0.1:5099,
// HADES_POLAR_API=http://127.0.0.1:5098, HADES_FRONTEND_URL=https://hades.test and any SECRET_ENCRYPTION_KEY of 32+
// characters. Never against the real API: it saves a made-up key. The analysis reads hades.tcrypt.site (internet).
import crypto from 'crypto';
import http from 'http';
import { call, ok, done, ROOT, projectKey } from './lib.mjs';

const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
/** The website it reads (internet). */
const SITE = process.env.SMOKE_SITE || 'https://hades.tcrypt.site';
const stamp = Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, tries = 40, ms = 100) => {
	for (let i = 0; i < tries; i++) {
		const v = await fn();
		if (v) return v;
		await sleep(ms);
	}
	return null;
};

/* ----------------------------------------------------------- the stand-ins */

const serve = (port, answer) =>
	new Promise(resolve => {
		const s = http.createServer((req, res) => {
			let raw = '';
			req.on('data', d => (raw += d));
			req.on('end', () => {
				const [status, json] = answer(req.method, new URL(req.url, 'http://x').pathname, raw ? JSON.parse(raw) : null);
				res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
			});
		});
		s.listen(port, '127.0.0.1', () => resolve(s));
	});

const USUAL = { input_tokens: 500, cache_read_input_tokens: 8000, cache_creation_input_tokens: 0, output_tokens: 300 };
const LONG = { input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 120000, output_tokens: 100 };
let asked = 0;
const says = (text, usage = USUAL, stop_reason = 'end_turn', extra = []) => [200, { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [...extra, ...(text ? [{ type: 'text', text }] : [])], stop_reason, usage }];
const claude = await serve(5099, (method, path, b) => {
	asked += 1;
	const last = b.messages.at(-1).content;
	if (Array.isArray(last)) return says('stub: saved, thank you');
	if (last.length > 200) return says('- stub notes about the website');
	if (/break/.test(last)) return [400, { type: 'error', error: { type: 'invalid_request_error', message: 'made to fail' } }];
	if (/refuse/.test(last)) return says('', USUAL, 'refusal');
	if (/my phone/.test(last)) return says('', LONG, 'tool_use', [{ type: 'tool_use', id: 'tu_1', name: 'save_lead', input: { phone: '01700000000' } }]);
	return says('stub answer');
});
const secret = `whsec_${crypto.randomBytes(24).toString('base64')}`;
let n = 0;
const polar = await serve(5098, (method, path) => {
	const at = `${method} ${path}`;
	const id = `${stamp.toString(36)}${++n}`;
	if (at === 'GET /v1/organizations/') return [200, { items: [{ id: 'org-1', name: 'Hades shop' }] }];
	if (at === 'POST /v1/webhooks/endpoints') return [201, { id: `wh${id}`, secret }];
	if (at === 'POST /v1/products/') return [201, { id: crypto.randomUUID() }];
	if (at === 'POST /v1/checkouts/') return [201, { id: `co_${id}`, url: `https://polar.sh/checkout/co_${id}` }];
	if (method === 'GET') return [200, { items: [] }];
	return [404, {}];
});
const paid = checkout => {
	const raw = JSON.stringify({ type: 'order.paid', timestamp: new Date().toISOString(), data: { id: `ord_${stamp}${++n}`, status: 'paid', paid: true, checkout_id: checkout, customer_id: 'cus_1', net_amount: 1000, refunded_amount: 0, currency: 'usd', created_at: new Date().toISOString() } });
	const id = `msg_${stamp}${++n}`;
	const ts = String(Math.floor(Date.now() / 1000));
	const sig = crypto.createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${ts}.${raw}`).digest('base64');
	return fetch(`${ROOT}/public/payments/hades/polar/live`, { method: 'POST', headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` }, body: raw });
};

const { MongoClient } = await import('../../node_modules/mongodb/lib/index.js');
const mongo = await new MongoClient(MONGO).connect();
const db = mongo.db();

/* ------------------------------------------------------------- the set-up */

const A = (await call('POST', '/admin/api/auth/login', { email: 'admin@example.com', password: 'tenancy-dev-pass-1' })).body?.token;
const PAY = '/admin/api/hades-payments';
await call('DELETE', `${PAY}/polar/live`, null, A);
await call('PUT', PAY, { gateway: 'none', polar: { mode: 'sandbox' } }, A);
let r = await call('PUT', '/admin/api/hades-ai', { provider: 'anthropic', ai: 'anthropic', apiKey: 'sk-ant-made-up-0001', model: 'claude-haiku-5-5', dailyCap: 5000 }, A);
ok('Hades AI answers with a priced model', r.status === 200 && r.body.answering === 'anthropic', r.status);
const pricing = (await call('GET', '/admin/api/hades-pricing', null, A)).body;
const plansOf = plans => call('PUT', '/admin/api/hades-pricing/plans', { plans, packs: pricing.packs, creditExpiryMonths: pricing.creditExpiryMonths }, A);
await plansOf([{ slug: 'smoke-trial', name: 'Smoke trial', period: 'trial', trialDays: 7, includedCredits: 100, active: true }, ...pricing.plans.filter(p => p.period !== 'trial')]);
// Worked out here again, not by the server's own code: US$ → credits, a call over 100K tokens at the long price.
const factor = ((1 + pricing.vatRate) * (1 + pricing.overheadRate) * pricing.markup) / (1 - pricing.gatewayRate) / pricing.creditUsd;
const usd = u => (u === LONG ? (1000 * 0.5 + 120000 * 0.625 + 100 * 2.5) / 1e6 : (500 * 0.1 + 8000 * 0.01 + 300 * 0.5) / 1e6);
const milli = (...calls) => Math.ceil(calls.reduce((s, u) => s + usd(u), 0) * factor * 1000 - 1e-6);
const ONE = milli(USUAL);

const signUp = async (who, email) => (await call('POST', '/tenant/api/auth/register', { name: who, email, password: 'tenant-pass-123', organization: `${who} ${stamp}`, country: 'BD', product: 'hades' })).body;
const { token: T, project } = await signUp('Credit Dental', `credit${stamp}@example.com`);
const P = `/tenant/api/p/${project._id}`;
const org = (await db.collection('tenantprojects').findOne({ publicSlug: project.publicSlug })).organization;
await call('PUT', `${P}/chatbot`, { name: 'Hades', live: true, dailyLimit: 5000, fallback: 'We will get back to you.' }, T);
const key = await projectKey(project.publicSlug);
let sent = 0;
/** Each from its own address: a visitor's chat is limited to 20 messages a minute. Anything but a 200 stops the script. */
const say = async (message, visitorId = 'visitor-credit-1') => {
	const x = await fetch(`${ROOT}/public/api/chatbot/chat?apiKey=${key}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.${sent >> 8}.${sent++ & 255}` }, body: JSON.stringify({ visitorId, message }) });
	if (x.status !== 200) throw new Error(`chat: ${x.status} ${await x.text()}`);
	return (await x.json()).reply;
};
const wallet = () => db.collection('hades-wallets').findOne({ organization: org, mode: 'live' });
const setWallet = set => db.collection('hades-wallets').updateOne({ organization: org, mode: 'live' }, { $set: set });
const lines = kind => db.collection('hades-ledger').find({ organization: org, kind }).sort({ _id: 1 }).toArray();
const bill = async () => (await call('GET', `${P}/hades/billing?tz=Asia/Dhaka`, null, T)).body;
const trial = 100_000;

/* ------------------------------------------------- charged by what it used */

let b = await bill();
ok('a new Hades starts with the trial’s credits', b.credits * 1000 === trial && b.use.history[0]?.kind === 'trial', `${b.credits}`);
await Promise.all([bill(), bill(), bill()]);
ok('…given once', (await lines('trial')).length === 1);

ok('a customer gets an answer', /stub/.test(await say('hello')));
let w = await wallet();
ok('…and it takes what the AI used', w.balance === trial - ONE, `${trial} → ${w.balance}, one reply ${ONE}`);
let l = (await lines('reply'))[0];
ok('the line explains itself: chat, model, tokens, cost, pricing version', !!l.conversation && String(l.project) === String(project._id) && l.model === 'claude-haiku-5-5' && l.usage.cacheRead === 8000 && l.usage.output === 300 && Math.abs(l.apiCostUsd - usd(USUAL)) < 1e-9 && l.pricingVersion === pricing.version && l.price === ONE, JSON.stringify(l));
ok('…and the payments’ memory stays free of replies', !w.applied.some(k => k.startsWith('reply:')), w.applied.join());

await say('call me on my phone', 'visitor-credit-2');
l = (await lines('reply'))[1];
ok('a reply that saves a lead makes two calls: both charged, only the long one at the long price', l.calls === 2 && -l.amount === milli(LONG, USUAL), `${-l.amount} vs ${milli(LONG, USUAL)}`);

w = await wallet();
ok('the AI fails: the fallback line', (await say('please break')) === 'We will get back to you.');
ok('…or won’t answer: the fallback line', (await say('please refuse')) === 'We will get back to you.');
ok('…and neither takes anything', (await wallet()).balance === w.balance && (await lines('reply')).length === 2);

r = await call('POST', `${P}/chatbot/try`, { messages: [{ role: 'user', text: 'hi' }] }, T);
ok('the demo chat takes credits too', r.status === 200 && (await wallet()).balance === w.balance - ONE && (await lines('reply'))[2].note === 'demo chat', `${r.status}`);

w = await wallet();
await Promise.all(Array.from({ length: 12 }, (_, i) => say('hello', `visitor-many-${i}`)));
ok('twelve customers at once: twelve charges, none lost', (await wallet()).balance === w.balance - 12 * ONE, `${w.balance} → ${(await wallet()).balance}`);
const all = await db.collection('hades-ledger').aggregate([{ $match: { organization: org, mode: 'live' } }, { $group: { _id: null, sum: { $sum: '$amount' } } }]).toArray();
ok('the ledger adds up to the balance', all[0].sum === (await wallet()).balance, `${all[0].sum}`);
b = await bill();
ok('Billing shows the day in one row, and how long the credits last', b.use.history[0].kind === 'used' && b.use.history[0].replies === 15 && b.use.repliesLeft > 0 && b.use.daysLeft !== null, JSON.stringify(b.use).slice(0, 220));

/* ------------------------------------------------------------ own AI key */

await call('PUT', `${P}/chatbot`, { provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'sk-ant-their-own-0001' }, T);
w = await wallet();
ok('on the owner’s own key it answers', /stub/.test(await say('hello')));
ok('…and takes no credits', (await wallet()).balance === w.balance && (await lines('reply')).length === 15);
await call('PUT', `${P}/chatbot`, { provider: 'hades' }, T);

/* ------------------------------------------ nothing to buy: never cut off */

await setWallet({ balance: 40 });
ok('the last credits, nothing for sale: it answers', /stub/.test(await say('hello')));
l = (await lines('reply')).at(-1);
ok('…takes what is left and no more', (await wallet()).balance === 0 && l.amount === -40 && l.price === ONE, `${l.amount} of ${l.price}`);
ok('at zero it still answers', /stub/.test(await say('hello')) && (await wallet()).balance === 0);

/* --------------------------------------------------- for sale: out is out */

r = await call('PUT', `${PAY}/polar/live`, { apiKey: 'polar_oat_live_made_up_7' }, A);
r = await call('PUT', PAY, { gateway: 'polar', polar: { mode: 'live' } }, A);
ok('credits go on sale', r.body?.selling === true, JSON.stringify(r.body).slice(0, 120));
let before = asked;
ok('out of credits: the fallback line', (await say('hello')) === 'We will get back to you.');
ok('…without asking the AI', asked === before);
r = await call('POST', `${P}/chatbot/try`, { messages: [{ role: 'user', text: 'hi' }] }, T);
ok('the demo chat says why', r.status === 402 && r.body.code === 'out_of_credits' && /Billing/.test(r.body.message), `${r.status} ${r.body?.message}`);
await call('PUT', `${P}/hades/business`, { name: 'Hades', website: SITE, pages: 20 }, T);
r = await call('PUT', `${P}/hades/site-mode`, { mode: 'analysis' }, T);
ok('a website analysis doesn’t start', r.status === 402 && r.body.code === 'out_of_credits' && (await call('GET', `${P}/hades`, null, T)).body.siteMode === 'pages', `${r.status} ${r.body?.message}`);
const ObjectId = org.constructor;
const told = type => db.collection('tenantnotifications').find({ project: new ObjectId(String(project._id)), type }).toArray();
await until(async () => (await told('hades-credits-empty')).length);
await say('hello');
await sleep(300);
let t = await told('hades-credits-empty');
ok('the owner is told once, with the way to Billing', t.length === 1 && t[0].href === `/${project.publicSlug}/billing`, `${t.length} ${t[0]?.href}`);

const buy = async () => {
	const c = await call('POST', `${P}/hades/billing/checkout`, { kind: 'pack', credits: 1000, priceUsd: 10 }, T);
	return paid(c.body?.url?.split('/').pop());
};
await setWallet({ balance: 10 });
ok('a little left: the reply is finished', /stub/.test(await say('hello')));
ok('…and may go below zero', (await wallet()).balance === 10 - ONE, `${(await wallet()).balance}`);
ok('…once', !/stub/.test(await say('hello')));
await buy();
ok('new credits pay that off first', (await wallet()).balance === 1_000_000 + 10 - ONE, `${(await wallet()).balance}`);
ok('…and it answers again', /stub/.test(await say('hello')));

await setWallet({ balance: 200_000 + ONE });
await say('hello');
await until(async () => (await told('hades-credits-low')).length);
await say('hello');
await sleep(300);
t = await told('hades-credits-low');
ok('a fifth of the last top-up left: told once', t.length === 1 && /199|200/.test(t[0].message), `${t.length} ${t[0]?.message}`);

/* ------------------------------------------------------ website analysis */

await setWallet({ balance: 100 });
r = await call('POST', `${P}/hades/site-estimate`, {}, T);
ok('the estimate says when the credits don’t cover it', r.body?.estimate?.credits && /at least/.test(r.body.estimate.problem) && r.body.estimate.balance === 0.1, `${r.status} ${r.body?.estimate?.problem || r.body?.message}`);
before = asked;
const settled = () => until(async () => { const a = (await call('GET', `${P}/hades`, null, T)).body?.siteAnalysis; return a?.status !== 'running' && a; }, 60, 500);
await call('PUT', `${P}/hades/site-mode`, { mode: 'analysis' }, T);
let a = await settled();
ok('…and one started anyway stops before the AI reads anything', a?.status === 'failed' && /at least/.test(a.error) && asked === before && (await wallet()).balance === 100, a?.error);
await setWallet({ balance: 500_000 });
await call('PUT', `${P}/hades/site-mode`, { mode: 'analysis' }, T);
a = await settled();
await until(async () => (await lines('analysis')).length);
l = (await lines('analysis'))[0];
ok('with enough, it runs and takes what it used, once', a?.status === 'done' && l?.amount < 0 && -l.amount === l.price && (await wallet()).balance === 500_000 + l.amount && l.note === SITE, `${a?.status} ${a?.error} ${l?.amount} for ${l?.calls} call(s)`);

/* ------------------------------------------------------- others, prices */

const O = await signUp('Other Dental', `creditother${stamp}@example.com`);
const o = (await call('GET', `/tenant/api/p/${O.project._id}/hades/billing`, null, O.token)).body;
ok('another organization has its own credits', o.credits * 1000 === trial && o.use.usedLast7Days === 0);

await call('POST', `${P}/people/invitations`, { email: `creditother${stamp}@example.com`, role: 'member' }, T);
await db.collection('tenantusers').updateOne({ email: `creditother${stamp}@example.com` }, { $set: { emailVerified: true } });
const invitation = (await call('GET', '/tenant/api/invitations/for-me', null, O.token)).body.doc?.[0];
r = await call('POST', `/tenant/api/invitations/for-me/${invitation?._id}/accept`, null, O.token);
const M = r.body?.token;
const seen = await call('GET', '/tenant/api/projects', null, M);
const refused = await call('GET', `${P}/hades/billing`, null, M);
const bought = await call('POST', `${P}/hades/billing/checkout`, { kind: 'pack', credits: 1000, priceUsd: 10 }, M);
ok('a Member who joins the project opens it, but not its billing', r.status === 200 && JSON.stringify(seen.body).includes(project._id) && refused.status === 403 && bought.status === 403, `${r.status} ${seen.status} ${refused.status} ${bought.status}`);

r = await call('PUT', '/admin/api/hades-ai', { provider: 'openai', ai: 'openai', model: 'gpt-no-price' }, A);
ok('Hades AI can’t be put on a model without a price', r.status === 400 && /Token pricing/.test(r.body.message), `${r.status} ${r.body?.message}`);
const { vatRate, overheadRate, gatewayRate, markup, creditUsd, creditBdt, models } = pricing;
r = await call('PUT', '/admin/api/hades-pricing/tokens', { vatRate, overheadRate, gatewayRate, markup, creditUsd, creditBdt, models: models.filter(m => m.model !== 'claude-haiku-5-5') }, A);
ok('…nor its price taken away', r.status === 400 && /claude-haiku-5-5/.test(r.body.message), `${r.status} ${r.body?.message}`);

await call('DELETE', `${PAY}/polar/live`, null, A);
await call('PUT', PAY, { gateway: 'none', polar: { mode: 'sandbox' } }, A);
await call('PUT', '/admin/api/hades-ai', { dailyCap: 500, provider: 'anthropic' }, A);
await plansOf(pricing.plans);
await mongo.close();
claude.close();
polar.close();
done();
