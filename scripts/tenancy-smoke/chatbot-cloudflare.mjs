// Connect Cloudflare for the chat (docs/chatbot CB-13): Mint installs the mint-chat Worker into the owner's own
// Cloudflare account with their token, adds the routes, checks the site through it, updates and removes it — and the
// Worker's code is never served publicly. Runs against a stand-in Cloudflare API and a stand-in site on this machine.
// The server under test needs CLOUDFLARE_API_BASE=http://127.0.0.1:<CF_PORT>/client/v4,
// CHAT_CHECK_ORIGIN=http://127.0.0.1:<SITE_PORT> and CLOUDFLARE_CHECK_WAIT_MS=150; SMOKE_MONGO turns the chatbot on.
import { createServer } from 'node:http';
import { call, ok, done } from './lib.mjs';
const SMOKE_MONGO = process.env.SMOKE_MONGO;
if (!SMOKE_MONGO || !/127\.0\.0\.1|localhost/.test(SMOKE_MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const CF_PORT = Number(process.env.CF_PORT || 5092);
const SITE_PORT = Number(process.env.SITE_PORT || 5093);
const { MongoClient, ObjectId } = await import(process.env.MONGODB_DRIVER || 'mongodb');

const GOOD = 'good-token-0123456789abcdefghij';

/* ---------------------------------------------------------------- stand-in Cloudflare */
const cfState = { scripts: {}, routes: [{ id: 'r-other', pattern: 'www.acme.test/*', script: 'other-worker' }], uploads: 0, subdomainOff: 0, n: 0 };
const send = (res, status, body) => {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(body));
};
const okBody = result => ({ success: true, errors: [], messages: [], result });
const cf = createServer(async (req, res) => {
	const url = new URL(req.url, 'http://x');
	const chunks = [];
	for await (const c of req) chunks.push(c);
	const raw = Buffer.concat(chunks);
	if ((req.headers.authorization || '') !== `Bearer ${GOOD}`) return send(res, 401, { success: false, errors: [{ code: 9109, message: 'Invalid access token' }] });
	const p = url.pathname.replace('/client/v4', '');
	let m;
	if (req.method === 'GET' && p === '/zones') {
		const name = url.searchParams.get('name');
		return send(res, 200, okBody(name === 'acme.test' ? [{ id: 'z1', name: 'acme.test', status: 'active', account: { id: 'a1', name: 'Acme account' } }] : []));
	}
	if ((m = p.match(/^\/zones\/z1\/workers\/routes(?:\/([^/]+))?$/))) {
		const id = m[1];
		if (req.method === 'GET' && !id) return send(res, 200, okBody(cfState.routes));
		const body = raw.length ? JSON.parse(raw) : {};
		if (req.method === 'POST' && !id) {
			const r = { id: `r${++cfState.n}`, pattern: body.pattern, script: body.script, failOpen: body.request_limit_fail_open };
			cfState.routes.push(r);
			return send(res, 200, okBody({ id: r.id }));
		}
		const r = cfState.routes.find(x => x.id === id);
		if (!r) return send(res, 404, { success: false, errors: [{ code: 10020, message: 'route not found' }] });
		if (req.method === 'PUT') {
			Object.assign(r, { pattern: body.pattern, script: body.script, failOpen: body.request_limit_fail_open });
			return send(res, 200, okBody({ id: r.id }));
		}
		if (req.method === 'DELETE') {
			cfState.routes = cfState.routes.filter(x => x.id !== id);
			return send(res, 200, okBody({ id }));
		}
	}
	if ((m = p.match(/^\/accounts\/a1\/workers\/scripts\/([^/]+)(\/subdomain)?$/))) {
		const name = m[1];
		if (m[2] && req.method === 'POST') {
			cfState.subdomainOff++;
			return send(res, 200, okBody({ enabled: false }));
		}
		if (req.method === 'PUT') {
			const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
			const metadata = JSON.parse(await form.get('metadata').text());
			const code = await form.get(metadata.main_module).text();
			cfState.scripts[name] = { metadata, code, type: form.get(metadata.main_module).type };
			cfState.uploads++;
			return send(res, 200, okBody({ id: name }));
		}
		if (req.method === 'DELETE') {
			if (!cfState.scripts[name]) return send(res, 404, { success: false, errors: [{ code: 10007, message: 'workers.api.error.script_not_found' }] });
			delete cfState.scripts[name];
			return send(res, 200, okBody(null));
		}
	}
	send(res, 404, { success: false, errors: [{ code: 7003, message: `no route ${req.method} ${p}` }] });
});
await new Promise(r => cf.listen(CF_PORT, '127.0.0.1', r));

/* ---------------------------------------------------------------- stand-in site: the ping answers while Mint's chat Worker is on a route */
const site = createServer((req, res) => {
	const ours = cfState.routes.find(r => r.script?.startsWith('mint-chat-') && cfState.scripts[r.script]);
	if (ours && req.url.startsWith('/_mint-chat/ping')) {
		res.writeHead(200, { 'x-mint-chat': '1.0.1' });
		return res.end('mint-chat');
	}
	res.writeHead(req.url === '/' ? 200 : 404, { 'content-type': 'text/html' });
	res.end('<!doctype html><html><body><h1>Acme</h1></body></html>');
});
await new Promise(r => site.listen(SITE_PORT, '127.0.0.1', r));

/* ---------------------------------------------------------------- the project */
const stamp = Date.now();
let r = await call('POST', '/tenant/api/auth/register', { name: 'Cleo Chat', email: `cleochat${stamp}@example.com`, password: 'tenant-pass-123', organization: `Chat CF ${stamp}`, country: 'BD' });
const t = r.body?.token;
r = await call('POST', '/tenant/api/projects', { name: 'Acme chat', type: 'website', domains: ['acme.test'] }, t);
const project = r.body;
ok('a website project with the domain acme.test', r.status === 200 && !!project?._id, JSON.stringify(r.body).slice(0, 200));
const C = `/tenant/api/p/${project._id}/chatbot`;
const KEY = (await call('GET', `/tenant/api/p/${project._id}/project-key`, null, t)).body?.apiKey;

r = await call('GET', '/public/edge/mint-chat.js');
ok('the chat Worker code is not served publicly', r.status === 404, String(r.status));

r = await call('POST', `${C}/cloudflare/preview`, { token: GOOD }, t);
ok('chatbot off for the project: 403', r.status === 403, `${r.status} ${r.body?.message}`);

const mongo = await new MongoClient(SMOKE_MONGO).connect();
const db = mongo.db();
await db.collection('tenantprojects').updateOne({ _id: new ObjectId(project._id) }, { $set: { chatbotEnabled: true } });

r = await call('POST', `${C}/cloudflare/connect`, { token: GOOD, replace: true }, t);
ok('before the chatbot has settings: 409 says save them', r.status === 409 && /Save the chatbot/.test(r.body?.message), r.body?.message);
r = await call('PUT', C, { live: true, name: 'Acme bot' }, t);
ok('chatbot settings saved', r.status === 200, `${r.status} ${r.body?.message}`);

r = await call('GET', `${C}/cloudflare`, null, t);
ok('GET: the token link (named Mint Chat Worker), the domains, nothing installed', r.status === 200 && decodeURIComponent(r.body?.tokenUrl || '').includes('workers_scripts') && decodeURIComponent(r.body.tokenUrl).includes('Mint Chat Worker') && r.body.domains?.join() === 'acme.test' && r.body.cloudflare === null, JSON.stringify(r.body));

r = await call('POST', `${C}/cloudflare/preview`, { token: GOOD, address: 'other.example.com' }, t);
ok('an address outside the project’s domains: 400 says add it', r.status === 400 && /Site setup → Domains/.test(r.body?.message), r.body?.message);
r = await call('POST', `${C}/cloudflare/preview`, { token: 'wrong-token-0123456789abcdefghij' }, t);
ok('a token Cloudflare refuses: 400, plain words', r.status === 400 && /doesn’t accept this token/.test(r.body?.message), r.body?.message);

r = await call('POST', `${C}/cloudflare/preview`, { token: GOOD, address: 'https://www.acme.test/shop' }, t);
const pv = r.body;
ok('preview from a full address: zone, account, both routes', r.status === 200 && pv.site === 'acme.test' && pv.zone === 'acme.test' && pv.account === 'Acme account' && pv.routes.join() === 'acme.test/*,www.acme.test/*', JSON.stringify(pv));
ok('preview: www is on another Worker (not Mint’s SEO one)', pv.taken?.length === 1 && pv.taken[0].script === 'other-worker' && pv.edge === false, JSON.stringify(pv?.taken));
ok('preview changes nothing in the account', cfState.uploads === 0 && cfState.routes.length === 1);

r = await call('POST', `${C}/cloudflare/connect`, { token: GOOD }, t);
ok('connect over another Worker without “replace”: 409', r.status === 409 && /other-worker/.test(r.body?.message), r.body?.message);
ok('…and nothing was uploaded', cfState.uploads === 0);

r = await call('POST', `${C}/cloudflare/connect`, { token: GOOD, replace: true }, t);
const conn = r.body;
ok('connect: 200, the site answers through the chat Worker', r.status === 200 && conn.check?.ok === true && /1\.0\.1/.test(conn.check.message), JSON.stringify(r.body).slice(0, 300));
const sc = cfState.scripts[pv.script];
ok('the Worker is in the account under the project’s name', !!sc && /^mint-chat-[a-f0-9]{8}$/.test(pv.script), pv.script);
ok('…an ES module, minified, with the Mint banner', sc?.type.startsWith('application/javascript+module') && sc.code.startsWith('// mint-chat 1.0.1, installed') && !sc.code.includes('Paste it whole') && sc.code.length < 8000, `${sc?.type} ${sc?.code.length}`);
const binds = Object.fromEntries((sc?.metadata.bindings || []).map(b => [b.name, b]));
ok('…MINT_KEY is the project key, as a secret', binds.MINT_KEY?.type === 'secret_text' && binds.MINT_KEY.text === KEY, JSON.stringify(binds.MINT_KEY));
ok('…compatibility date and main module set, workers.dev off', sc?.metadata.main_module === 'mint-chat.js' && !!sc.metadata.compatibility_date && cfState.subdomainOff === 1);
const ours = cfState.routes.filter(x => x.script === pv.script);
ok('both routes go to it, fail open', ours.length === 2 && ours.every(x => x.failOpen === true) && !cfState.routes.some(x => x.script === 'other-worker'), JSON.stringify(cfState.routes));
ok('the answer carries no token', !JSON.stringify(conn).includes(GOOD) && conn.cloudflare?.tokenEnds === GOOD.slice(-4) && conn.cloudflare.site === 'acme.test', JSON.stringify(conn.cloudflare));

r = await call('GET', C, null, t);
ok('the chatbot settings never show the Cloudflare part', r.status === 200 && !('cloudflare' in (r.body?.settings || {})) && !JSON.stringify(r.body).includes(GOOD));
r = await call('GET', `${C}/cloudflare`, null, t);
ok('GET: the Worker’s safe part', r.body?.cloudflare?.zone === 'acme.test' && r.body.cloudflare.routes.length === 2 && r.body.cloudflare.version === '1.0.1' && r.body.cloudflare.updateAvailable === false && !JSON.stringify(r.body).includes(GOOD), JSON.stringify(r.body?.cloudflare));
const settingsColl = (await db.listCollections().toArray()).map(c => c.name).find(n => /^chatbotsettings$/i.test(n));
const saved = await db.collection(settingsColl).findOne({ project: new ObjectId(project._id) });
ok('stored: the token sealed (v1:…)', /^v1:/.test(saved?.cloudflare?.token || '') && !JSON.stringify(saved).includes(GOOD), settingsColl);

r = await call('POST', `${C}/cloudflare/check`, null, t);
ok('check: all good', r.status === 200 && r.body?.check?.ok === true, JSON.stringify(r.body?.check));
cfState.routes = cfState.routes.filter(x => x.pattern !== 'acme.test/*');
r = await call('POST', `${C}/cloudflare/check`, null, t);
ok('check: a route taken off in Cloudflare is named', r.status === 200 && r.body?.check?.ok === false && /acme\.test\/\* no longer goes/.test(r.body.check.message), r.body?.check?.message);

r = await call('POST', `${C}/cloudflare/update`, null, t);
const binds2 = Object.fromEntries((cfState.scripts[pv.script]?.metadata.bindings || []).map(b => [b.name, b]));
ok('update: uploaded again, same key', r.status === 200 && cfState.uploads === 2 && binds2.MINT_KEY?.text === KEY, `${r.status} ${cfState.uploads}`);

r = await call('POST', `${C}/cloudflare/connect`, { token: GOOD }, t);
ok('connect again puts the missing route back', r.status === 200 && cfState.routes.filter(x => x.script === pv.script).length === 2, JSON.stringify(cfState.routes));

r = await call('POST', `${C}/cloudflare/remove`, null, t);
ok('remove: 200, script gone, its routes gone', r.status === 200 && r.body?.removed === true && !cfState.scripts[pv.script] && !cfState.routes.some(x => x.script === pv.script), JSON.stringify(r.body).slice(0, 200));
ok('…www handed back to the owner’s own Worker it replaced', cfState.routes.some(x => x.pattern === 'www.acme.test/*' && x.script === 'other-worker') && !cfState.routes.some(x => x.pattern === 'acme.test/*'), JSON.stringify(cfState.routes));
r = await call('GET', `${C}/cloudflare`, null, t);
ok('GET: nothing installed after remove', r.body?.cloudflare === null);

// Mint's SEO Worker on the address: it stays, and the chat goes in with the one-line script instead.
cfState.routes.push({ id: 'r-edge', pattern: 'acme.test/*', script: 'mint-edge-12345678' });
r = await call('POST', `${C}/cloudflare/preview`, { token: GOOD }, t);
ok('preview: the address is on Mint’s SEO Worker', r.status === 200 && r.body?.edge === true, JSON.stringify(r.body?.taken));
r = await call('POST', `${C}/cloudflare/connect`, { token: GOOD, replace: true }, t);
ok('connect never replaces Mint’s SEO Worker: 409 points at the script', r.status === 409 && /one-line script/.test(r.body?.message) && cfState.routes.some(x => x.id === 'r-edge' && x.script === 'mint-edge-12345678'), r.body?.message);

r = await call('POST', `${C}/cloudflare/update`, null, t);
ok('update with nothing connected: 404', r.status === 404, String(r.status));

await mongo.close();
cf.close();
site.close();
done();
