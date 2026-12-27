/**
 * Disconnecting a Page or WhatsApp number, with and without deleting its chats (backend docs/social-connect MB-11).
 * The real routers on a local MongoDB (social_chats_smoke, dropped at the end); Meta's Graph API is stood in by
 * wrapping fetch, and there's no AI key, so the bot answers its fallback sentence.
 *
 *   npx tsc -p tsconfig.json --outDir <build> && BUILD=<build> node scripts/tenancy-smoke/social-chats.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const build = process.env.BUILD;
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
fs.writeFileSync(path.join(build, 'package.json'), '{"type":"module"}');
if (!fs.existsSync(path.join(build, 'node_modules'))) fs.symlinkSync(path.join(backend, 'node_modules'), path.join(build, 'node_modules'));
Object.assign(process.env, { SECRET_ENCRYPTION_KEY: 'smoke-test-secret-key-0123456789', META_APP_ID: '111', META_APP_SECRET: 'mintsecret', META_LOGIN_CONFIG_ID: '222', META_WA_CONFIG_ID: '333', META_VERIFY_TOKEN: 'v' });
const imp = p => import(pathToFileURL(path.join(build, p)).href);
let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` ${JSON.stringify(extra)}`}`); if (!cond) failed++; };

const realFetch = globalThis.fetch;
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
let onAi = null;
globalThis.fetch = async (input, init = {}) => {
	const url = new URL(String(input));
	if (/openai|anthropic/.test(url.hostname)) { await onAi?.(); return json(401, { error: { message: 'no key' } }); }
	if (url.hostname !== 'graph.facebook.com') return realFetch(input, init);
	return json(200, { success: true, id: 'x', message_id: 'm' });
};

const mongoose = (await import(pathToFileURL(path.join(backend, 'node_modules/mongoose/index.js')).href)).default;
await mongoose.connect('mongodb://127.0.0.1:27017/social_chats_smoke');
await mongoose.connection.dropDatabase();
const express = (await import(pathToFileURL(path.join(backend, 'node_modules/express/index.js')).href)).default;
const { runInScope } = await imp('library/functions/tenantScope.function.js');
const { seal } = await imp('lib/crypto/secret.js');
const tenant = (await imp('routes-tenant/chatbot.router.js')).default;
const metaRouter = (await imp('routes-public/meta.js')).default;
const { chatModels } = await imp('library/functions/chatbot/kit.js');
const col = n => mongoose.connection.collection(n);
const id = () => new mongoose.Types.ObjectId();
const until = async fn => { for (let i = 0; i < 100; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };

const org = id(), userId = id();
await col('organizations').insertOne({ _id: org, name: 'Smoke', isActive: true });
let permissions = ['*'];
const mk = async (name) => {
	const project = id();
	await col('tenantprojects').insertOne({ _id: project, organization: org, name, slug: name, isActive: true, chatbotEnabled: true, domains: [] });
	return { project, scope: fn => runInScope({ organization: org, project }, fn) };
};
const A = await mk('a'), B = await mk('b');
const app = express();
app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.use('/t/:p', (req, _res, next) => {
	const project = (req.params.p === 'a' ? A : B).project;
	Object.assign(req, { permissions, user: { _id: userId, name: 'Tester' }, project: { _id: project, chatbotEnabled: true, domains: [], organization: org } });
	runInScope({ organization: org, project }, () => next());
}, tenant);
app.use('/public/meta', metaRouter);
const srv = http.createServer(app);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const t = async (p, method, url, body) => {
	const r = await realFetch(`${base}/t/${p}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
	return { status: r.status, body: await r.json().catch(() => ({})) };
};
const hook = async payload => {
	const raw = JSON.stringify(payload);
	const sig = `sha256=${crypto.createHmac('sha256', 'mintsecret').update(raw).digest('hex')}`;
	return (await realFetch(`${base}/public/meta`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw })).status;
};
let n = 0;
const fb = (page, from, text, object = 'page') => hook({ object, entry: [{ id: page, messaging: [{ sender: { id: from }, recipient: { id: page }, timestamp: Date.now(), message: { mid: `m${++n}`, text } }] }] });
const wa = (num, from, text) => hook({ object: 'whatsapp_business_account', entry: [{ id: '2001', changes: [{ field: 'messages', value: { metadata: { phone_number_id: num }, contacts: [{ wa_id: from, profile: { name: 'Rahim' } }], messages: [{ id: `w${++n}`, from, type: 'text', text: { body: text } }] } }] }] });

for (const p of ['a', 'b']) {
	const r = await t(p, 'PUT', '/', { live: true, provider: 'openai', model: 'gpt-x', apiKey: 'sk-fake-key-1234567890', name: 'Hades', fallback: 'Thanks!' });
	ok(`chatbot saved in ${p}`, r.status === 200, r.body);
}
const pageConn = (P, pageId, igId = '') => col('socialconnections').insertOne({ pageId, igId, pageName: `Page ${pageId}`, organization: org, project: P.project, pageToken: seal('TOK'), messenger: true, instagram: true, status: 'active', connectedAt: new Date() });
const numConn = (P, phoneNumberId) => col('whatsappconnections').insertOne({ phoneNumberId, wabaId: '2001', organization: org, project: P.project, token: seal('TOK'), on: true, status: 'active', connectedAt: new Date() });
await pageConn(A, '501', '601'); await pageConn(A, '502'); await pageConn(B, '503');
await numConn(A, '701'); await numConn(A, '702');
const MA = await A.scope(() => chatModels()), MB = await B.scope(() => chatModels());
const convo = (P, M, e) => P.scope(() => M.conversations.findOne({ externalId: e }).lean());
const msgs = (P, M, c) => P.scope(() => M.messages.countDocuments({ conversation: c }));
const answered = (P, M, e) => until(async () => { const c = await convo(P, M, e); return c && (await msgs(P, M, c._id)) >= 2; });

await fb('501', '11', 'hello'); await fb('601', '12', 'hi from ig', 'instagram'); await fb('502', '21', 'other page'); await fb('503', '31', 'project b');
ok('chats saved from two Pages, Instagram and another project', (await answered(A, MA, 'messenger:11')) && (await answered(A, MA, 'instagram:12')) && (await answered(A, MA, 'messenger:21')) && (await answered(B, MB, 'messenger:31')));
// A website chat, and one from before Mint marked them
await A.scope(async () => {
	for (const [channel, externalId] of [['website', 'website:v1'], ['messenger', 'messenger:old']]) {
		const c = await MA.conversations.create({ channel, externalId, status: 'open' });
		await MA.messages.create({ conversation: c._id, role: 'user', text: 'x' });
	}
});

/* ------------------------------------------------ what the dialog reads */
let r = await t('a', 'GET', '/meta/pages/501/chats');
ok('counts: its Messenger and Instagram chats; the unmarked one is unsure (two Pages)', r.status === 200 && r.body.chats === 2 && r.body.unsure === 1 && r.body.older === 0 && r.body.canDelete === true, r.body);

/* ------------------------------------------------ what's kept elsewhere about one chat */
const c11 = await convo(A, MA, 'messenger:11'), c21 = await convo(A, MA, 'messenger:21');
const m11 = (await A.scope(() => MA.messages.findOne({ conversation: c11._id }).lean()))._id;
const own = { organization: org, project: A.project };
const traces = [['histories', { document: c11._id, text: 'x' }, { document: c21._id }], ['recordcomments', { record: c11._id }, { record: c21._id }], ['deletedrecords', { docId: id(), route: 'chat-messages', doc: { conversation: c11._id, text: 'gone' } }, { docId: id(), route: 'chat-messages', doc: { conversation: c21._id } }], ['webhookdeliveries', { record: String(m11) }, { record: String(c21._id) }], ['automationruns', { record: c11._id }, { record: c21._id }], ['tenantnotifications', { record: c11._id }, { record: c21._id }]];
for (const [name, gone, stays] of traces) await col(name).insertMany([{ ...own, ...gone, smoke: 'gone' }, { ...own, ...stays, smoke: 'stays' }]);

/* ------------------------------------------------ roles */
permissions = ['build', 'records:view'];
r = await t('a', 'GET', '/meta/pages/501/chats');
ok('a builder who can’t delete records is told so', r.body.canDelete === false, r.body);
r = await t('a', 'DELETE', '/meta/pages/501?chats=delete');
ok('…and refused, with the Page still connected', r.status === 403 && (await t('a', 'GET', '/meta/pages')).body.pages.length === 2, r.body);
permissions = ['*'];

/* ------------------------------------------------ a delete that fails */
const real = MA.conversations.deleteMany;
MA.conversations.deleteMany = () => { throw new Error('database down (smoke)'); };
r = await t('a', 'DELETE', '/meta/pages/501?chats=delete');
MA.conversations.deleteMany = real;
ok('chats can’t be deleted → an error, and the Page is still connected and active', r.status === 500 && r.body.code === 'chats_not_deleted' && (await col('socialconnections').findOne({ pageId: '501' }))?.status === 'active', r.body);

/* ------------------------------------------------ delete */
r = await t('a', 'DELETE', '/meta/pages/501?chats=delete');
ok('disconnected with its chats', r.status === 200 && r.body.deletedChats === 2 && r.body.pages.length === 1, r.body);
ok('its chats and messages are gone', !(await convo(A, MA, 'messenger:11')) && !(await convo(A, MA, 'instagram:12')) && (await msgs(A, MA, c11._id)) === 0);
ok('the other Page’s, the website’s and the unmarked chat stay', !!(await convo(A, MA, 'messenger:21')) && (await msgs(A, MA, c21._id)) === 2 && !!(await convo(A, MA, 'website:v1')) && !!(await convo(A, MA, 'messenger:old')));
ok('another project’s chats stay', !!(await convo(B, MB, 'messenger:31')));
for (const [name] of traces) ok(`${name}: the deleted chat’s gone, the other’s kept`, !(await col(name).findOne({ smoke: 'gone' })) && !!(await col(name).findOne({ smoke: 'stays' })));
ok('the activity log says it', !!(await until(() => col('histories').findOne({ text: /disconnected a Facebook Page from the social bot and deleted its 2 chats/ }))));
await fb('501', '11', 'still there?');
await new Promise(res => setTimeout(res, 400));
ok('a late message from the disconnected Page saves nothing', !(await convo(A, MA, 'messenger:11')));

/* ------------------------------------------------ keep (and older chats once it's the only Page) */
r = await t('a', 'GET', '/meta/pages/502/chats');
ok('now the only Page: the older chat counts as its own', r.body.chats === 2 && r.body.older === 1 && r.body.unsure === 0, r.body);
r = await t('a', 'DELETE', '/meta/pages/502');
ok('disconnected without the option: every chat stays', r.status === 200 && r.body.deletedChats === 0 && !!(await convo(A, MA, 'messenger:21')) && !!(await convo(A, MA, 'messenger:old')), r.body);
r = await t('a', 'GET', '/meta/pages/502/chats');
ok('…and still marked, for if it’s connected again', r.body.chats === 2, r.body);

/* ------------------------------------------------ deleted while the bot is answering */
let release; const gate = new Promise(res => { release = res; }); let asked = false;
onAi = async () => { asked = true; await gate; };
await fb('503', '32', 'slow one');
ok('the AI is answering', await until(() => asked));
const c32 = await convo(B, MB, 'messenger:32');
r = await t('b', 'DELETE', '/meta/pages/503?chats=delete');
release(); onAi = null;
await new Promise(res => setTimeout(res, 500));
ok('its late answer leaves no message behind', r.body.deletedChats === 2 && (await msgs(B, MB, c32._id)) === 0 && !(await convo(B, MB, 'messenger:32')), r.body);

/* ------------------------------------------------ WhatsApp */
await wa('701', '8801', 'first number'); await wa('702', '8802', 'second number'); await wa('701', '8803', 'both');
ok('WhatsApp chats saved', (await answered(A, MA, 'whatsapp:8801')) && (await answered(A, MA, 'whatsapp:8802')) && (await answered(A, MA, 'whatsapp:8803')));
await wa('702', '8803', 'both again');
await until(async () => (await col('socialchats').countDocuments({ chat: 'whatsapp:8803' })) === 2);
r = await t('a', 'GET', '/whatsapp/numbers/701/chats');
ok('WhatsApp counts: one its own, one shared with the other number', r.body.chats === 1 && r.body.shared === 1, r.body);
r = await t('a', 'DELETE', '/whatsapp/numbers/701?chats=delete');
ok('number disconnected with its chats', r.status === 200 && r.body.deletedChats === 1 && r.body.numbers.length === 1 && !(await convo(A, MA, 'whatsapp:8801')), r.body);
ok('the other number’s and the shared chat stay', !!(await convo(A, MA, 'whatsapp:8802')) && !!(await convo(A, MA, 'whatsapp:8803')));
r = await t('a', 'DELETE', '/whatsapp/numbers/702');
ok('a number disconnected without the option keeps its chats', r.status === 200 && r.body.deletedChats === 0 && !!(await convo(A, MA, 'whatsapp:8802')), r.body);

await mongoose.connection.dropDatabase();
await mongoose.disconnect();
srv.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
