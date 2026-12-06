// Connect Cloudflare (docs/site-connect SC-11 = seo-panel SP-12): Mint installs the mint-edge Worker into the owner's
// own Cloudflare account with their token, adds the routes, checks the site through it, updates and removes it.
// Runs against a stand-in Cloudflare API and a stand-in site on this machine. The server under test needs
// CLOUDFLARE_API_BASE=http://127.0.0.1:<CF_PORT>/client/v4 (and CLOUDFLARE_CHECK_WAIT_MS=150 to keep it quick), and
// SMOKE_MONGO for the scratch database (the site's hostnames are set there, as a real domain can't point here).
import { createServer } from 'node:http';
import { call, ok, done } from './lib.mjs';
const SMOKE_MONGO = process.env.SMOKE_MONGO;
if (!SMOKE_MONGO || !/127\.0\.0\.1|localhost/.test(SMOKE_MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const CF_PORT = Number(process.env.CF_PORT || 5092);
const SITE_PORT = Number(process.env.SITE_PORT || 5093);
const { MongoClient } = await import(process.env.MONGODB_DRIVER || 'mongodb');

const GOOD = 'good-token-0123456789abcdefghij';
const NOPERM = 'noperm-token-0123456789abcdefgh';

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
	const auth = req.headers.authorization || '';
	if (auth === `Bearer ${NOPERM}`) return send(res, 403, { success: false, errors: [{ code: 10000, message: 'Authentication error' }] });
	if (auth !== `Bearer ${GOOD}`) return send(res, 401, { success: false, errors: [{ code: 9109, message: 'Invalid access token' }] });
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
			delete cfState.scripts[name];
			return send(res, 200, okBody(null));
		}
	}
	send(res, 404, { success: false, errors: [{ code: 7003, message: `no route ${req.method} ${p}` }] });
});
await new Promise(r => cf.listen(CF_PORT, '127.0.0.1', r));

/* ---------------------------------------------------------------- stand-in site */
let siteFails = false; // the Worker in front of it breaks the site
const site = createServer((req, res) => {
	const ours = cfState.routes.some(r => r.script?.startsWith('mint-edge-') && cfState.scripts[r.script]);
	if (ours && siteFails) {
		res.writeHead(500, { 'content-type': 'text/html' });
		return res.end('<h1>Error 1101 Worker threw exception</h1>');
	}
	res.writeHead(200, { 'content-type': 'text/html', ...(ours && { 'x-mint-edge': '1.0.2' }) });
	res.end('<!doctype html><html><head><title>Acme</title></head><body><h1>Acme</h1></body></html>');
});
await new Promise(r => site.listen(SITE_PORT, '127.0.0.1', r));

/* ---------------------------------------------------------------- the project */
const stamp = Date.now();
let r = await call('POST', '/tenant/api/auth/register', { name: 'Cleo Cloud', email: `cleo${stamp}@example.com`, password: 'tenant-pass-123', organization: `Cloud ${stamp}`, country: 'BD' });
const t = r.body?.token;
r = await call('POST', '/tenant/api/projects', { name: 'Acme SEO', type: 'website', edition: 'seo' }, t);
const project = r.body;
ok('an SEO project', r.status === 200 && !!project?._id, JSON.stringify(r.body).slice(0, 200));
const P = `/tenant/api/p/${project._id}/seo-setup`;
r = await call('GET', `/tenant/api/p/${project._id}/project-key`, null, t);
const KEY = r.body?.apiKey;

r = await call('GET', '/public/edge/mint-edge.js');
ok('the Worker code is not served publicly', r.status === 404, String(r.status));

r = await call('GET', `${P}/cloudflare`, null, t);
ok('the token page link has the three permissions', r.status === 200 && /permissionGroupKeys=/.test(r.body?.tokenUrl) && decodeURIComponent(r.body.tokenUrl).includes('workers_scripts'), r.body?.tokenUrl);

r = await call('POST', `${P}/cloudflare/preview`, { token: GOOD }, t);
ok('preview before an address: 400', r.status === 400 && /address first/.test(r.body?.message), JSON.stringify(r.body));

r = await call('POST', `${P}/detect`, { url: `http://127.0.0.1:${SITE_PORT}` }, t);
ok('step 1: the address is looked at', r.status === 200, JSON.stringify(r.body).slice(0, 200));
// A real domain can't point at this machine: name the site acme.test in the scratch database, address kept.
const mongo = await MongoClient.connect(SMOKE_MONGO);
const db = mongo.db();
const colls = (await db.listCollections().toArray()).map(c => c.name).filter(n => /websitesettings/i.test(n));
let settingsColl = null;
for (const name of colls) if (await db.collection(name).findOne({ 'connection.siteUrl': `http://127.0.0.1:${SITE_PORT}`, ...(colls.length > 1 && {}) })) settingsColl = name;
const filter = { 'connection.siteUrl': `http://127.0.0.1:${SITE_PORT}` };
const own = await db.collection(settingsColl).find(filter).sort({ updatedAt: -1 }).limit(1).toArray();
await db.collection(settingsColl).updateOne({ _id: own[0]._id }, { $set: { 'connection.hostnames': ['acme.test', 'www.acme.test'] } });
ok('hostnames set to acme.test (scratch DB)', !!settingsColl, settingsColl);

r = await call('POST', `${P}/cloudflare/preview`, { token: 'short' }, t);
ok('a token that is too short: 400', r.status === 400 && /Paste the API token/.test(r.body?.message), r.body?.message);
r = await call('POST', `${P}/cloudflare/preview`, { token: 'wrong-token-0123456789abcdefghij' }, t);
ok('a token Cloudflare refuses: 400, plain words', r.status === 400 && /doesn’t accept this token/.test(r.body?.message), r.body?.message);
r = await call('POST', `${P}/cloudflare/preview`, { token: NOPERM }, t);
ok('a token without the permissions: 400 names them', r.status === 400 && /Workers Scripts: Edit/.test(r.body?.message), r.body?.message);

r = await call('POST', `${P}/cloudflare/preview`, { token: GOOD }, t);
const pv = r.body;
ok('preview: zone, account, two routes', r.status === 200 && pv.zone === 'acme.test' && pv.account === 'Acme account' && pv.routes.join() === 'acme.test/*,www.acme.test/*', JSON.stringify(pv));
ok('preview: www is on another Worker', pv.taken?.length === 1 && pv.taken[0].script === 'other-worker', JSON.stringify(pv?.taken));
ok('preview changes nothing in the account', cfState.uploads === 0 && cfState.routes.length === 1);

r = await call('POST', `${P}/cloudflare/connect`, { token: GOOD }, t);
ok('connect over another Worker without “replace”: 409', r.status === 409 && /other-worker/.test(r.body?.message), r.body?.message);
ok('…and nothing was uploaded', cfState.uploads === 0);

r = await call('POST', `${P}/cloudflare/connect`, { token: GOOD, replace: true }, t);
const conn = r.body;
ok('connect: 200, the site answers through the Worker', r.status === 200 && conn.check?.ok === true && /1\.0\.2/.test(conn.check.message), JSON.stringify(r.body).slice(0, 300));
const sc = cfState.scripts[pv.script];
ok('the Worker is in the account under the project’s name', !!sc && /^mint-edge-[a-f0-9]{8}$/.test(pv.script), pv.script);
ok('…an ES module, minified, with the Mint banner', sc?.type.startsWith('application/javascript+module') && sc.code.startsWith('// mint-edge 1.0.2') && !sc.code.includes('/** mint-edge') && sc.code.length < 8000, `${sc?.type} ${sc?.code.length}`);
const binds = Object.fromEntries((sc?.metadata.bindings || []).map(b => [b.name, b]));
ok('…MINT_KEY is the project key, as a secret', binds.MINT_KEY?.type === 'secret_text' && binds.MINT_KEY.text === KEY, JSON.stringify(binds.MINT_KEY));
ok('…a bypass secret for the before/after check', binds.BYPASS_SECRET?.type === 'secret_text' && binds.BYPASS_SECRET.text.length >= 20);
ok('…compatibility date and main module set', sc?.metadata.main_module === 'mint-edge.js' && !!sc.metadata.compatibility_date);
ok('…kept off workers.dev', cfState.subdomainOff === 1);
const ours = cfState.routes.filter(x => x.script === pv.script);
ok('both routes go to it, fail open', ours.length === 2 && ours.every(x => x.failOpen === true) && !cfState.routes.some(x => x.script === 'other-worker'), JSON.stringify(cfState.routes));
ok('the answer carries no token or secret', !JSON.stringify(conn).includes(GOOD) && !JSON.stringify(conn).includes(binds.BYPASS_SECRET?.text) && conn.cloudflare?.tokenEnds === GOOD.slice(-4), JSON.stringify(conn.cloudflare));

r = await call('GET', `/tenant/api/p/${project._id}/site-config`, null, t);
const c = r.body?.connection;
ok('site-config: mode cloudflare, the Worker’s safe part', c?.mode === 'cloudflare' && c.cloudflare?.zone === 'acme.test' && c.cloudflare.routes.length === 2 && c.cloudflare.version === '1.0.2' && c.cloudflare.updateAvailable === false, JSON.stringify(c?.cloudflare));
ok('site-config: no token or secret anywhere', !JSON.stringify(r.body).includes(GOOD) && !JSON.stringify(r.body).includes(binds.BYPASS_SECRET?.text) && !('token' in (c?.cloudflare || {})));
const saved = await db.collection(settingsColl).findOne({ _id: own[0]._id });
ok('stored: token and secret sealed (v1:…)', /^v1:/.test(saved.connection.cloudflare.token) && /^v1:/.test(saved.connection.cloudflare.bypass) && !JSON.stringify(saved).includes(GOOD));

r = await call('POST', `${P}/verify`, null, t);
ok('ownership: the Worker answering is proof', r.status === 200 && r.body?.checks?.worker === true && r.body.owned === true, JSON.stringify(r.body?.checks));

r = await call('POST', `${P}/cloudflare/check`, null, t);
ok('check: all good', r.status === 200 && r.body?.check?.ok === true, JSON.stringify(r.body?.check));
cfState.routes = cfState.routes.filter(x => x.pattern !== 'acme.test/*');
r = await call('POST', `${P}/cloudflare/check`, null, t);
ok('check: a route taken off in Cloudflare is named', r.status === 200 && r.body?.check?.ok === false && /acme\.test\/\* no longer goes/.test(r.body.check.message), r.body?.check?.message);

const secretBefore = binds.BYPASS_SECRET.text;
r = await call('POST', `${P}/cloudflare/update`, null, t);
const binds2 = Object.fromEntries((cfState.scripts[pv.script]?.metadata.bindings || []).map(b => [b.name, b]));
ok('update: uploaded again, same key and secret', r.status === 200 && cfState.uploads === 2 && binds2.MINT_KEY?.text === KEY && binds2.BYPASS_SECRET?.text === secretBefore, `${r.status} ${cfState.uploads}`);

r = await call('POST', `${P}/cloudflare/connect`, { token: GOOD }, t);
ok('connect again puts the missing route back (no other Worker now)', r.status === 200 && cfState.routes.filter(x => x.script === pv.script).length === 2, JSON.stringify(cfState.routes));

// A Worker that breaks the site comes off again.
r = await call('POST', `${P}/cloudflare/remove`, null, t);
ok('remove: 200, script gone, its routes gone', r.status === 200 && r.body?.removed === true && !cfState.scripts[pv.script] && !cfState.routes.some(x => x.script === pv.script), JSON.stringify(r.body).slice(0, 200));
ok('…www handed back to the owner’s own Worker it replaced', cfState.routes.some(x => x.pattern === 'www.acme.test/*' && x.script === 'other-worker') && !cfState.routes.some(x => x.pattern === 'acme.test/*'), JSON.stringify(cfState.routes));
r = await call('GET', `/tenant/api/p/${project._id}/site-config`, null, t);
ok('site-config: no Cloudflare part after remove', r.body?.connection?.cloudflare === null, JSON.stringify(r.body?.connection?.cloudflare));
const afterRemove = await db.collection(settingsColl).findOne({ _id: own[0]._id });
ok('stored: the token is forgotten', !afterRemove.connection.cloudflare);

siteFails = true;
r = await call('POST', `${P}/cloudflare/connect`, { token: GOOD }, t);
ok('connect when the site breaks through the Worker: 409 (needs replace first)', r.status === 409 && /other-worker/.test(r.body?.message), r.body?.message);
r = await call('POST', `${P}/cloudflare/connect`, { token: GOOD, replace: true }, t);
ok('…with replace: 409, Mint took the routes off again', r.status === 409 && /took the routes off/.test(r.body?.message) && !cfState.routes.some(x => x.script === pv.script), `${r.status} ${r.body?.message}`);
ok('…www back on the owner’s own Worker', cfState.routes.some(x => x.pattern === 'www.acme.test/*' && x.script === 'other-worker'), JSON.stringify(cfState.routes));
siteFails = false;

r = await call('POST', `${P}/cloudflare/update`, null, t);
ok('update with nothing connected: 404', r.status === 404, String(r.status));

await mongo.close();
cf.close();
site.close();
done();
