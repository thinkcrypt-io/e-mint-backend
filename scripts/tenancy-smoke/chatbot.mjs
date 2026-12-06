// The project chatbot (docs/chatbot CB-01): locked until the super admin turns it on (chatbotEnabled), settings with the
// project's own key sealed and never read back, the chat models built on first save, what the bot reads (articles,
// documents — text and PDF — and picked model records, only the active ones), the demo chat's errors from the AI
// (a wrong key), the public chat (website with the project key; other channels and staff messages need a server key;
// another site's browser refused when the project has domains), every message saved, the team's message pausing the bot,
// the bot switched off. No real AI answer: the keys are fake (the AI refuses them, the visitor gets the fallback).
// Stands alone; turns the chatbot on straight in the scratch DB (SMOKE_MONGO).
import { call, ok, done, ROOT } from './lib.mjs';

const SMOKE_MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(SMOKE_MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const stamp = Date.now();
const P = (pid, path = '') => `/tenant/api/p/${pid}${path}`;
let r = await call('POST', '/tenant/api/auth/register', { name: 'Cora Chat', email: `cora${stamp}@example.com`, password: 'tenant-pass-123', organization: `Cora ${stamp}`, country: 'BD' });
const T = r.body.token;
r = await call('POST', '/tenant/api/projects', { name: 'Chat site', type: 'website' }, T);
const site = r.body;
const C = (path = '') => P(site._id, `/chatbot${path}`);
ok('a tenant and a website project', !!(T && site?._id), `${r.status} ${r.body?.message}`);

/* ---------------------------------------------------------------- locked */
r = await call('GET', C(), null, T);
ok('locked until the super admin turns it on', r.status === 200 && r.body.locked === true && r.body.settings === null, JSON.stringify(r.body).slice(0, 200));
r = await call('GET', P(site._id, '/sidebar/crm/server'), null, T);
ok('the Chatbot page is in the sidebar anyway', JSON.stringify(r.body).includes('"/chatbot"'), '');
r = await call('PUT', C(), { live: true }, T);
ok('saving refused while locked', r.status === 403 && r.body?.code === 'chatbot_locked', `${r.status} ${r.body?.message}`);
r = await call('POST', C('/try'), { messages: [{ role: 'user', text: 'hi' }] }, T);
ok('the demo chat refused while locked', r.status === 403, `${r.status}`);

const { MongoClient } = await import('../../node_modules/mongodb/lib/index.js');
const mongo = await new MongoClient(SMOKE_MONGO).connect();
const projects = mongo.db().collection('tenantprojects');
await projects.updateOne({ _id: new (await import('../../node_modules/mongodb/lib/index.js')).ObjectId(site._id) }, { $set: { chatbotEnabled: true } });
const apiKey = (await projects.findOne({ _id: new (await import('../../node_modules/mongodb/lib/index.js')).ObjectId(site._id) }))?.apiKey || (await call('GET', P(site._id, '/project-key'), null, T)).body.apiKey;

/* ---------------------------------------------------------------- settings */
r = await call('GET', C(), null, T);
ok('unlocked', r.body.locked === false && r.body.models?.conversations === false, JSON.stringify(r.body.models));
r = await call('PUT', C(), { provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'sk-ant-fake-key-123456', name: 'Cora', instructions: 'We sell garden tools.', live: true }, T);
ok('saved; the chat models built', r.status === 200 && r.body.built?.length === 3 && Object.values(r.body.models).every(Boolean), `${r.status} ${JSON.stringify(r.body?.built || r.body?.message)}`);
ok('the key comes back as its last 4 only', r.body.settings?.hasKey && r.body.settings.apiKeyLast4 === '3456' && !JSON.stringify(r.body).includes('fake-key'), JSON.stringify(r.body.settings).slice(0, 200));
const stored = await mongo.db().collection('chatbotsettings').findOne({ project: new (await import('../../node_modules/mongodb/lib/index.js')).ObjectId(site._id) });
ok('…and is sealed in the database', stored?.apiKey?.startsWith('v1:') && !stored.apiKey.includes('fake'), String(stored?.apiKey).slice(0, 12));
r = await call('PUT', C(), { name: 'Cora bot' }, T);
ok('saving again keeps the key, builds nothing', r.status === 200 && r.body.settings.apiKeyLast4 === '3456' && r.body.built.length === 0, JSON.stringify(r.body).slice(0, 200));
r = await call('PUT', C(), { model: 'bad model!' }, T);
ok('a model name with odd characters is refused', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call('GET', P(site._id, '/sidebar/crm/server'), null, T);
ok('the chat models are in the sidebar', ['chat-conversations', 'chat-messages', 'chatbot-knowledge'].every(x => JSON.stringify(r.body).includes(x)), '');

/* ---------------------------------------------------------------- knowledge */
r = await call('POST', P(site._id, '/builder/models'), { name: 'GardenPackage', title: 'Packages', displayField: 'name', fields: [{ key: 'name', label: 'Name', kind: 'text' }, { key: 'price', label: 'Price', kind: 'number' }, { key: 'secret', label: 'Secret', kind: 'password' }, { key: 'active', label: 'Active', kind: 'boolean', default: true }] }, T);
const pkgRoute = r.body?.doc?.route;
ok('a model of the project’s own', r.status === 201 && !!pkgRoute, `${r.status} ${JSON.stringify(r.body?.problems || r.body?.message)}`);
await call('POST', P(site._id, `/${pkgRoute}`), { name: 'Hedge kit', price: 4500, secret: 'pw-never', active: true }, T);
await call('POST', P(site._id, `/${pkgRoute}`), { name: 'Old rake', price: 100, active: false }, T);
r = await call('GET', C('/sources'), null, T);
const src = r.body?.doc?.find(d => d.route === pkgRoute);
ok('sources list it, without the password field or the chat models', src && !src.fields.some(f => f.key === 'secret') && !r.body.doc.some(d => d.route === 'chat-messages'), JSON.stringify(src));
r = await call('PUT', C(), { sources: [{ route: 'chat-messages' }] }, T);
ok('the chat models can’t be a source', r.status === 400, `${r.status}`);
r = await call('PUT', C(), { sources: [{ route: 'nope-nope' }] }, T);
ok('an unknown model can’t be a source', r.status === 400, `${r.status}`);
r = await call('PUT', C(), { sources: [{ route: pkgRoute, label: 'Garden packages', limit: 50 }] }, T);
ok('a source saved', r.status === 200 && r.body.settings.sources?.[0]?.route === pkgRoute, `${r.status} ${r.body?.message}`);
r = await call('POST', P(site._id, '/chatbot-knowledge'), { title: 'Delivery', topic: 'policy', content: '<p>We deliver in <b>Dhaka</b> within 2 days.</p>', active: true }, T);
await call('POST', P(site._id, '/chatbot-knowledge'), { title: 'Draft idea', content: 'HIDDEN-ARTICLE', active: false }, T);
await call('POST', P(site._id, '/chatbot-knowledge'), { title: 'Tone', topic: 'rules', content: 'Always greet warmly.', active: true }, T);

const upload = async (name, type, bytes) => {
	const form = new FormData();
	form.append('file', new Blob([bytes], { type }), name);
	const res = await fetch(`${ROOT}${C('/documents')}`, { method: 'POST', headers: { authorization: T }, body: form });
	return { status: res.status, body: await res.json().catch(() => null) };
};
r = await upload('Returns policy.txt', 'text/plain', 'Returns are accepted within 7 days with the receipt.');
ok('a text document becomes an article', r.status === 200 && r.body.article?.title === 'Returns policy', JSON.stringify(r.body));
const PDFDocument = (await import('../../node_modules/pdfkit/js/pdfkit.js')).default;
const pdf = await new Promise(res => {
	const d = new PDFDocument();
	const parts = [];
	d.on('data', c => parts.push(c));
	d.on('end', () => res(Buffer.concat(parts)));
	d.text('Warranty: every mower has a two year warranty.');
	d.end();
});
r = await upload('Warranty.pdf', 'application/pdf', pdf);
ok('a PDF becomes an article', r.status === 200 && r.body.article?.title === 'Warranty', JSON.stringify(r.body));
r = await upload('photo.png', 'image/png', Buffer.from([137, 80, 78, 71]));
ok('an image is refused', r.status === 400 && /PDF, Word/.test(r.body?.message), `${r.status} ${r.body?.message}`);

r = await call('GET', C('/knowledge'), null, T);
const k = r.body?.text || '';
ok('knowledge: articles, documents, active records, the business', /Dhaka within 2 days/.test(k) && /Returns are accepted/.test(k) && /two year warranty/.test(k) && /Hedge kit/.test(k) && /Garden packages/.test(k), k.slice(0, 400));
ok('…never switched-off articles or records, passwords or HTML', !/HIDDEN-ARTICLE|Old rake|pw-never|<b>/.test(k), '');
ok('…rules kept apart', /Always greet warmly/.test(r.body?.rules || '') && !/Always greet warmly/.test(k), r.body?.rules);

/* ---------------------------------------------------------------- the demo chat */
r = await call('POST', C('/try'), { messages: [{ role: 'user', text: 'Do you deliver?' }] }, T);
ok('demo chat with a wrong key: Anthropic refusing it, said plainly', r.status === 400 && /refused the API key/.test(r.body?.message), `${r.status} ${r.body?.message}`);
r = await call('POST', C('/try'), { draft: { provider: 'openai', model: 'gpt-4.1-mini', apiKey: 'sk-fake-openai' }, messages: [{ role: 'user', text: 'hi' }] }, T);
ok('…OpenAI with an unsaved key', r.status === 400 && /OpenAI refused the API key/.test(r.body?.message), `${r.status} ${r.body?.message}`);
r = await call('POST', C('/try'), { draft: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'fake-gemini' }, messages: [{ role: 'user', text: 'hi' }] }, T);
ok('…Gemini', r.status === 400 && /Google/.test(r.body?.message), `${r.status} ${r.body?.message}`);
r = await call('POST', C('/try'), { messages: [{ role: 'assistant', text: 'Hello' }] }, T);
ok('…nothing to answer', r.status === 400, `${r.status}`);

/* ---------------------------------------------------------------- the public chat */
const pub = (path, init = {}) => fetch(`${ROOT}/public/api/chatbot${path}${path.includes('?') ? '&' : '?'}apiKey=${apiKey}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } }).then(async x => ({ status: x.status, body: await x.json().catch(() => null) }));
r = await pub('');
ok('the site reads whether it’s on, the name and greeting', r.status === 200 && r.body.on === true && r.body.name === 'Cora bot', JSON.stringify(r.body));
r = await pub('/chat', { method: 'POST', body: JSON.stringify({ visitorId: 'visitor-abc123', message: 'Do you deliver to Dhaka?', page: '/shop' }) });
ok('a visitor’s message: the AI failing → the fallback', r.status === 200 && /team will get back/.test(r.body?.reply) && r.body.conversation, JSON.stringify(r.body));
const convoId = r.body?.conversation;
r = await call('GET', P(site._id, `/chat-messages?conversation=${convoId}&sort=createdAt`), null, T);
ok('…both messages saved on its conversation', r.body?.doc?.length === 2 && r.body.doc.map(d => d.role).join() === 'user,assistant', JSON.stringify(r.body?.doc?.map(d => d.role)));
r = await call('GET', P(site._id, `/chat-conversations/${convoId}`), null, T);
ok('…the conversation: channel, chat id, where it started', r.body?.channel === 'website' && r.body.externalId === 'website:visitor-abc123' && r.body.page === '/shop', JSON.stringify(r.body).slice(0, 300));
r = await pub('/chat', { method: 'POST', body: JSON.stringify({ visitorId: 'x', message: 'hi' }) });
ok('a bad visitor id is refused', r.status === 400, `${r.status}`);
r = await pub('/chat', { method: 'POST', body: JSON.stringify({ visitorId: 'visitor-abc123', message: 'hi', channel: 'messenger' }) });
ok('Messenger without a server key is refused', r.status === 401 && r.body?.code === 'key_required', `${r.status} ${r.body?.code}`);
r = await pub('/staff', { method: 'POST', body: JSON.stringify({ visitorId: 'visitor-abc123', channel: 'website', message: 'I am here' }) });
ok('a staff message without a server key is refused', r.status === 401, `${r.status}`);

r = await call('POST', P(site._id, '/api-builder/keys'), { name: 'Site server' }, T);
const sk = r.body?.secret;
ok('a server key', /^mint_sk_/.test(sk || ''), `${r.status}`);
r = await pub('/chat', { method: 'POST', headers: { 'x-api-key': sk }, body: JSON.stringify({ visitorId: 'psid-998877', message: 'Hello from Messenger', channel: 'messenger', name: 'Mia' }) });
ok('Messenger with the server key, the name kept', r.status === 200 && r.body.conversation, `${r.status} ${JSON.stringify(r.body)}`);
r = await call('GET', P(site._id, `/chat-conversations/${r.body?.conversation}`), null, T);
ok('…as a messenger conversation named Mia', r.body?.channel === 'messenger' && r.body.name === 'Mia', JSON.stringify(r.body).slice(0, 200));
r = await pub('/chat', { method: 'POST', headers: { 'x-api-key': 'mint_sk_wrong' }, body: JSON.stringify({ visitorId: 'psid-998877', message: 'hi', channel: 'messenger' }) });
ok('a wrong server key is refused', r.status === 401 && r.body?.code === 'key_invalid', `${r.status} ${r.body?.code}`);

// A reply within 15 s of the visitor's is the Page's own automation and doesn't pause the bot: wait like a person.
await new Promise(res => setTimeout(res, 15_500));
r = await pub('/staff', { method: 'POST', headers: { 'x-api-key': sk }, body: JSON.stringify({ visitorId: 'psid-998877', channel: 'messenger', message: 'Hi Mia, this is Sam from the team.' }) });
ok('the team’s message saved', r.status === 200 && r.body.saved === true, JSON.stringify(r.body));
r = await pub('/staff', { method: 'POST', headers: { 'x-api-key': sk }, body: JSON.stringify({ visitorId: 'psid-998877', channel: 'messenger', message: 'Thanks for your message! Our team will get back to you soon.' }) });
ok('an echo of the bot’s own reply isn’t saved as the team’s', r.status === 200 && r.body.saved === false, JSON.stringify(r.body));
r = await pub('/chat', { method: 'POST', headers: { 'x-api-key': sk }, body: JSON.stringify({ visitorId: 'psid-998877', message: 'Great, thanks', channel: 'messenger' }) });
ok('after the team wrote, the bot stays quiet', r.status === 200 && r.body.reply === '', JSON.stringify(r.body));

await projects.updateOne({ _id: new (await import('../../node_modules/mongodb/lib/index.js')).ObjectId(site._id) }, { $set: { domains: ['gardenshop.com'] } });
r = await pub('/chat', { method: 'POST', headers: { origin: 'https://evil.example' }, body: JSON.stringify({ visitorId: 'visitor-zzz999', message: 'hi' }) });
ok('a browser on another site is refused', r.status === 403 && r.body?.code === 'origin_not_allowed', `${r.status} ${r.body?.code}`);
r = await pub('/chat', { method: 'POST', headers: { origin: 'https://www.gardenshop.com' }, body: JSON.stringify({ visitorId: 'visitor-zzz999', message: 'hi' }) });
ok('…the project’s own domain is fine', r.status === 200, `${r.status} ${r.body?.message}`);

r = await call('PUT', C(), { live: false }, T);
r = await pub('/chat', { method: 'POST', body: JSON.stringify({ visitorId: 'visitor-off111', message: 'anyone?' }) });
ok('switched off: the fallback, nothing saved', r.status === 200 && /team will get back/.test(r.body.reply) && !r.body.conversation, JSON.stringify(r.body));
r = await pub('');
ok('…and the site hears it’s off', r.body?.on === false, JSON.stringify(r.body));

await projects.updateOne({ _id: new (await import('../../node_modules/mongodb/lib/index.js')).ObjectId(site._id) }, { $set: { chatbotEnabled: false } });
r = await call('GET', C(), null, T);
ok('turned off by the super admin: locked again, settings kept', r.body.locked === true && r.body.settings?.apiKeyLast4 === '3456', JSON.stringify(r.body).slice(0, 150));

await mongo.close();
await call('DELETE', P(site._id, '?force=true'), null, T);
done();
