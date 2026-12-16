// How Hades learns the website (docs/hades-panel HD-33): site-estimate reads a real website (needs the internet:
// hades.tcrypt.site) and prices an AI analysis — free on Mint's own model, a credit range on a priced Hades AI;
// site-mode 'analysis' starts the run in the background and a failed run says so in words; a run already going is
// refused; 'pages' switches back; finished notes replace the site's pages in the bot's knowledge. Needs
// SMOKE_MONGO (a local scratch database) and SMOKE_ADMIN_TOKEN (a super admin's "Bearer …") to set Hades AI.
import { call, ok, done } from './lib.mjs';

const SMOKE_MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(SMOKE_MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const ADMIN = process.env.SMOKE_ADMIN_TOKEN;
const { MongoClient } = await import('../../node_modules/mongodb/lib/index.js');
const db = (await new MongoClient(SMOKE_MONGO).connect()).db();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const stamp = Date.now();
let r = await call('POST', '/tenant/api/auth/register', { name: 'Nila Das', email: `hsite${stamp}@example.com`, password: 'tenant-pass-123', organization: `Nila Site ${stamp}`, country: 'BD', product: 'hades' });
const T = r.body?.token;
const project = r.body?.project;
ok('a Hades sign-up with its project', r.status === 200 && !!project?._id, `${r.status}`);
const H = (path = '') => `/tenant/api/p/${project?._id}/hades${path}`;

r = await call('GET', H(), null, T);
ok('a new Hades reads its pages, no analysis yet', r.body.siteMode === 'pages' && r.body.siteAnalysis === null, JSON.stringify({ m: r.body.siteMode, a: r.body.siteAnalysis }));
r = await call('POST', H('/site-estimate'), {}, T);
ok('no website yet: estimate says add one', r.status === 400 && /step 1/.test(r.body?.message || ''), `${r.status} ${r.body?.message}`);
r = await call('PUT', H('/business'), { name: 'Hades', website: 'https://hades.tcrypt.site', pages: 20 }, T);
ok('step 1 saved with the website', r.status === 200, `${r.status}`);

// Mint's own model (Hades AI with no key)
await call('PUT', '/admin/api/hades-ai', { ai: 'anthropic', clearKey: true }, ADMIN);
await call('PUT', '/admin/api/hades-ai', { provider: 'anthropic' }, ADMIN);
r = await call('POST', H('/site-estimate'), {}, T);
const e1 = r.body?.estimate;
ok('estimate reads the site’s pages', r.status === 200 && e1?.pages > 1 && e1?.website === 'https://hades.tcrypt.site', `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
ok('…free on Mint’s own model', e1?.billing === 'free' && e1?.credits === null && e1?.provider === 'runpod', JSON.stringify(e1));
ok('…with a token range', e1?.tokens?.low > 0 && e1.tokens.high > e1.tokens.low, JSON.stringify(e1?.tokens));

// A priced Hades AI (Claude Haiku 5.5) with a key Anthropic will refuse
r = await call('PUT', '/admin/api/hades-ai', { ai: 'anthropic', apiKey: 'sk-ant-smoke-not-a-real-key', model: 'claude-haiku-5-5' }, ADMIN);
ok('super admin sets a Hades AI key', r.status === 200 && r.body.answering === 'anthropic', `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
r = await call('POST', H('/site-estimate'), {}, T);
const e2 = r.body?.estimate;
ok('on Hades AI it costs credits, from a low to a high', e2?.billing === 'credits' && e2?.priced && e2?.credits?.low >= 1 && e2.credits.high > e2.credits.low, JSON.stringify(e2?.credits));
ok('…the pages counted the same', e2?.pages === e1?.pages, `${e2?.pages} vs ${e1?.pages}`);
console.log(`   ${e2?.pages} pages: ${e2?.credits?.low}–${e2?.credits?.high} credits, ${e2?.tokens?.low}–${e2?.tokens?.high} tokens, ${e2?.calls} call(s)`);

r = await call('PUT', H('/site-mode'), { mode: 'analysis' }, T);
ok('site-mode analysis starts the run', r.status === 200 && r.body.siteMode === 'analysis' && r.body.siteAnalysis?.status === 'running' && r.body.siteAnalysis?.website === 'https://hades.tcrypt.site', `${r.status} ${JSON.stringify(r.body.siteAnalysis)}`);
r = await call('PUT', H('/site-mode'), { mode: 'analysis' }, T);
ok('a second run while one is going is refused', r.status === 409, `${r.status} ${r.body?.message}`);
let a;
for (let i = 0; i < 40; i++) {
	await sleep(1500);
	a = (await call('GET', H(), null, T)).body?.siteAnalysis;
	if (a?.status !== 'running') break;
}
ok('a refused key ends the run as failed, in words', a?.status === 'failed' && /Hades AI couldn’t read the website/.test(a?.error || ''), JSON.stringify(a));
ok('…and says nothing about the platform’s key', !/key|anthropic/i.test(a?.error || ''), a?.error);

r = await call('PUT', H('/site-mode'), { mode: 'nonsense' }, T);
ok('an unknown mode is refused', r.status === 400, `${r.status}`);
r = await call('PUT', H('/site-mode'), { mode: 'pages' }, T);
ok('site-mode pages switches back', r.status === 200 && r.body.siteMode === 'pages', JSON.stringify(r.body.siteMode));

// A finished analysis: its notes replace the site's pages in what the bot knows
const pid = project?._id;
const settings = await db.collection('chatbotsettings').findOne({ project: { $in: [pid, (await import('../../node_modules/mongodb/lib/index.js')).ObjectId.createFromHexString(pid)] } });
ok('the project’s settings are in the scratch database', !!settings, 'not found');
await db.collection('chatbotsettings').updateOne({ _id: settings._id }, { $set: { 'hades.siteMode': 'analysis', 'hades.siteAnalysis': { status: 'done', website: 'https://hades.tcrypt.site', startedAt: new Date(), doneAt: new Date(), pages: 7, billing: 'credits', credits: 12.5, text: '## Plans\n- SMOKE-NOTE: Solo costs $199 once.' } }, $currentDate: { updatedAt: true } });
r = await call('GET', `/tenant/api/p/${pid}/chatbot/knowledge`, null, T);
const text = JSON.stringify(r.body);
ok('the notes are in the bot’s knowledge', r.status === 200 && text.includes('SMOKE-NOTE') && text.includes('as read by AI'), `${r.status} ${text.slice(0, 200)}`);
ok('…instead of the site’s pages', !text.includes('### Page: https://hades.tcrypt.site'), 'pages still there');
r = await call('GET', H(), null, T);
ok('GET hades shows the notes and the charge', r.body.siteAnalysis?.notes?.includes('SMOKE-NOTE') && r.body.siteAnalysis?.credits === 12.5 && r.body.siteAnalysis?.text === undefined, JSON.stringify(r.body.siteAnalysis).slice(0, 200));
await call('PUT', H('/site-mode'), { mode: 'pages' }, T);
r = await call('GET', `/tenant/api/p/${pid}/chatbot/knowledge`, null, T);
ok('back on pages, the notes leave the knowledge', !JSON.stringify(r.body).includes('SMOKE-NOTE'), 'notes still there');

await call('PUT', '/admin/api/hades-ai', { ai: 'anthropic', clearKey: true }, ADMIN);
done();
process.exit(0);
