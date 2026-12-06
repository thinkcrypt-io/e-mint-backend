// Connect Vercel (docs/site-connect SC-18): Mint writes its routing rules into the owner's own Vercel project with
// their token — Mint's rules first, theirs kept exactly — and syncs, checks and removes them. Runs against a stand-in
// Vercel API and a stand-in site on this machine. The server under test needs VERCEL_API_BASE=http://127.0.0.1:<VC_PORT>
// (and VERCEL_CHECK_WAIT_MS=150 to keep it quick), and SMOKE_MONGO for the scratch database (the site's hostnames are
// set there, as a real domain can't point here).
import { createServer } from 'node:http';
import { call, ok, done, ROOT } from './lib.mjs';
const SMOKE_MONGO = process.env.SMOKE_MONGO;
if (!SMOKE_MONGO || !/127\.0\.0\.1|localhost/.test(SMOKE_MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const VC_PORT = Number(process.env.VC_PORT || 5094);
const SITE_PORT = Number(process.env.SITE_PORT || 5095);
const { MongoClient } = await import(process.env.MONGODB_DRIVER || 'mongodb');

const GOOD = 'vercel-good-token-0123456789';

/* ---------------------------------------------------------------- stand-in Vercel */
const OWN = { id: 'own-1', name: 'Own API', route: { src: '^/api/(.*)$', dest: 'https://backend.example/$1' }, srcSyntax: 'regex', description: 'theirs' };
const vs = { live: [OWN], staged: null, ownerStaged: false, n: 0, puts: 0, promotes: 0, max: 100 };
const send = (res, status, body) => {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(body));
};
const vercel = createServer(async (req, res) => {
	const url = new URL(req.url, 'http://x');
	const chunks = [];
	for await (const c of req) chunks.push(c);
	const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
	if (req.headers.authorization !== `Bearer ${GOOD}`) return send(res, 403, { error: { code: 'forbidden', message: 'Not authorized' } });
	const team = url.searchParams.get('teamId') || '';
	const p = url.pathname;
	if (p === '/v2/teams') return send(res, 200, { teams: [{ id: 'team_a', name: 'Acme team', slug: 'acme' }], pagination: { next: null } });
	if (p === '/v10/projects') {
		// Two pages in the team, so paging (`until`) is followed.
		if (team !== 'team_a') return send(res, 200, { projects: [], pagination: { next: null } });
		if (!url.searchParams.get('until'))
			return send(res, 200, { projects: [{ id: 'prj_other', name: 'other', targets: { production: { alias: ['other.test'] } } }], pagination: { next: 111 } });
		if (url.searchParams.get('until') !== '111') return send(res, 400, { error: { message: 'bad until' } });
		return send(res, 200, { projects: [{ id: 'prj_1', name: 'acme-site', targets: { production: { alias: ['acme.test', 'www.acme.test', 'acme-site.vercel.app'] } } }], pagination: { next: null } });
	}
	if (!p.startsWith('/v1/projects/prj_1/') || team !== 'team_a') return send(res, 404, { error: { code: 'not_found', message: `no ${req.method} ${p}` } });
	if (p.endsWith('/routes/versions') && req.method === 'GET')
		return send(res, 200, { versions: [{ id: 'live', isLive: true }, ...(vs.staged || vs.ownerStaged ? [{ id: vs.staged?.id || 'theirs', isStaging: true }] : [])] });
	if (p.endsWith('/routes/versions') && req.method === 'POST') {
		if (!body.id) return send(res, 400, { error: { message: 'missing required property `id`' } });
		if (body.action === 'promote' && vs.staged?.id === body.id) {
			vs.live = vs.staged.routes;
			vs.staged = null;
			vs.promotes++;
			return send(res, 200, { version: { id: body.id } });
		}
		return send(res, 400, { error: { message: 'no such staged version' } });
	}
	if (p.endsWith('/routes') && req.method === 'GET')
		return send(res, 200, { routes: vs.live.map(r => ({ ...r, staged: false, routeType: r.route.status ? 'set_status' : 'rewrite' })), limit: { maxRoutes: vs.max, currentRoutes: vs.live.length } });
	if (p.endsWith('/routes') && req.method === 'PUT') {
		if (!body.overwrite) return send(res, 400, { error: { message: 'test expects overwrite' } });
		if ((body.routes || []).some(r => 'staged' in r || 'routeType' in r)) return send(res, 400, { error: { message: 'read-only fields sent back' } });
		vs.staged = { id: `v${++vs.n}`, routes: body.routes };
		vs.puts++;
		return send(res, 200, { version: { id: vs.staged.id, ruleCount: body.routes.length } });
	}
	send(res, 404, { error: { message: `no ${req.method} ${p}` } });
});
await new Promise(r => vercel.listen(VC_PORT, '127.0.0.1', r));

/* ---------------------------------------------------------------- stand-in site */
// Answers as Vercel would with the live rules: the mark header when mint-mark is in.
let siteFails = false;
const site = createServer((req, res) => {
	const mark = vs.live.find(r => r.id === 'mint-mark')?.route.headers?.['x-mint-edge'];
	if (mark && siteFails) {
		res.writeHead(500, { 'content-type': 'text/plain' });
		return res.end('error');
	}
	res.writeHead(200, { 'content-type': 'text/html', ...(mark && { 'x-mint-edge': mark }) });
	res.end('<!doctype html><html><head><title>Acme</title></head><body><h1>Acme</h1></body></html>');
});
await new Promise(r => site.listen(SITE_PORT, '127.0.0.1', r));

const ids = () => vs.live.map(r => r.id);
const rule = id => vs.live.find(r => r.id === id);

/* ---------------------------------------------------------------- the project */
const stamp = Date.now();
let r = await call('POST', '/tenant/api/auth/register', { name: 'Vera Vercel', email: `vera${stamp}@example.com`, password: 'tenant-pass-123', organization: `Vercel ${stamp}`, country: 'BD' });
const t = r.body?.token;
r = await call('POST', '/tenant/api/projects', { name: 'Acme SEO', type: 'website', edition: 'seo' }, t);
const project = r.body;
ok('an SEO project', r.status === 200 && !!project?._id, JSON.stringify(r.body).slice(0, 200));
const PP = path => `/tenant/api/p/${project._id}${path}`;
const P = PP('/seo-setup');
r = await call('GET', PP('/project-key'), null, t);
const KEY = r.body?.apiKey;

r = await call('GET', `${P}/vercel`, null, t);
ok('the token page link', r.status === 200 && r.body?.tokenUrl === 'https://vercel.com/account/settings/tokens', JSON.stringify(r.body));
r = await call('POST', `${P}/vercel/preview`, { token: GOOD }, t);
ok('preview before an address: 400', r.status === 400 && /address first/.test(r.body?.message), JSON.stringify(r.body));

r = await call('POST', `${P}/detect`, { url: `http://127.0.0.1:${SITE_PORT}` }, t);
ok('step 1: the address is looked at', r.status === 200, JSON.stringify(r.body).slice(0, 200));
const mongo = await MongoClient.connect(SMOKE_MONGO);
const db = mongo.db();
const colls = (await db.listCollections().toArray()).map(c => c.name).filter(n => /websitesettings/i.test(n));
const filter = { 'connection.siteUrl': `http://127.0.0.1:${SITE_PORT}` };
let settingsColl = null;
let own = null;
for (const name of colls) {
	const found = await db.collection(name).find(filter).sort({ updatedAt: -1 }).limit(1).toArray();
	if (found[0] && (!own || found[0].updatedAt > own.updatedAt)) [settingsColl, own] = [name, found[0]];
}
await db.collection(settingsColl).updateOne({ _id: own._id }, { $set: { 'connection.hostnames': ['acme.test', 'www.acme.test'] } });
ok('hostnames set to acme.test (scratch DB)', !!settingsColl, settingsColl);

// Pages added to SEO (Mint's), a draft and one not added; redirects; robots from Mint.
const page = async (name, path, status = 'published', seo = true) => {
	const p = (await call('POST', PP('/pages'), { name, path, status }, t)).body?.doc;
	if (seo) await call('POST', PP('/seo'), { page: p?._id, seo: { metaTitle: `${name} — Acme` } }, t);
	return p;
};
await page('Home', '/');
await page('About', '/about');
await page('Post', '/blog/first-post');
await page('Draft', '/draft', 'draft');
await page('Contact', '/contact', 'published', false);
r = await call('PUT', PP('/site-config'), { redirects: [{ from: '/old', to: '/about' }, { from: '/temp/', to: 'https://example.com/x', permanent: false }], edge: { robots: true } }, t);
ok('redirects and the robots switch saved', r.status === 200, JSON.stringify(r.body).slice(0, 200));

r = await call('POST', `${P}/vercel/preview`, { token: 'short' }, t);
ok('a token that is too short: 400', r.status === 400 && /Paste the token/.test(r.body?.message), r.body?.message);
r = await call('POST', `${P}/vercel/preview`, { token: 'wrong-token-0123456789abcdef' }, t);
ok('a token Vercel refuses: 400, plain words', r.status === 400 && /can’t see a Vercel project|doesn’t accept|can’t reach/.test(r.body?.message), r.body?.message);

r = await call('POST', `${P}/vercel/preview`, { token: GOOD }, t);
const pv = r.body;
ok('preview: the team and project serving the site (second page of projects)', r.status === 200 && pv.team === 'Acme team' && pv.project === 'acme-site' && pv.domains.join() === 'acme.test,www.acme.test', JSON.stringify(pv));
ok('preview: what Mint adds — previews for 3 pages, 2 redirects, robots; their 1 rule', pv.previewPages === 3 && pv.adds.length === 7 && pv.theirs === 1 && pv.adds.some(a => /robots/.test(a)), JSON.stringify(pv.adds));
ok('preview changes nothing in the project', vs.puts === 0 && ids().join() === 'own-1');

vs.ownerStaged = true;
r = await call('POST', `${P}/vercel/connect`, { token: GOOD }, t);
ok('connect while the owner has unpublished rule changes: 409, nothing written', r.status === 409 && /aren’t published yet/.test(r.body?.message) && vs.puts === 0, r.body?.message);
vs.ownerStaged = false;

r = await call('POST', `${P}/vercel/connect`, { token: GOOD }, t);
const conn = r.body;
ok('connect: 200, the site answers with the mark', r.status === 200 && conn.check?.ok === true && /vercel-1/.test(conn.check.message), JSON.stringify(r.body).slice(0, 300));
ok('one version staged and published', vs.puts === 1 && vs.promotes === 1 && !vs.staged);
ok('Mint’s rules first, theirs last and unchanged', ids()[0] === 'mint-mark' && ids().at(-1) === 'own-1' && JSON.stringify(rule('own-1')) === JSON.stringify(OWN), ids().join());
ok('the mark on every answer, continuing', rule('mint-mark')?.route.continue === true && rule('mint-mark').route.headers['x-mint-edge'] === 'vercel-1');
ok('tracker script and calls to Mint, first party', /\/public\/track\.js$/.test(rule('mint-trackjs')?.route.dest) && rule('mint-api')?.route.transforms?.[0]?.args === 'vercel-1' && /\/public\/api\/\$1$/.test(rule('mint-api').route.dest), JSON.stringify(rule('mint-api')));
ok('robots from Mint with the key; no sitemap (switch off)', rule('mint-robots')?.route.dest.endsWith(`/site/robots.txt?apiKey=${KEY}`) && !rule('mint-sitemap'), rule('mint-robots')?.route.dest);
ok('redirects: 301 and 302, trailing slash either way', rule('mint-redirect-1')?.route.status === 301 && rule('mint-redirect-1').route.src === '^/old/?$' && rule('mint-redirect-2')?.route.status === 302 && rule('mint-redirect-2').route.src === '^/temp/?$', JSON.stringify([rule('mint-redirect-1'), rule('mint-redirect-2')]));
const prev = rule('mint-preview-1')?.route;
const src = new RegExp(prev?.src || 'x^');
ok('previews: the 3 pages added to SEO, not the draft or the page not added', src.test('/') && src.test('/about') && src.test('/about/') && src.test('/blog/first-post') && !src.test('/contact') && !src.test('/draft') && !src.test('/aboutx'), prev?.src);
const bots = new RegExp(prev?.has?.[0]?.value.replace('(?i)', '') || 'x^', 'i');
ok('previews: link-preview bots only — never Googlebot or Bingbot', bots.test('facebookexternalhit/1.1') && bots.test('Twitterbot/1.0') && bots.test('WhatsApp/2.23') && !bots.test('Googlebot/2.1') && !bots.test('bingbot/2.0') && !bots.test('Mozilla/5.0 Chrome'), prev?.has?.[0]?.value);
ok('previews: rewritten to the head-only page', prev?.dest.includes('/site/head?format=page&path=/$1&apiKey='), prev?.dest);
ok('the answer carries no token', !JSON.stringify(conn).includes(GOOD) && conn.vercel?.tokenEnds === GOOD.slice(-4) && conn.vercel.rules === 7, JSON.stringify(conn.vercel));

r = await call('GET', PP('/site-config'), null, t);
const c = r.body?.connection;
ok('site-config: mode vercel, the safe part', c?.mode === 'vercel' && c.vercel?.project === 'acme-site' && c.vercel.previewPages === 3 && !('token' in c.vercel), JSON.stringify(c?.vercel));
ok('site-config: no token anywhere', !JSON.stringify(r.body).includes(GOOD));
const saved = await db.collection(settingsColl).findOne({ _id: own._id });
ok('stored: token sealed (v1:…)', /^v1:/.test(saved.connection.vercel.token) && !JSON.stringify(saved).includes(GOOD));

r = await call('POST', `${P}/verify`, null, t);
ok('ownership: the mark answering is proof', r.status === 200 && r.body?.checks?.worker === true && r.body.owned === true, JSON.stringify(r.body?.checks));

// The head-only page link-preview bots get.
const hp = await fetch(`${ROOT}/public/api/site/head?format=page&path=/about&apiKey=${KEY}`);
const html = await hp.text();
ok('format=page: a whole head-only page, noindex', hp.status === 200 && /text\/html/.test(hp.headers.get('content-type')) && hp.headers.get('x-robots-tag') === 'noindex' && html.startsWith('<!doctype html>') && /<title>About — Acme<\/title>/.test(html) && /<body><\/body>/.test(html), html.slice(0, 300));

// /track through the rewrite: the visitor's address from Vercel.
r = await fetch(`${ROOT}/public/api/track?apiKey=${KEY}`, {
	method: 'POST',
	headers: { 'content-type': 'text/plain', origin: 'https://acme.test', 'x-mint-edge': 'vercel-1', 'x-vercel-forwarded-for': '203.0.113.9', 'user-agent': 'Mozilla/5.0 Chrome/120' },
	body: JSON.stringify({ events: [{ type: 'pageview', path: '/about', url: 'https://acme.test/about' }] }),
});
ok('/track through Vercel: accepted', r.status === 202);

// Sync: nothing changed → no new version; a new redirect → one version.
const putsBefore = vs.puts;
r = await call('POST', `${P}/check`.replace('/check', '/vercel/check'), null, t);
ok('check: all good', r.status === 200 && r.body?.check?.ok === true, JSON.stringify(r.body?.check));
r = await call('PUT', PP('/site-config'), { redirects: [{ from: '/old', to: '/about' }] }, t);
await new Promise(x => setTimeout(x, 600));
ok('saving redirects syncs the rules (one redirect now)', vs.puts === putsBefore + 1 && !!rule('mint-redirect-1') && !rule('mint-redirect-2') && ids().at(-1) === 'own-1', ids().join());
r = await call('POST', `${P}/vercel/sync`, null, t);
ok('Sync now: 200', r.status === 200 && r.body?.vercel?.rules === 6, JSON.stringify(r.body?.vercel));

// Pause Mint: only the header-only mark stays, so the daily check doesn't flag a paused site.
r = await call('PUT', PP('/site-config'), { edge: { bypass: true } }, t);
await new Promise(x => setTimeout(x, 600));
ok('paused: only the mark and their rule left', ids().join() === 'mint-mark,own-1', ids().join());
r = await call('POST', `${P}/vercel/check`, null, t);
ok('paused: check still finds the site', r.status === 200 && r.body?.check?.ok === true, JSON.stringify(r.body?.check));
r = await call('PUT', PP('/site-config'), { edge: { bypass: false } }, t);
await new Promise(x => setTimeout(x, 600));
ok('resumed: the rules are back', ids().length === 7 && !!rule('mint-trackjs') && ids().at(-1) === 'own-1', ids().join());

// The rules taken out by hand in Vercel.
vs.live = [OWN];
r = await call('POST', `${P}/vercel/check`, null, t);
ok('check: rules gone is named', r.status === 200 && r.body?.check?.ok === false && /aren’t in your Vercel project/.test(r.body.check.message), r.body?.check?.message);
r = await call('POST', `${P}/vercel/sync`, null, t);
ok('Sync now puts them back', r.status === 200 && ids()[0] === 'mint-mark' && ids().at(-1) === 'own-1');

// Room: Vercel's limit leaves Mint 4 rules → core 4 (mark, tracker, api, robots) and nothing else.
vs.max = 5;
r = await call('POST', `${P}/vercel/sync`, null, t);
ok('a near-full project: redirects and previews cut, said plainly', r.status === 200 && r.body?.vercel?.rules === 4 && r.body.vercel.cut.pages === 3 && r.body.vercel.cut.redirects === 1, JSON.stringify(r.body?.vercel));
vs.max = 3;
r = await call('POST', `${P}/vercel/sync`, null, t);
ok('a full project: 409 says the limit', r.status === 409 && /Vercel allows 3\. Mint needs room for 4/.test(r.body?.message), r.body?.message);
vs.max = 100;

// Remove: Mint's rules out, theirs stay; token forgotten.
r = await call('POST', `${P}/vercel/remove`, null, t);
ok('remove: 200, only the owner’s rule left', r.status === 200 && r.body?.removed === true && ids().join() === 'own-1', JSON.stringify(r.body).slice(0, 200));
const afterRemove = await db.collection(settingsColl).findOne({ _id: own._id });
ok('stored: the token is forgotten', !afterRemove.connection.vercel);

// A site that breaks with the rules in: they come off again.
siteFails = true;
r = await call('POST', `${P}/vercel/connect`, { token: GOOD }, t);
ok('connect when the site breaks: 409, Mint took its rules off again', r.status === 409 && /took them off again/.test(r.body?.message) && ids().join() === 'own-1', `${r.status} ${r.body?.message}`);
siteFails = false;

r = await call('POST', `${P}/vercel/sync`, null, t);
ok('sync with nothing connected: 404', r.status === 404, String(r.status));

await mongo.close();
vercel.close();
site.close();
done();
