// Ticking a website's contents and writing its knowledge base (docs/web-extraction WX-05, 06, 10, 11), with a small
// website and a stand-in for Anthropic served here: nothing real is read, sent or paid for.
// Usage: npm run build && MONGO_CONNECTION_URI=mongodb://127.0.0.1:<port>/<scratch db> node test/fixtures/web-extraction/check-knowledge.mjs
import http from 'http';
import path from 'path';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';

const uri = process.env.MONGO_CONNECTION_URI || '';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) throw new Error('Point MONGO_CONNECTION_URI at a scratch database on this machine.');
process.env.DOC_EXTRACT_MODE = 'worker'; // this script plays the worker
process.env.SECRET_ENCRYPTION_KEY ||= 'scratch-only-encryption-key';
process.env.JWT_PRIVATE_KEY ||= 'scratch-only-secret-value';
const load = f => import(pathToFileURL(path.join(path.resolve(process.env.DIST || 'dist'), f)).href);

/* ---- the website */
const say = (n, w = 40) => Array.from({ length: w }, (_, i) => `word${n}x${i}`).join(' ');
let faqAnswer = 'Delivery takes 3 days inside Dhaka.';
let gone = false, moved = false, down = false, extra = false;
const wrap = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main>${body}</main><p>Shop 12, Mirpur Road, Dhaka. Open 9am to 9pm every single day.</p></body></html>`;
const site = http.createServer((req, res) => {
	const p = new URL(req.url, 'http://x').pathname;
	const html = (s, code = 200, h = {}) => (res.writeHead(code, { 'content-type': 'text/html', ...h }), res.end(s));
	if (p === '/') return html(wrap('Shop', `<h1>Shop</h1><p>${say('home')}</p><a href="/faq">FAQ</a><a href="/about">About</a><a href="/team">Team</a>${[1, 2, 3, 4, 5, 6].map(i => `<a href="/product/${i}">P${i}</a>`).join('')}${extra ? '<a href="/product/7">P7</a>' : ''}${moved ? '<a href="/about-us">About us</a>' : ''}`));
	if (p === '/faq') return html(wrap('FAQ', `<h1>Questions</h1><h2>How long is delivery?</h2><p>${faqAnswer}</p><h2>Can I return it?</h2><p>Yes, within 7 days. ${say('ret', 20)}</p><h2>Do you gift wrap?</h2><p>Yes, for 50 taka.</p>`));
	if (p === '/about') return moved ? html('', 301, { location: '/about-us' }) : html(wrap('About', `<h1>About us</h1><p>${say('about')}</p>`));
	if (p === '/about-us') return html(wrap('About', `<h1>About us</h1><p>${say('about')} since 1999</p>`));
	if (p === '/team') return gone ? html('no', 404) : down ? html('later', 500) : html(wrap('Team', `<h1>Team</h1><p>${say('team')}</p>`));
	const n = /^\/product\/(\d)$/.exec(p)?.[1];
	if (n && (n < 7 || extra)) return html(wrap(`Product ${n}`, `<h1>Product ${n}</h1><p>Price ${n}00 taka. ${say(`prod${n}`, 60)}</p>`));
	return html('no', 404);
});
await new Promise(r => site.listen(0, '127.0.0.1', r));
const host = `127.0.0.1:${site.address().port}`;
process.env.WEB_EXTRACT_TEST_HOST = host;

/* ---- the stand-in for Anthropic: one fact for each chunk, and a wrong number on the gift-wrap one */
let mode = 'ok', wait = 0, asked = [];
const ai = http.createServer((req, res) => {
	let b = '';
	req.on('data', c => (b += c)).on('end', () => {
		const body = JSON.parse(b);
		const text = body.messages[0].content;
		asked.push({ text, system: body.system });
		const send = (code, o) => setTimeout(() => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(o))), wait);
		if (mode === 'badkey') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid' } });
		if (mode === 'lose' && text.includes('Product 3')) return send(200, { type: 'message', stop_reason: 'max_tokens', content: [], usage: { input_tokens: 10, output_tokens: 5 } });
		const chunks = [...text.matchAll(/^\[(\w+)\][^\n]*\n([\s\S]*?)(?=\n\n\[|\n\n=== |(?![\s\S]))/gm)];
		const entries = chunks.flatMap(([, id, t]) => [
			{ kind: 'fact', title: `About ${t.trim().split(/\s+/).slice(0, 4).join(' ')}`, content: t.includes('gift') ? 'Costs 9900 taka' : t.slice(0, 120), chunks: [id] },
			{ kind: 'qa', title: 'The same question?', content: t.slice(0, 60), chunks: [`[${id}]`] },
		]);
		if (entries[0]) entries.push({ kind: 'fact', title: 'No chunk named', content: chunks[0][2].slice(0, 100), chunks: [] });
		send(200, { type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ entries }) }], usage: { input_tokens: 1000, output_tokens: 100 } });
	});
});
await new Promise(r => ai.listen(0, '127.0.0.1', r));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${ai.address().port}`;

const express = (await import('express')).default;
const jwt = (await import('jsonwebtoken')).default;
await mongoose.connect(uri);
const { rereadSite, runNextWeb, startSite } = await load('library/functions/webExtract/crawl.js');
const K = await load('library/functions/webExtract/knowledge.js');
const { saveHadesAi } = await load('library/functions/chatbot/hadesAi.js');
const Runs = (await load('library/models/tenancy/webExtraction.model.js')).default;
const Pages = (await load('library/models/tenancy/webPage.model.js')).default;
const Picks = (await load('library/models/tenancy/webPick.model.js')).default;
const Know = (await load('library/models/tenancy/webKnowledge.model.js')).default;
const HadesAi = (await load('library/models/tenancy/hadesAi.model.js')).default;
const Admin = (await load('library/models/admin/model.js')).default;
const Role = (await load('library/models/admin-role/model.js')).default;
const router = (await load('routes-admin/webExtraction.router.js')).default;
await Promise.all([Runs, Pages, Picks, Know].map(m => m.init()));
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
const crawl = async id => {
	for (let i = 0; i < 40; i++) {
		if (!(await runNextWeb('w1', id))) await new Promise(r => setTimeout(r, 100));
		const d = await Runs.findById(id).lean();
		if (['done', 'failed'].includes(d.status)) return d;
	}
};
const write = async id => {
	for (let i = 0; i < 40; i++) {
		await K.runNextWebKnowledge('w1', id);
		const d = await Runs.findById(id).lean();
		if (['done', 'failed'].includes(d.knowledge.status)) return d.knowledge;
	}
};
let run;
try {
	run = String((await startSite(`http://${host}`, {}))._id);
	ok('not before the site is read', (await api('GET', `/${run}/contents`)).s === 409);
	await crawl(run);
	const list = async (q = '') => (await api('GET', `/${run}/contents${q}`)).b;
	const at = async key => (await Pages.findOne({ run, key }).lean())._id;
	const tick = (b, t) => api('PUT', `/${run}/picks`, b, t);
	const gen = b => api('POST', `/${run}/knowledge`, b || {});
	const plan = async (q = '') => (await api('GET', `/${run}/knowledge/plan${q}`)).b;
	const live = (x = {}) => Know.countDocuments({ run, live: true, ...x });

	// The list
	let l = await list();
	ok('folder for the products, the rest one by one', l.folders.length === 1 && l.folders[0].path === '/product' && l.folders[0].pages === 6 && l.items.map(i => i.title).join() === 'Shop,FAQ,About,Team,Text shared by many pages', l);
	ok('nothing is ticked at the start', l.summary.pages === 0 && l.items.every(i => !i.tick) && l.able === 11, l.summary);
	ok('folder opened', (await list('?folder=%2Fproduct')).items.length === 6);
	ok('search in the text', (await list('?q=gift%20wrap')).items.map(i => i.key).join() === '/faq', await list('?q=gift%20wrap'));
	ok('unknown state refused', (await api('GET', `/${run}/contents?state=constructor`)).s === 400);
	const faq = await at('/faq');
	let p = (await api('GET', `/${run}/contents/${faq}`)).b;
	ok('sections by heading, without the shared text', p.sections.map(s => s.title).join('|') === 'How long is delivery?|Can I return it?|Do you gift wrap?' && !JSON.stringify(p.sections).includes('Mirpur'), p.sections);

	// Ticks
	ok('viewers can’t tick', [401, 403].includes((await tick({ on: true, page: faq }, viewer)).s));
	ok('viewers can look', (await api('GET', `/${run}/contents`, null, viewer)).s === 200);
	const [s1, , s3] = p.sections.map(s => s.id);
	let r = await tick({ page: faq, sections: [s1, s3, 'nope'] });
	ok('two of three sections', r.b.summary.pages === 1 && r.b.summary.new === 1, r);
	p = (await api('GET', `/${run}/contents/${faq}`)).b;
	ok('shown as part ticked', p.tick === 'some' && p.sections.map(s => s.ticked).join() === 'true,false,true', p);
	await tick({ page: faq, sections: p.sections.map(s => s.id) });
	ok('all sections = the whole page', (await Picks.findOne({ run, key: '/faq' }).lean()).all === true);
	await tick({ page: faq, sections: [] });
	ok('no sections = not ticked, nothing left behind', (await Picks.countDocuments({ run })) === 0);
	r = await tick({ on: true, folder: '/product' });
	ok('a folder at once', r.b.summary.pages === 6 && (await list()).folders[0].ticked === 6, r);
	r = await tick({ on: true });
	ok('everything', r.b.summary.pages === 11, r);
	r = await tick({ on: false });
	ok('and nothing', r.b.summary.pages === 0 && (await Picks.countDocuments({ run })) === 0, r);
	r = await tick({ on: true, q: 'since nineteen' });
	ok('a search with no results ticks nothing', r.b.summary.pages === 0);

	// Generate
	ok('nothing selected, nothing to write', (await gen()).s === 400);
	await tick({ page: faq, sections: [s1, s3] });
	await tick({ on: true, folder: '/product' });
	await tick({ on: true, page: await at('/team') });
	await tick({ on: true, page: await at('/about') });
	let c = await plan();
	ok('what it will do and cost', c.write === 9 && c.isNew === 9 && c.out === 0 && c.keep === 0 && c.chars > 1000 && c.models.length === 3 && c.models[0].usd.high > 0 && !c.hasKey, c);
	r = await gen();
	ok('no key: refused, with where to add it', r.s === 400 && /Hades/.test(r.b.message), r);
	await saveHadesAi({ ai: 'anthropic', apiKey: 'sk-fake-for-tests', model: 'claude-haiku-5-5' });
	ok('unknown model refused', (await gen({ model: 'gpt' })).s === 400);
	r = await gen({ model: 'claude-haiku-5-5' });
	ok('queued', r.s === 200 && r.b.knowledge.status === 'queued' && r.b.knowledge.writing === 9, r);
	ok('not twice at once', (await gen()).s === 409);
	ok('the site can’t be read again meanwhile', (await api('POST', `/${run}/rerun`, {})).s === 409);
	let k = await write(run);
	ok('done', k.status === 'done' && k.counts.fact > 0 && (await plan()).write === 0, k);
	const sent = asked.map(a => a.text).join('\n');
	ok('only ticked text was sent', sent.includes('Delivery takes 3 days') && sent.includes('gift') && !sent.includes('within 7 days') && !sent.includes('wordhomex') && !sent.includes('Mirpur'), sent.slice(0, 600));
	ok('small pages share a call, each with its address', asked.length < 9 && sent.includes(`Address: http://${host}/product/3`) && asked[0].system.includes('two pages'), asked.length);
	const all = await Know.find({ run, live: true }).lean();
	ok('each entry has one page, and its own numbers', all.every(e => e.url && e.page && e.pageTitle) && all.filter(e => e.page.startsWith('/product/') && e.title.startsWith('About Price')).every(e => e.title.includes(`${e.page.at(-1)}00`)), all.slice(0, 3));
	ok('a number that isn’t on the page is marked', all.filter(e => e.check.length).every(e => e.page === '/faq' && e.check[0] === '9900') && all.some(e => e.check.length), all.filter(e => e.check.length));
	ok('the same question stays once for each page', (await live({ page: '/faq', kind: 'qa' })) === 1 && (await live({ kind: 'qa' })) === 9, await live({ kind: 'qa' }));
	ok('an entry that names no chunk still gets a page', all.some(e => e.title === 'No chunk named' && e.page), all.length);
	r = await api('GET', `/${run}/knowledge?of=%2Ffaq&limit=5`);
	ok('one page’s entries', r.b.total > 0 && r.b.entries.every(e => e.page === '/faq'), r);
	ok('entries on the page view', (await api('GET', `/${run}/contents/${faq}`)).b.entries === r.b.total);
	const flagged = (await api('GET', `/${run}/knowledge?check=1`)).b.entries[0];
	r = await api('PATCH', `/${run}/knowledge/${flagged._id}`, { checked: true });
	ok('checked by a person', r.s === 200 && r.b.counts.check < k.counts.check, r);
	ok('viewers can’t delete', [401, 403].includes((await api('DELETE', `/${run}/knowledge/${flagged._id}`, null, viewer)).s));
	ok('delete one', (await api('DELETE', `/${run}/knowledge/${flagged._id}`)).s === 200 && !(await Know.findById(flagged._id)));

	// Untick one, add another: only those move
	const team = await live({ page: '/team' });
	const before = (await Know.find({ run, live: true, page: '/product/1' }).lean()).map(e => String(e._id)).join();
	await tick({ on: false, page: await at('/team') });
	await tick({ on: true, page: await at('/') });
	c = await plan();
	ok('one in, one out, the rest kept', c.write === 1 && c.out === 1 && c.outEntries === team && c.keep === 8, c);
	ok('the list says so', (await list('?state=changed')).items.map(i => `${i.key} ${i.state}`).join() === '/ new,/team out', (await list('?state=changed')).items);
	asked = [];
	await gen();
	await write(run);
	ok('only the new page was sent', asked.length === 1 && !asked[0].text.includes('Product'), asked.map(a => a.text.slice(0, 300)));
	ok('the other left, the rest weren’t touched', (await live({ page: '/team' })) === 0 && (await live({ page: '/' })) > 0 && (await Know.find({ run, live: true, page: '/product/1' }).lean()).map(e => String(e._id)).join() === before);
	asked = [];
	await tick({ on: false, page: await at('/') });
	await HadesAi.deleteMany({});
	r = await gen();
	await write(run);
	ok('only taking out needs no key and no AI', r.s === 200 && !asked.length && (await live({ page: '/' })) === 0, r);
	await saveHadesAi({ ai: 'anthropic', apiKey: 'sk-fake-for-tests', model: 'claude-haiku-5-5' });

	// The site changes and is read again
	await tick({ on: true, page: await at('/team') });
	await gen();
	await write(run);
	const kept = await live();
	faqAnswer = 'Delivery takes 5 days inside Dhaka.';
	moved = down = extra = true;
	await rereadSite(run, {});
	await crawl(run);
	ok('entries stay while the site is read again', (await live()) === kept);
	l = await list('?state=changed');
	ok('changed, moved and still-the-same pages are told apart', l.items.map(i => `${i.key} ${i.state}`).sort().join() === '/about-us new,/faq changed' && l.summary.in === 7 && l.summary.out === 1, [l.items, l.summary]);
	ok('part ticks came through', (await api('GET', `/${run}/contents/${await at('/faq')}`)).b.sections.map(s => s.ticked).join() === 'true,false,true');
	ok('a page that gave an error is kept, and named', l.missing.pages.some(m => m.key === '/team' && m.state === 'unread') && l.missing.pages.some(m => m.key === '/about' && m.state === 'gone'), l.missing);
	ok('new pages aren’t ticked by themselves', (await list('?folder=%2Fproduct')).items.find(i => i.key === '/product/7').tick === '');
	asked = [];
	await gen();
	await write(run);
	const said = asked.map(a => a.text).join();
	ok('only what changed was written again', said.includes('5 days') && said.includes('since 1999') && !said.includes('Product 1'), said.slice(0, 400));
	ok('old answers gone, the page with an error kept', !(await live({ page: '/faq', content: /3 days/ })) && (await live({ page: '/faq', content: /5 days/ })) > 0 && !(await live({ page: '/about' })) && (await live({ page: '/about-us' })) > 0 && (await live({ page: '/team' })) > 0);
	gone = true;
	await rereadSite(run, {});
	await crawl(run);
	ok('a page that is gone leaves next time', (await plan()).out === 1 && (await list()).missing.gone === 1, await plan());
	await gen();
	await write(run);
	ok('and it’s forgotten', (await live({ page: '/team' })) === 0 && !(await Picks.findOne({ run, key: '/team' })));
	await rereadSite(run, { maxPages: 2 });
	await crawl(run);
	c = await plan();
	ok('a short reading doesn’t throw pages out', c.out === 0 && c.write === 0 && (await live({ page: '/product/6' })) > 0, c);
	await rereadSite(run, { maxPages: 100 });
	await crawl(run);
	ok('and the next full one finds everything as it was', (await plan()).write === 0 && (await plan()).keep === 8, await plan());

	// Everything again, and what goes wrong
	c = await plan('?again=1');
	ok('write all of it again', c.write === 8 && c.keep === 0 && c.isNew === 0, c);
	const old = await live();
	mode = 'badkey';
	await gen({ again: true });
	k = await write(run);
	ok('a refused key stops it, nothing lost', k.status === 'failed' && /API key/.test(k.error) && (await live()) === old && !(await Know.countDocuments({ run, live: false })) && !(await Picks.countDocuments({ run, job: { $exists: true } })), k);
	mode = 'lose';
	await gen({ again: true });
	k = await write(run);
	ok('text that couldn’t be written is said, and stays on the list', k.status === 'done' && k.notes[0]?.includes('/product/3') && (await plan()).write === 1, [k, await plan()]);
	mode = 'ok';
	wait = 300;
	await gen({ again: true });
	let going = K.runNextWebKnowledge('w1', run);
	await new Promise(z => setTimeout(z, 120));
	r = await api('POST', `/${run}/knowledge/stop`);
	await going;
	ok('stopped: as it was before', r.b.knowledge?.status === 'failed' && r.b.knowledge.error.startsWith('Stopped') && !(await Know.countDocuments({ run, live: false })) && (await live()) > 0 && !(await Picks.countDocuments({ run, job: { $exists: true } })), r);
	ok('nothing to stop', (await api('POST', `/${run}/knowledge/stop`)).s === 409);

	// A worker that died after writing its first part, and ticks made during a build
	wait = 0;
	await gen({ again: true });
	await Runs.updateOne({ _id: run }, { $set: { 'knowledge.status': 'running', 'knowledge.lockedBy': 'dead', 'knowledge.lockedAt': new Date(Date.now() - 10 * 60e3) } });
	ok('another worker has it', (await K.runNextWebKnowledge('w2', run)) === false);
	await tick({ on: false, page: await at('/faq') });
	await K.requeueStaleWebKnowledge();
	k = await write(run);
	ok('carried on by the next worker', k.status === 'done', k);
	ok('unticked during a build: leaves with the next one', (await live({ page: '/faq' })) > 0 && (await plan()).out === 1, await plan());

	// Deleted while it's being written
	wait = 200;
	await gen({ again: true });
	going = K.runNextWebKnowledge('w1', run);
	await new Promise(z => setTimeout(z, 80));
	ok('delete the website', (await api('DELETE', `/${run}`)).s === 200);
	await going;
	ok('leaves nothing', !(await Know.countDocuments({ run })) && !(await Picks.countDocuments({ run })) && !(await Pages.countDocuments({ run })));
} finally {
	for (const M of [Pages, Picks, Know]) await M.deleteMany({ run });
	await Runs.deleteMany({ _id: run });
	await HadesAi.deleteMany({});
	for (const [M, id] of made) await M.collection.deleteOne({ _id: id });
	await mongoose.disconnect();
	[site, ai, server].forEach(s => (s.closeAllConnections?.(), s.close()));
}
console.log(bad ? `\n${bad} FAILED` : '\nALL PASS');
process.exit(bad ? 1 : 0);
