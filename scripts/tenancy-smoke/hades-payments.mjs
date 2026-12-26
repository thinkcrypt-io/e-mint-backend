// Hades's own payments (docs/hades-panel HD-24): the super admin picks Polar or Paddle, sandbox or live, and pastes a
// key; a Hades customer buys credits and plans; webhooks, refunds, renewals and cancelling. Polar and Paddle are stood
// in for by this script: start the server with HADES_POLAR_API and HADES_PADDLE_API at STUB (http://127.0.0.1:5098),
// HADES_FRONTEND_URL=https://hades.test and any SECRET_ENCRYPTION_KEY of 32+ characters. Checkouts are limited to 20 in
// 10 minutes: restart the server between runs.
import crypto from 'crypto';
import http from 'http';
import { call, ok, done, ROOT } from './lib.mjs';

const PORT = Number(new URL(process.env.STUB || 'http://127.0.0.1:5098').port);
const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const stamp = Date.now();
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
const DAY = 24 * 3600 * 1000;

/* ------------------------------------------------------------- the stand-in */

const log = [];
const polar = { hooks: [], products: [], orders: [], secret: `whsec_${crypto.randomBytes(24).toString('base64')}` };
const paddle = { hooks: [], defaultUrl: null, tx: {}, secret: `pdl_ntfset_${crypto.randomBytes(16).toString('hex')}`, permissions: null };
const PADDLE_ALL = ['transaction', 'notification_setting', 'client_token', 'checkout_settings', 'customer_portal_session'].flatMap(p => [`${p}.write`, `${p}.read`]).concat('checkout_domain.read');
let made = 0;
// Unlike any earlier run's on the same database, as a gateway's are.
const uid = () => `${stamp.toString(36)}${String(++made).padStart(4, '0')}`;

const answer = (method, path, q, key, b) => {
	const isPolar = path.startsWith('/v1/');
	if (/wrong/.test(key)) return [401, isPolar ? { error: 'invalid_token', error_description: 'bad' } : { error: { code: 'invalid_token', detail: 'bad' } }];
	const at = `${method} ${path}`;
	if (at === 'GET /v1/organizations/') return [200, { items: [{ id: /other/.test(key) ? 'org-2' : 'org-1', name: /other/.test(key) ? 'Other shop' : 'Hades shop' }] }];
	if (at === 'GET /v1/products/' || at === 'GET /v1/checkouts/') return /noscope/.test(key) ? [403, { error: 'insufficient_scope' }] : [200, { items: [] }];
	if (at === 'GET /v1/orders/') return [200, { items: polar.orders.filter(o => !q.get('checkout_id') || o.checkout_id === q.get('checkout_id')) }];
	if (at === 'GET /v1/webhooks/endpoints') return [200, { items: polar.hooks }];
	if (at === 'POST /v1/webhooks/endpoints') return polar.hooks.push({ id: `wh${uid()}`, url: b.url, secret: polar.secret }), [201, polar.hooks.at(-1)];
	if (method === 'PATCH' && path.startsWith('/v1/webhooks/endpoints/')) return [200, polar.hooks.find(h => path.endsWith(h.id))];
	if (at === 'POST /v1/products/') return polar.products.push({ id: crypto.randomUUID(), ...b }), [201, polar.products.at(-1)];
	if (at === 'POST /v1/checkouts/') {
		if (/nomail/.test(b.customer_email)) return [422, { detail: [{ loc: ['body', 'customer_email'], msg: 'domain takes no mail' }] }];
		const id = `co_${uid()}`;
		return [201, { id, url: `https://sandbox.polar.sh/checkout/${id}` }];
	}
	if (at === 'POST /v1/customer-sessions/') return [201, { customer_portal_url: `https://polar.sh/portal/${b.customer_id}` }];
	if (at === 'GET /') return [200, { data: { caller: { account: { id: 'act_1', name: 'Hades Paddle' }, permissions: paddle.permissions || PADDLE_ALL } } }];
	if (at === 'GET /notification-settings') return [200, { data: paddle.hooks }];
	if (at === 'POST /notification-settings') return paddle.hooks.push({ id: `ntfset_${uid()}`, type: 'url', destination: b.destination, endpoint_secret_key: paddle.secret }), [201, { data: paddle.hooks.at(-1) }];
	if (method === 'PATCH' && path.startsWith('/notification-settings/')) return [200, { data: paddle.hooks.find(h => path.endsWith(h.id)) }];
	if (at === 'POST /client-tokens') return [201, { data: { token: 'test_made_for_the_page' } }];
	if (at === 'GET /checkout-domains') return [200, { data: [{ domain: q.get('domain'), status: 'pending' }] }];
	if (at === 'GET /settings/checkout-url') return [200, { data: { default_url: paddle.defaultUrl } }];
	if (at === 'PATCH /settings/checkout-url') return (paddle.defaultUrl = b.default_url), [200, { data: { default_url: b.default_url } }];
	if (at === 'POST /transactions') {
		const id = `txn_${uid()}`;
		paddle.tx[id] = { id, status: 'ready', currency_code: 'USD', items: b.items, custom_data: b.custom_data, checkout: { url: `${b.checkout.url}?_ptxn=${id}` } };
		return [201, { data: paddle.tx[id] }];
	}
	if (method === 'GET' && path.startsWith('/transactions/')) return [200, { data: paddle.tx[path.split('/')[2]] }];
	if (/^\/customers\/.+\/portal-sessions$/.test(path)) return [201, { data: { urls: { general: { overview: `https://paddle.test/portal/${path.split('/')[2]}` } } } }];
	return [404, { error: { detail: `no stand-in for ${at}` } }];
};
const stub = http.createServer((req, res) => {
	let raw = '';
	req.on('data', d => (raw += d));
	req.on('end', () => {
		const u = new URL(req.url, 'http://x');
		const body = raw ? JSON.parse(raw) : null;
		log.push({ at: `${req.method} ${u.pathname}`, body, headers: req.headers });
		const [status, json] = answer(req.method, u.pathname, u.searchParams, req.headers.authorization || '', body);
		res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
	});
});
await new Promise(r => stub.listen(PORT, '127.0.0.1', r));
const last = at => log.filter(l => l.at === at).at(-1);
const count = at => log.filter(l => l.at === at).length;

/* ------------------------------------------------------------- their webhooks */

const post = (path, raw, headers) => fetch(`${ROOT}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));
const polarSays = (type, data, { mode = 'sandbox', secret = polar.secret, age = 0, at = iso() } = {}) => {
	const raw = JSON.stringify({ type, timestamp: at, data });
	const id = `msg_${uid()}`;
	const ts = String(Math.floor(Date.now() / 1000) - age);
	const sig = crypto.createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${raw}`).digest('base64');
	return post(`/public/payments/hades/polar/${mode}`, raw, { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` });
};
const paddleSays = (event_type, data, { mode = 'sandbox', secret = paddle.secret, at = iso() } = {}) => {
	const raw = JSON.stringify({ event_type, occurred_at: at, data });
	const ts = String(Math.floor(Date.now() / 1000));
	return post(`/public/payments/hades/paddle/${mode}`, raw, { 'paddle-signature': `ts=${ts};h1=${crypto.createHmac('sha256', secret).update(`${ts}:${raw}`).digest('hex')}` });
};
const polarOrder = (checkout, extra = {}) => ({ id: `ord_${uid()}`, status: 'paid', paid: true, checkout_id: checkout, customer_id: 'cus_polar', net_amount: 1000, refunded_amount: 0, currency: 'usd', created_at: iso(), ...extra });

/* ------------------------------------------------------------- the super admin */

const S = '/admin/api/hades-payments';
const A = (await call('POST', '/admin/api/auth/login', { email: 'admin@example.com', password: 'tenancy-dev-pass-1' })).body?.token;
let r = await call('GET', S);
ok('the settings need a super admin', r.status === 401, r.status);
for (const [g, m] of [['polar', 'sandbox'], ['polar', 'live'], ['paddle', 'sandbox'], ['paddle', 'live']]) await call('DELETE', `${S}/${g}/${m}`, null, A);
r = await call('PUT', S, { gateway: 'none', polar: { mode: 'sandbox' }, paddle: { mode: 'sandbox' } }, A);
ok('nothing chosen: nothing is sold', r.status === 200 && r.body.gateway === 'none' && r.body.selling === false, JSON.stringify(r.body).slice(0, 80));

r = await call('POST', '/tenant/api/auth/register', { name: 'Pay Tester', email: `pay${stamp}@example.com`, password: 'tenant-pass-123', organization: `Pay Dental ${stamp}`, country: 'BD', product: 'hades' });
const T = r.body?.token;
const project = r.body?.project;
const B = `/tenant/api/p/${project?._id}/hades/billing`;
// `credits` here = what this gateway's mode bought: test credits in the sandbox, the live wallet's past the trial's.
const TRIAL = (await call('GET', '/admin/api/hades-pricing', null, A)).body.plans.find(p => p.period === 'trial')?.includedCredits || 0;
const billing = async () => {
	const { body: b } = await call('GET', B, null, T);
	return { ...b, credits: b.testCredits ?? b.credits - TRIAL };
};
r = await call('GET', B, null, T);
ok('the customer sees no gateway, the trial’s credits, the packs and no trial', r.status === 200 && r.body.gateway === null && r.body.credits === TRIAL && r.body.packs.length > 0 && !r.body.plans.some(p => p.period === 'trial'), `${r.status} ${JSON.stringify(r.body).slice(0, 80)}`);
const buy = (want, token = T) => call('POST', `${B}/checkout`, want, token);
r = await buy({ kind: 'pack', credits: 1000, priceUsd: 10 });
ok('…and can’t buy', r.status === 409 && r.body.code === 'not_selling', `${r.status} ${r.body?.code}`);

r = await call('PUT', S, { gateway: 'polar' }, A);
ok('Polar chosen without a key still sells nothing', r.body.gateway === 'polar' && r.body.selling === false);
r = await call('PUT', `${S}/polar/sandbox`, { apiKey: 'polar_oat_wrong' }, A);
ok('a wrong key is refused in words, as a 400', r.status === 400 && /refused/.test(r.body.message), `${r.status} ${r.body?.message}`);
r = await call('GET', S, null, A);
ok('…and not kept', r.body.gateways.polar.sandbox.hasKey === false);
r = await call('PUT', `${S}/polar/sandbox`, { apiKey: 'polar_oat_made_up_1234' }, A);
const P = r.body?.gateways?.polar?.sandbox;
ok('a good key connects: account, webhook, ready', r.status === 200 && P.ready && P.accountName === 'Hades shop' && P.apiKeyLast4 === '1234' && P.problems.length === 0 && r.body.selling, JSON.stringify(P));
ok('no key or secret comes back', !JSON.stringify(r.body).includes('made_up') && !JSON.stringify(r.body).includes(polar.secret));
ok('the webhook is made for the address shown', last('POST /v1/webhooks/endpoints')?.body.url === P.webhookUrl && /\/public\/payments\/hades\/polar\/sandbox$/.test(P.webhookUrl), P.webhookUrl);
r = await call('PUT', `${S}/polar/sandbox`, {}, A);
ok('checking again keeps one webhook', r.status === 200 && polar.hooks.length === 1 && r.body.gateways.polar.sandbox.ready);
r = await call('PUT', `${S}/polar/live`, { apiKey: 'polar_oat_noscope_9' }, A);
ok('a key missing scopes says which', r.body?.gateways?.polar?.live?.problems?.some(p => /products:write/.test(p)), JSON.stringify(r.body?.gateways?.polar?.live?.problems));

const { MongoClient } = await import('../../node_modules/mongodb/lib/index.js');
const mongo = await new MongoClient(MONGO).connect();
const db = mongo.db();
const raw = JSON.stringify(await db.collection('hades-payments').findOne({}));
ok('keys are sealed in the database', !raw.includes('made_up') && !raw.includes(polar.secret));

/* ------------------------------------------------------------- Polar: packs */

r = await buy({ kind: 'pack', credits: 1000, priceUsd: 9 });
ok('another price than the one on sale is refused', r.status === 409 && r.body.code === 'price_changed', `${r.status} ${r.body?.code}`);
r = await buy({ kind: 'pack', credits: 777, priceUsd: 1 });
ok('a pack that isn’t sold is refused', r.status === 404, r.status);
r = await buy({ kind: 'pack', credits: 1000, priceUsd: 10 });
const first = r.body;
let sent = last('POST /v1/checkouts/')?.body;
const session = first?.url?.split('/').pop();
ok('a checkout opens at Polar', r.status === 200 && /^https:\/\/sandbox\.polar\.sh\/checkout\//.test(first.url), JSON.stringify(r.body));
ok('…at the server’s price, back to the billing page', Object.values(sent.prices)[0][0].price_amount === 1000 && sent.success_url === `https://hades.test/${project.publicSlug}/billing?paid=${first.ref}` && sent.metadata.ref === first.ref, sent.success_url);
r = await call('GET', `${B}/purchases/${first.ref}`, null, T);
ok('coming back unpaid: still pending', r.body?.purchase?.status === 'pending' && (await billing()).credits === 0);

const order = polarOrder(session);
r = await polarSays('order.paid', order, { secret: `whsec_${Buffer.from('forged-forged-forged').toString('base64')}` });
ok('a forged webhook is refused', r.status === 403, r.status);
r = await polarSays('order.paid', order, { age: 3600 });
ok('…and an hour-old one', r.status === 403, r.status);
r = await polarSays('order.paid', order, { mode: 'live' });
ok('…and a sandbox one sent to the live address gives nothing', (await billing()).credits === 0, `${r.status} ${JSON.stringify(r.body)}`);
const all = await Promise.all([1, 2, 3, 4, 5].map(() => polarSays('order.paid', order)));
ok('five webhooks at once for one payment', all.every(x => x.status === 200), all.map(x => x.status).join());
await polarSays('order.paid', order);
let b = await billing();
ok('…give the credits once', b.credits === 1000, b.credits);
ok('…and the purchase shows paid', b.purchases[0].status === 'paid' && b.purchases[0].payments === 1, JSON.stringify(b.purchases[0]));

r = await buy({ kind: 'pack', credits: 5000, priceUsd: 45 });
const second = polarOrder(r.body.url.split('/').pop(), { net_amount: 4500 });
polar.orders.push(second);
r = await call('GET', `${B}/purchases/${r.body.ref}`, null, T);
b = await billing();
ok('coming back before the webhook: Polar is asked, and the credits are there', r.body.purchase.status === 'paid' && b.credits === 6000, `${r.body.purchase.status} ${b.credits}`);
await polarSays('order.paid', second);
ok('…the webhook after it adds nothing', (await billing()).credits === 6000);
ok('one product per pack, reused', (await buy({ kind: 'pack', credits: 1000, priceUsd: 10 })).status === 200 && polar.products.length === 2, polar.products.length);

await polarSays('order.refunded', { ...second, status: 'partially_refunded', refunded_amount: 900 });
await polarSays('order.refunded', { ...second, status: 'partially_refunded', refunded_amount: 900 });
ok('a fifth refunded takes a fifth of the credits, once', (await billing()).credits === 5000, (await billing()).credits);
await polarSays('order.refunded', { ...second, status: 'refunded', refunded_amount: 4500 });
b = await billing();
ok('refunded in full: the rest too', b.credits === 1000 && b.purchases.find(p => p.credits === 5000).status === 'refunded', b.credits);
r = await polarSays('order.paid', polarOrder('co_someone_elses'));
ok('a sale that isn’t ours is taken and ignored', r.status === 200 && r.body.result === 'unknown', JSON.stringify(r.body));

/* ------------------------------------------------------------- plans */

const before = (await call('GET', '/admin/api/hades-pricing', null, A)).body;
const plan = (slug, name, period, priceUsd, includedCredits) => ({ slug, name, tagline: '', period, priceUsd, priceBdt: 0, trialDays: 0, agents: 2, websites: 2, seats: 3, includedCredits, features: [], active: true });
r = await call('PUT', '/admin/api/hades-pricing/plans', { plans: [plan('monthly', 'Monthly', 'month', 29, 300), plan('yearly', 'Yearly', 'year', 290, 100), plan('life', 'Life', 'once', 199, 0)], packs: before.packs, creditExpiryMonths: 12 }, A);
ok('(plans set up)', r.status === 200, r.body?.message);

r = await buy({ kind: 'plan', slug: 'monthly', priceUsd: 29 });
sent = last('POST /v1/checkouts/')?.body;
ok('a monthly plan is sold as a subscription', r.status === 200 && polar.products.at(-1).recurring_interval === 'month' && Object.values(sent.prices)[0][0].price_amount === 2900);
const [sub1, sub2] = [`sub_${uid()}`, `sub_${uid()}`];
const sub = { id: sub1, status: 'active', cancel_at_period_end: false, current_period_end: iso(30 * DAY) };
const planOrder = polarOrder(r.body.url.split('/').pop(), { net_amount: 2900, subscription_id: sub1, subscription: sub });
await polarSays('order.paid', planOrder);
b = await billing();
ok('paid: the plan is on, with its month of credits', b.plan?.slug === 'monthly' && b.plan.runs && b.plan.agents === 2 && b.credits === 1300, `${JSON.stringify(b.plan)} ${b.credits}`);
r = await buy({ kind: 'plan', slug: 'yearly', priceUsd: 290 });
ok('a second subscription is refused while one runs', r.status === 409 && r.body.code === 'plan_active', r.body?.message);
await polarSays('order.paid', polarOrder(null, { net_amount: 2900, subscription_id: sub1, subscription: { ...sub, current_period_end: iso(60 * DAY) } }));
b = await billing();
ok('a renewal adds another month and its credits', b.credits === 1600 && new Date(b.plan.paidUntil) > new Date(Date.now() + 50 * DAY), `${b.credits} ${b.plan.paidUntil}`);
await polarSays('subscription.updated', { ...sub, cancel_at_period_end: true });
b = await billing();
ok('cancelled: on until the period ends', b.plan.ending && b.plan.runs);
await polarSays('subscription.updated', sub, { at: iso(-DAY) });
ok('…older news arriving late changes nothing', (await billing()).plan.ending === true);
r = await call('POST', `${B}/portal`, {}, T);
ok('Manage billing opens the customer’s page at Polar', r.body?.url === 'https://polar.sh/portal/cus_polar', JSON.stringify(r.body));
r = await buy({ kind: 'plan', slug: 'yearly', priceUsd: 290 });
await polarSays('order.paid', polarOrder(r.body.url.split('/').pop(), { net_amount: 29000, subscription_id: sub2, subscription: { ...sub, id: sub2, current_period_end: iso(365 * DAY) } }));
b = await billing();
ok('once it is ending, another plan can be bought and takes over', b.plan.slug === 'yearly' && !b.plan.ending && b.credits === 1700, `${b.plan.slug} ${b.credits}`);
await polarSays('subscription.revoked', { ...sub, status: 'canceled' });
b = await billing();
ok('the old plan ending doesn’t end the new one', b.plan.slug === 'yearly' && b.plan.runs);
const org = (await db.collection('hades-purchases').findOne({ ref: first.ref })).organization;
await db.collection('hades-wallets').updateOne({ organization: org, mode: 'sandbox' }, { $set: { 'plan.since': new Date(Date.now() - 70 * DAY) } });
const views = await Promise.all([billing(), billing(), billing()]);
b = await billing();
ok('a yearly plan gives its credits month by month, once each', b.credits === 1900, `${views.map(v => v.credits).join()} → ${b.credits}`);
await polarSays('subscription.revoked', { ...sub, id: sub2, status: 'canceled' });
b = await billing();
ok('revoked: the plan is off, the credits stay', b.plan.status === 'ended' && !b.plan.runs && b.credits === 1900);

/* ------------------------------------------------------------- Paddle */

paddle.permissions = PADDLE_ALL.filter(p => p !== 'client_token.write');
r = await call('PUT', `${S}/paddle/sandbox`, { apiKey: 'pdl_sdbx_apikey_made_up_5678' }, A);
let D = r.body?.gateways?.paddle?.sandbox;
ok('Paddle connects, and names a permission the key is missing', r.status === 200 && D.problems.some(p => /client_token\.write/.test(p)), JSON.stringify(D?.problems));
paddle.permissions = null;
r = await call('PUT', `${S}/paddle/sandbox`, {}, A);
D = r.body?.gateways?.paddle?.sandbox;
ok('…fixed and checked again: ready', D.ready && D.problems.length === 0 && D.accountName === 'Hades Paddle', JSON.stringify(D));
ok('the default payment link is our pay page', paddle.defaultUrl === 'https://hades.test/pay/sandbox', paddle.defaultUrl);
r = await call('PUT', `${S}/paddle/live`, { apiKey: 'pdl_live_apikey_made_up_1' }, A);
ok('on live, a website Paddle hasn’t approved is said', r.body.gateways.paddle.live.problems.some(p => /approved hades\.test/.test(p)), JSON.stringify(r.body.gateways.paddle.live.problems));
r = await call('PUT', S, { gateway: 'paddle' }, A);
ok('the super admin switches to Paddle', r.body.selling && r.body.gateway === 'paddle');
b = await billing();
ok('…and the customer’s page follows, same sandbox balance', b.gateway.id === 'paddle' && b.gateway.mode === 'sandbox' && b.credits === 1900);

r = await buy({ kind: 'pack', credits: 1000, priceUsd: 10 });
const txn = r.body?.url?.split('_ptxn=')[1];
const ref = r.body?.ref;
sent = last('POST /transactions')?.body;
ok('a Paddle checkout opens on our pay page', r.body?.url?.startsWith('https://hades.test/pay/sandbox?_ptxn=txn_') && sent.items[0].price.unit_price.amount === '1000', r.body?.url);
r = await call('GET', `/public/hades-pay/sandbox?txn=${txn}`);
ok('the pay page gets the browser token and the way back', r.body?.clientToken === 'test_made_for_the_page' && r.body.successUrl === `https://hades.test/${project.publicSlug}/billing?paid=${ref}`, JSON.stringify(r.body));
r = await call('GET', '/public/hades-pay/nowhere');
ok('…and only for sandbox and live', r.status === 404, r.status);
const pay = (id, total, extra = {}) => Object.assign(paddle.tx[id], { status: 'completed', customer_id: 'ctm_1', billed_at: iso(), details: { totals: { total: String(total) } }, ...extra });
r = await paddleSays('transaction.completed', pay(txn, 1150), { secret: 'pdl_ntfset_forged' });
ok('a forged Paddle webhook is refused', r.status === 403, r.status);
await Promise.all([paddleSays('transaction.completed', paddle.tx[txn]), call('GET', `${B}/purchases/${ref}`, null, T)]);
ok('webhook and return at once: the credits once', (await billing()).credits === 2900, (await billing()).credits);
await paddleSays('adjustment.created', { id: 'adj_1', action: 'refund', status: 'pending_approval', type: 'full', transaction_id: txn, totals: { total: '1150' } });
ok('a refund Paddle hasn’t approved takes nothing', (await billing()).credits === 2900);
await paddleSays('adjustment.updated', { id: 'adj_1', action: 'refund', status: 'approved', type: 'partial', transaction_id: txn, totals: { total: '575' } });
await paddleSays('adjustment.updated', { id: 'adj_1', action: 'refund', status: 'approved', type: 'partial', transaction_id: txn, totals: { total: '575' } });
ok('half refunded takes half, once', (await billing()).credits === 2400, (await billing()).credits);
await paddleSays('adjustment.updated', { id: 'adj_2', action: 'refund', status: 'approved', type: 'partial', transaction_id: txn, totals: { total: '575' } });
b = await billing();
ok('…and the other half the rest', b.credits === 1900 && b.purchases.find(p => p.ref === ref).status === 'refunded', `${b.credits} ${b.purchases.find(p => p.ref === ref).status}`);

r = await buy({ kind: 'pack', credits: 20000, priceUsd: 160 });
const bad = r.body.url.split('_ptxn=')[1];
pay(bad, 100);
paddle.tx[bad].items = [{ price: { unit_price: { amount: '100', currency_code: 'USD' } } }];
r = await paddleSays('transaction.completed', paddle.tx[bad]);
b = await billing();
ok('a transaction changed in the browser gives nothing', r.body.result === 'mismatch' && b.credits === 1900 && b.purchases[0].status === 'failed', JSON.stringify(r.body));

r = await buy({ kind: 'plan', slug: 'life', priceUsd: 199 });
const life = r.body.url.split('_ptxn=')[1];
ok('a lifetime plan is a single payment', last('POST /transactions').body.items[0].price.billing_cycle === null);
await paddleSays('transaction.completed', pay(life, 19900));
b = await billing();
ok('…and has no end', b.plan.slug === 'life' && b.plan.runs && b.plan.paidUntil === null);
r = await buy({ kind: 'plan', slug: 'life', priceUsd: 199 });
ok('buying it twice is refused', r.status === 409, r.body?.message);
r = await call('POST', `${B}/portal`, {}, T);
ok('Manage billing opens the page at Paddle', r.body?.url === 'https://paddle.test/portal/ctm_1', JSON.stringify(r.body));
await paddleSays('adjustment.created', { id: 'adj_3', action: 'refund', status: 'approved', type: 'full', transaction_id: life, totals: { total: '19900' } });
ok('refunded in full: the lifetime plan ends', (await billing()).plan.runs === false);
r = await call('PUT', S, { gateway: 'polar' }, A);
await paddleSays('adjustment.created', { id: 'adj_4', action: 'credit', status: 'approved', type: 'full', transaction_id: life, totals: { total: '1' } });
r = await polarSays('order.refunded', { ...order, status: 'refunded', refunded_amount: 1000 });
ok('switching gateways leaves the other’s webhook working', r.status === 200 && (await billing()).credits === 900, (await billing()).credits);

/* ------------------------------------------------------------- live, others, clearing */

r = await call('PUT', `${S}/polar/live`, { apiKey: 'polar_oat_live_made_up_7' }, A);
r = await call('PUT', S, { polar: { mode: 'live' } }, A);
b = await billing();
ok('going live starts from the real balance: nothing bought in the sandbox', r.body.selling && b.gateway.mode === 'live' && b.credits === 0 && b.plan === null && b.purchases.length === 0, `${b.credits}`);
r = await buy({ kind: 'pack', credits: 1000, priceUsd: 10 });
await polarSays('order.paid', polarOrder(r.body.url.split('/').pop()), { mode: 'live' });
ok('a live payment lands in it', (await billing()).credits === 1000);

const O = (await call('POST', '/tenant/api/auth/register', { name: 'Other', email: `nomail${stamp}@example.com`, password: 'tenant-pass-123', organization: `Other Dental ${stamp}`, country: 'BD', product: 'hades' })).body;
r = await call('GET', B, null, O.token);
ok('another organization can’t open this billing', r.status === 404 || r.status === 403, r.status);
r = await call('GET', `/tenant/api/p/${O.project._id}/hades/billing/purchases/${first.ref}`, null, O.token);
ok('…nor read a purchase by its reference', r.status === 404, r.status);
r = await call('POST', `/tenant/api/p/${O.project._id}/hades/billing/checkout`, { kind: 'pack', credits: 1000, priceUsd: 10 }, O.token);
ok('an address Polar won’t take: the buyer types one there', r.status === 200 && !last('POST /v1/checkouts/').body.customer_email, `${r.status} ${r.body?.message}`);

r = await call('GET', `${S}/purchases`, null, A);
ok('the super admin sees the payments, whose and what went wrong', r.body?.purchases?.some(p => p.status === 'failed' && /something else/.test(p.error)) && r.body.purchases.some(p => p.mode === 'live' && p.organization === `Pay Dental ${stamp}`));
r = await call('PUT', `${S}/polar/sandbox`, { apiKey: 'polar_oat_other_4321' }, A);
const doc = await db.collection('hades-payments').findOne({});
ok('a key of another account forgets the old one’s products', r.body.gateways.polar.sandbox.accountName === 'Other shop' && Object.keys(doc.polar.sandbox.products || {}).length === 0);
r = await call('DELETE', `${S}/polar/live`, null, A);
ok('a key taken away stops the selling', r.body.gateways.polar.live.hasKey === false && r.body.selling === false && (await billing()).gateway === null);

for (const [g, m] of [['polar', 'sandbox'], ['paddle', 'sandbox'], ['paddle', 'live']]) await call('DELETE', `${S}/${g}/${m}`, null, A);
await call('PUT', S, { gateway: 'none', polar: { mode: 'sandbox' } }, A);
await call('PUT', '/admin/api/hades-pricing/plans', { plans: before.plans, packs: before.packs, creditExpiryMonths: before.creditExpiryMonths }, A);
await mongo.close();
stub.close();
done();
process.exit(0);
