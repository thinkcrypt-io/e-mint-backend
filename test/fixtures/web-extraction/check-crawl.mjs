// A whole crawl of a small website served here, with the traps real ones have (docs/web-extraction WX-02).
// Usage: npm run build && MONGO_CONNECTION_URI=mongodb://127.0.0.1:<port>/<scratch db> node test/fixtures/web-extraction/check-crawl.mjs
// The database must be on this machine: its web-extractions and web-pages for this site are deleted at the end.
import http from 'http';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { pathToFileURL, fileURLToPath } from 'url';
import mongoose from 'mongoose';

const uri = process.env.MONGO_CONNECTION_URI || '';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) throw new Error('Point MONGO_CONNECTION_URI at a scratch database on this machine.');
process.env.DOC_EXTRACT_MODE = 'worker'; // this script plays the worker
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.env.DIST || 'dist');
const load = f => import(pathToFileURL(path.join(dist, 'library', f)).href);

const foot = '<footer><a href="/">Home</a><a href="/contact">Contact</a><a href="/missing">Old page</a></footer>';
const nav = '<nav><a href="/">Home</a><a href="/tea/">Tea</a><a href="/tea?utm_source=nav">Tea</a><a href="/old">Old</a><a href="/logout">Log out</a></nav>';
const page = (title, body, head = '') => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="About ${title}">${head}</head><body>${nav}<main>${body}</main><div class="strip"><p>Free delivery inside Dhaka on every order over 1,000 taka.</p></div>${foot}</body></html>`;
const long = n => `<p>${Array.from({ length: 60 }, (_, i) => `word${n}x${i}`).join(' ')}</p>`;
let hits = {};
let busyOnce = true;
let loggedOut = false;
const pdf = fs.readFileSync(path.join(here, '../doc-extraction/layout.pdf'));
const server = http.createServer(async (req, res) => {
	const u = new URL(req.url, 'http://x');
	hits[req.url] = (hits[req.url] || 0) + 1;
	const html = (s, code = 200, h = {}) => (res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', ...h }), res.end(s));
	const base = `http://${req.headers.host}`;
	if (u.pathname === '/robots.txt') return res.writeHead(200, { 'content-type': 'text/plain' }), res.end(`User-agent: *\nDisallow: /secret\nSitemap: ${base}/maps/index.xml`);
	if (u.pathname === '/maps/index.xml') return res.writeHead(200, { 'content-type': 'text/xml' }), res.end(`<sitemapindex><sitemap><loc>${base}/maps/a.xml.gz</loc></sitemap></sitemapindex>`);
	if (u.pathname === '/maps/a.xml.gz') return res.writeHead(200, { 'content-type': 'application/gzip' }), res.end(zlib.gzipSync(`<urlset><url><loc>${base}/</loc></url><url><loc>${base}/tea</loc></url><url><loc>${base}/alone</loc></url><url><loc>${base}/gone</loc></url></urlset>`));
	if (u.pathname === '/') await new Promise(r => setTimeout(r, 150)); // the slowest page, so others would finish first
	if (u.pathname === '/') return html(page('Tea House', `<h1>Tea House</h1>${long(1)}<a href="/app">App</a><a href="/secret/x">Secret</a><a href="/busy">Busy</a><a href="/list?color=1">Colours</a><a href="/files/layout.pdf">Brochure</a><a href="/files/broken.pdf">Broken file</a><a href="/away">Away</a><a href="https://other.test/x">Partner</a>`));
	if (u.pathname === '/tea/') return html('', 301, { location: '/tea' });
	if (u.pathname === '/tea') return html(page('Tea', `<h1>Tea</h1>${long(2)}<a href="/tea-copy">copy</a><a href="/tea-twin">twin</a><h2>Delivery</h2>`));
	if (u.pathname === '/tea-copy') return html(page('Tea', `<h1>Tea</h1>${long(2)}`, '<link rel="canonical" href="/tea">'));
	if (u.pathname === '/tea-twin') return html(page('Tea', `<h1>Tea</h1>${long(2)}<a href="/">x</a><h2>Delivery</h2>`).replace('/a>', '/a>'));
	if (u.pathname === '/old') return html('', 302, { location: '/contact' });
	if (u.pathname === '/away') return html('', 302, { location: 'https://other.test/' });
	if (u.pathname === '/contact') return html(page('Contact', `<h1>Contact</h1>${long(3)}<a href="mailto:hi@tea.test">Email</a><a href="tel:01711000000">Call</a>`));
	if (u.pathname === '/alone') return html(page('Contact', `<p>Short.</p>`));
	if (u.pathname === '/app') return html('<html><head><title>App</title></head><body><div id="root"></div><script src="/x.js"></script></body></html>');
	if (u.pathname === '/logout') return (loggedOut = true), html('bye');
	if (u.pathname === '/busy') return busyOnce ? ((busyOnce = false), html('later', 429, { 'retry-after': '1' })) : html(page('Busy', `<h1>Busy</h1>${long(4)}`));
	if (u.pathname === '/list') return html(page(`List ${u.search}`, `<h1>List</h1>${long(u.search)}<a href="/list?color=${Number(u.searchParams.get('color')) + 1}">more</a><a href="/loop">loop</a>`));
	if (u.pathname === '/loop') return html('', 302, { location: '/loop2' });
	if (u.pathname === '/loop2') return html('', 302, { location: '/loop' });
	if (u.pathname === '/files/layout.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }), res.end(pdf);
	if (u.pathname === '/files/broken.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }), res.end('not a pdf');
	return html(page('Not found', '<h1>Not found</h1>'), 404);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const host = `127.0.0.1:${server.address().port}`;
process.env.WEB_EXTRACT_TEST_HOST = host;

const { startSite, runNextWeb, stopSite, rereadSite, deleteSite, requeueStaleWeb } = await load('functions/webExtract/crawl.js');
const Runs = (await load('models/tenancy/webExtraction.model.js')).default;
const Pages = (await load('models/tenancy/webPage.model.js')).default;
await mongoose.connect(uri);
await Promise.all([Runs.init(), Pages.init()]);

let bad = 0;
const ok = (name, pass, got) => {
	if (!pass) bad += 1;
	console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : ` → ${JSON.stringify(got)?.slice(0, 700)}`}`);
};
const drain = async id => {
	for (let i = 0; i < 60; i++) {
		const did = await runNextWeb('w1', id);
		const d = await Runs.findById(id).lean();
		if (!d || ['done', 'failed'].includes(d.status)) return d;
		if (!did) await new Promise(r => setTimeout(r, 300));
	}
	return Runs.findById(id).lean();
};
const P = async (id, key) => Pages.findOne({ run: id, key }).lean();
const ids = [];
try {
	let run = await startSite(host.replace(/^/, 'http://'), { maxPages: 200 });
	ids.push(run._id);
	const id = run._id;
	// Two workers at once: only one gets it.
	const both = await Promise.all([runNextWeb('w1', id), runNextWeb('w2', id)]);
	ok('two workers, one takes it', both.filter(Boolean).length === 1, both);
	let d = await drain(id);
	ok('finishes', d.status === 'done', d);
	ok('came back after “too many requests”', (await P(id, '/busy')).outcome === 'ok' && d.slow, await P(id, '/busy'));
	ok('sitemap index and .gz read', d.site.sitemap.pages === 4 && d.site.robots.found, d.site);
	ok('robots.txt followed', (await P(id, '/secret/x')).outcome === 'blocked' && !hits['/secret/x']);
	ok('never logs out', !loggedOut && !(await P(id, '/logout')));
	ok('one page for /tea, /tea/ and /tea?utm', hits['/tea'] + (hits['/tea/'] || 0) + (hits['/tea?utm_source=nav'] || 0) <= 2, hits);
	const old = await P(id, '/old');
	ok('redirect kept, target read once', old.outcome === 'redirect' && (await P(id, '/contact')).outcome === 'ok', old);
	ok('redirect away isn’t followed', (await P(id, '/away')).outcome === 'redirect' && (await P(id, '/away')).to === 'https://other.test/');
	ok('redirect circle', (await P(id, '/loop')).outcome === 'unreachable', await P(id, '/loop'));
	ok('at most 20 versions of a page', (await Pages.countDocuments({ run: id, key: /^\/list/ })) === 20 && d.notes.some(n => n.includes('/list')), d.notes);
	const home = await P(id, '/');
	ok('broken page found with who links to it', (await P(id, '/missing')).outcome === 'broken' && home.issues.includes('broken_links') && home.brokenLinks.some(l => l.url.endsWith('/missing') && l.text === 'Old page'), home.issues);
	ok('copy by canonical, no complaint; twin with the same text, a problem', (await P(id, '/tea-copy')).duplicateOf && !(await P(id, '/tea-copy')).issues.includes('duplicate_content') && !(await P(id, '/tea-copy')).chunks.length, (await P(id, '/tea-copy')).issues);
	const twin = await P(id, '/tea-twin');
	ok('twin', twin.issues.includes('duplicate_content') || twin.issues.includes('duplicate_title'), twin.issues);
	const shared = await P(id, '#shared');
	ok('the delivery strip is kept once', shared?.blocks[0].text.startsWith('Free delivery') && !shared.blocks.some(b => b.type === 'heading') && !JSON.stringify(home.chunks).includes('Free delivery'), shared?.blocks);
	ok('chunks name their page', home.chunks[0].heading[0] === 'Tea House', home.chunks[0]);
	ok('page in the sitemap that nothing links to', (await P(id, '/alone')).issues.includes('not_linked') && (await P(id, '/alone')).issues.includes('thin') && (await P(id, '/alone')).issues.includes('missing_h1'), (await P(id, '/alone')).issues);
	ok('repeated title', (await P(id, '/alone')).issues.includes('duplicate_title'));
	ok('sitemap page that is gone', (await P(id, '/gone')).outcome === 'broken');
	ok('JavaScript page marked', (await P(id, '/app')).issues.includes('needs_js') && d.issues.needs_js === 1);
	const file = await P(id, '/files/layout.pdf');
	ok('linked PDF read', file.outcome === 'ok' && file.chunks.length > 0 && file.words > 50, file);
	ok('a broken PDF says so', (await P(id, '/files/broken.pdf')).outcome === 'unreadable' && (await P(id, '/files/broken.pdf')).reason, await P(id, '/files/broken.pdf'));
	ok('facts', d.facts.emails[0]?.value === 'hi@tea.test' && d.facts.phones[0]?.value === '01711000000' && d.facts.languages[0]?.value === 'en', d.facts);
	const read = await Pages.countDocuments({ run: id, kind: 'page', outcome: 'ok' });
	ok('numbers add up', d.stats.pages === read && !(await Pages.countDocuments({ run: id, state: 'queued' })), d.stats);

	ok('menu pages come before pages found deeper', home.depth === 0 && (await P(id, '/contact')).order <= 1 && (await P(id, '/missing')).order === 1 && (await P(id, '/tea')).order === 1, [(await P(id, '/missing')).order, (await P(id, '/tea')).order]);

	// Read again with a limit
	busyOnce = false;
	await rereadSite(id, { maxPages: 5, files: false });
	d = await drain(id);
	ok('page limit', d.status === 'done' && d.stats.pages + d.stats.broken + d.stats.unreachable === 5 && d.stats.skipped > 0 && d.notes.some(n => n.includes('limit of 5')) && d.stats.filesFound === 0, [d.stats, d.notes]);

	// A worker that died mid-way
	await rereadSite(id, { maxPages: 200 });
	await Runs.updateOne({ _id: id }, { $set: { lockedBy: 'dead', lockedAt: new Date(Date.now() - 10 * 60e3), status: 'running', stage: 'start' } });
	ok('locked by another worker', (await runNextWeb('w1', id)) === false);
	await requeueStaleWeb();
	d = await drain(id);
	ok('carries on after a dead worker', d.status === 'done' && d.stats.pages === read, d.stats);

	// Read again while the site is down: the old pages stay
	const real = server.listeners('request')[0];
	server.removeAllListeners('request');
	server.on('request', (q, s) => (s.writeHead(500), s.end()));
	await rereadSite(id, {});
	d = await drain(id);
	ok('site down: last reading kept, with the reason', d.status === 'done' && d.error.includes('500') && d.stats?.pages === read && (await Pages.countDocuments({ run: id })) > 20, [d.status, d.error]);
	server.removeAllListeners('request');
	server.on('request', real);

	// Stop and delete
	await rereadSite(id, {});
	await stopSite(id);
	d = await drain(id);
	ok('read again, then stopped at once: last reading kept', d.status === 'done' && d.stats?.pages === read && d.error.includes('Stopped') && d.took > 0, [d.status, d.error, d.stats]);
	await rereadSite(id, {});
	const going = runNextWeb('w1', id);
	while (!(await Pages.countDocuments({ run: id, state: 'queued' }))) await new Promise(r => setTimeout(r, 5));
	await stopSite(id);
	await going;
	d = await drain(id);
	ok('stopped half-way: what was read is kept and checked', d.status === 'done' && d.stats.pages > 0 && !!d.issues, [d.status, d.stats]);
	const two = await startSite(`http://${host}/tea`, {});
	ids.push(two._id);
	await stopSite(two._id);
	d = await drain(two._id);
	ok('stopped before it began', d.status === 'failed' && d.error.includes('Stopped'), d.error);
	await rereadSite(two._id, {});
	const slice = runNextWeb('w1', two._id);
	await new Promise(r => setTimeout(r, 60));
	await deleteSite(two._id);
	await slice;
	ok('deleted while being read leaves nothing', !(await Pages.countDocuments({ run: two._id })) && !(await Runs.countDocuments({ _id: two._id })), await Pages.countDocuments({ run: two._id }));

	for (const [what, url, says] of [['nothing there', 'http://127.0.0.1:9/', 'private'], ['no such name', 'https://no-such-site-9f3a.invalid/', 'spelling']]) {
		const x = await startSite(url, {});
		ids.push(x._id);
		const y = await drain(x._id);
		ok(`fails clearly: ${what}`, y.status === 'failed' && y.error.includes(says), y.error);
	}
	ok('refuses rubbish', await startSite('not a site', {}).then(() => false, e => e.status === 400));
} finally {
	await Runs.deleteMany({ _id: { $in: ids } });
	await Pages.deleteMany({ run: { $in: ids } });
	await mongoose.disconnect();
	server.close();
}
console.log(bad ? `\n${bad} FAILED` : '\nALL PASS');
process.exit(bad ? 1 : 0);
