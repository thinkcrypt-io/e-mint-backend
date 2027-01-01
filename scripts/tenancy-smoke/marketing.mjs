// The Marketing widget and SMS (docs/marketing/EMAIL_SMS.md ES-02…ES-09), against sms-stub.mjs, never a real gateway:
// set-up, the sidebar section, permissions, contacts, import, consent, groups, campaigns from draft to report, stop
// links, clicks, what happens when the gateway refuses / is silent / unreachable, hours, limits, off and removed.
// The backend needs SMS_STUB_URL, SMS_TICK_MS=1000, SMS_PACE_MS=20, SMS_UNDO_MS=1500, SMS_LOST_MS=4000,
// MARKETING_SYNC_MS=3000; this needs SMOKE_ROOT, SMOKE_MONGO and SMS_STUB_URL (default http://127.0.0.1:4587).
import mongoose from 'mongoose';
import { call, ok, done, rawFetch, ROOT } from './lib.mjs';
const STUB = process.env.SMS_STUB_URL || 'http://127.0.0.1:4587';
const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('local scratch database only');
await mongoose.connect(MONGO);
const db = mongoose.connection.db;
const oid = v => new mongoose.Types.ObjectId(String(v));
const stamp = Date.now();
const wait = ms => new Promise(r => setTimeout(r, ms));
const stub = async (path, body) => (await rawFetch(STUB + path, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json();
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(250); } };
await stub('/control', { mode: 'ok', balance: 500, clear: true });

const reg = async (name, org) => (await call('POST', '/tenant/api/auth/register', { name, email: `${name.split(' ')[0].toLowerCase()}${stamp}@example.com`, password: 'market-pass-123', ...(org && { organization: org }), country: 'BD' })).body;
const t = (await reg('Mona Marketing', `Market ${stamp}`)).token;
const project = (await call('POST', '/tenant/api/projects', { name: 'Tea shop', type: 'app' }, t)).body;
const P = path => `/tenant/api/p/${project._id}/marketing${path}`;
const m = (method, path, body, token = t) => call(method, P(path), body, token);
const section = async () => (await call('GET', `/tenant/api/p/${project._id}/sidebar/crm/server`, null, t)).body.filter(i => i.href.startsWith('/marketing')).map(i => i.title);
let r;

/* set-up (ES-02, ES-03) */
r = await m('GET', '/');
ok('not added yet', r.status === 200 && r.body.status === 'none' && !!r.body.business.name && r.body.business.timeZone === 'Asia/Dhaka', JSON.stringify(r.body).slice(0, 200));
ok('no sidebar section yet', (await section()).length === 0);
ok('Bangladesh lists BulkSMSBD, ready', r.body.gateways[0].id === 'bulksmsbd' && r.body.gateways[0].ready && !JSON.stringify(r.body).includes('credentials'));
r = await m('GET', '/dashboard');
ok('nothing works while it’s off', r.status === 409 && r.body.code === 'marketing_off', r.body?.message);
r = await m('PUT', '/', { channels: { sms: true, email: true } });
ok('email can be chosen too, with a test of its own', r.status === 200 && r.body.problems.some(p => p.step === 'email'), JSON.stringify(r.body).slice(0, 200));
await m('PUT', '/', { channels: { sms: true, email: false } });
r = await m('PUT', '/', { channels: { sms: true }, business: { name: 'Tea & Co', address: '1 Road, Dhaka' }, rules: { from: 0, to: 24 } });
ok('set-up saves as it goes', r.body.status === 'setup' && r.body.business.name === 'Tea & Co');
r = await m('POST', '/on');
ok('can’t turn on before the test', r.status === 409 && /gateway/i.test(r.body.message), r.body?.message);
r = await m('PUT', '/sms', { country: 'IN', gateway: 'msg91', keys: {} });
ok('a coming gateway is refused', r.status === 400 && r.body.code === 'gateway_coming', r.body?.message);
r = await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { apiKey: 'bad-key', senderId: '8809617000001' }, price: 0.35 });
ok('a wrong key says so', r.status === 200 && /API key/.test(r.body.sms.balance.error), r.body?.sms?.balance?.error);
r = await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { apiKey: 'good-key', senderId: '8809600000000' }, price: 0.35 });
ok('connected, balance shown, key never sent back', r.body.sms.balance.amount === 500 && r.body.sms.keys.apiKey.set === true && r.body.sms.keys.apiKey.value === undefined && !JSON.stringify(r.body).includes('good-key'));
const conn = await db.collection('messagingconnections').findOne({ project: oid(project._id) });
ok('the key is sealed in the database', conn.credentials.apiKey && !conn.credentials.apiKey.includes('good-key'));
r = await m('POST', '/sms/test', { to: '01712345678' });
ok('a bad sender fails the test in words', r.body.ok === false && /sender ID/.test(r.body.message), r.body?.message);
r = await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { senderId: '8809617000001' } });
r = await m('POST', '/sms/test', { to: 'abc' });
ok('a bad test number is refused', r.status === 400);
r = await m('POST', '/sms/test', { to: '০১৭১২-৩৪৫৬৭৮' });
ok('the test goes out (Bangla digits)', r.body.ok === true && (await stub('/sent')).sent[0].to === '8801712345678', r.body?.message);
r = await m('POST', '/on');
ok('turned on', r.body.status === 'on', r.body?.message);
ok('the section appears', (await section()).join() === 'Dashboard,Campaigns,Calendar,Contacts,Groups,Saved messages,Settings', (await section()).join());
r = await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { apiKey: 'mistyped' } });
ok('a mistyped key doesn’t replace the working one', r.status === 400 && /still in use/.test(r.body?.message) && (await m('GET', '/')).body.sms.tested === true, r.body?.message);
r = await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { senderId: '8809617000002' } });
ok('changing the sender asks for a new test', r.body.sms.tested === false && r.body.problems.length === 1);
await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { senderId: '8809617000001' } });
ok('going back to the tested one is fine', (await m('GET', '/')).body.sms.tested === true);
const pub = await rawFetch(`${ROOT}/public/api/widgets?apiKey=${(await db.collection('tenantprojects').findOne({ _id: oid(project._id) })).apiKey}`).then(x => x.text());
ok('nothing about it is public', !/marketing|bulksms|8809617/i.test(pub));

/* contacts (ES-04) */
r = await m('POST', '/contacts', { name: 'Rahim Uddin', phone: '01711 000 111', email: 'Rahim@Example.com' });
const rahim = r.body;
ok('a contact is added, tidy', r.body.phone === '+8801711000111' && r.body.email === 'rahim@example.com' && r.body.sms.can === 'yes', JSON.stringify(r.body).slice(0, 160));
r = await m('POST', '/contacts', { name: 'Again', phone: '+880 1711-000111' });
ok('the same number twice is refused', r.status === 409 && /Rahim/.test(r.body.message), r.body?.message);
r = await m('POST', '/contacts', { name: 'Bad', phone: '0171' });
ok('a short number is refused', r.status === 400, r.body?.message);
r = await m('POST', '/details', { labels: ['City', 'Points', 'Joined on'] });
ok('extra details named', r.body.keys.City === 'city' && r.body.keys['Joined on'] === 'joinedOn', JSON.stringify(r.body));
const vip = (await m('POST', '/groups', { name: 'VIP' })).body;
ok('a group twice is refused', (await m('POST', '/groups', { name: 'vip' })).status === 409);
const rows = [
	{ name: 'Karim', phone: '01811000222', details: { city: 'Dhaka', points: '120', joinedOn: '2026-12-01' } },
	{ name: 'Sumi', phone: '8801911000333', email: 'sumi@example.com', details: { city: 'Sylhet', points: 5 } },
	{ name: 'Karim twice', phone: '01811-000222' },
	{ name: 'Rahim new name', phone: '01711000111', details: { city: 'dhaka', nope: 1 } },
	{ name: 'Wrong', phone: '12345' },
	{ name: 'Excel', phone: '8.80171E+12' },
	{ name: 'Mail only', email: 'mail@example.com' },
	{ name: 'Nothing' },
];
r = await m('POST', '/contacts/import', { rows, agreed: true, groups: [vip._id], file: 'list.xlsx', check: true });
ok('checking an import saves nothing', r.body.results.map(x => x.state).join() === 'new,new,again,have,bad,bad,new,bad' && (await m('GET', '/contacts')).body.total === 1, r.body?.results?.map(x => x.state + (x.why ? `:${x.why}` : '')).join(' | '));
r = await m('POST', '/contacts/import', { rows, groups: [vip._id] });
ok('the agreement question must be answered', r.status === 400);
await m('POST', '/contacts/import', { rows, agreed: true, groups: [vip._id], file: 'list.xlsx' });
r = await m('GET', '/contacts?search=01811');
ok('imported and found by number', r.body.total === 1 && r.body.doc[0].details.points === 120 && r.body.doc[0].groups[0] === vip._id, JSON.stringify(r.body.doc?.[0]?.details));
r = await m('GET', `/contacts/${rahim._id}`);
ok('an existing person keeps their name, gets the new details and group', r.body.name === 'Rahim Uddin' && r.body.details.city === 'dhaka' && r.body.details.nope === undefined && r.body.groups.length === 1);
r = await m('PUT', `/contacts/${rahim._id}`, { sms: 'off' });
ok('switched off by hand', r.body.sms.can === 'off');
await m('POST', '/contacts/import', { rows: [{ phone: '01711000111' }], agreed: true });
ok('an import never undoes a stop', (await m('GET', `/contacts/${rahim._id}`)).body.sms.can === 'off');
r = await m('PUT', `/contacts/${rahim._id}`, { sms: 'yes' });
ok('switching back on needs their word', r.status === 409 && r.body.code === 'was_off');
await m('POST', '/contacts/delete', { ids: [rahim._id] });
await m('POST', '/contacts/import', { rows: [{ name: 'Rahim back', phone: '01711000111', details: { city: 'dhaka' } }], agreed: true, groups: [vip._id] });
r = await m('GET', '/contacts?search=Rahim');
ok('…not even by deleting and importing them again', r.body.total === 1 && r.body.doc[0].sms.can === 'off', JSON.stringify(r.body.doc?.[0]?.sms));
r = await rawFetch(ROOT + P('/contacts/export.csv'), { headers: { authorization: t } });
const csv = await r.text();
ok('exported', r.status === 200 && csv.split('\n').length === 6 && /City/.test(csv.split('\n')[0]), csv.split('\n')[1]);

/* groups that fill themselves (ES-09) */
r = await m('POST', '/groups/look', { match: 'all', rules: [{ field: 'details.city', op: 'is', value: 'Dhaka' }] });
ok('a rule, any case', r.body.people === 2 && r.body.sms === 1, JSON.stringify(r.body).slice(0, 80));
r = await m('POST', '/groups/look', { match: 'all', rules: [{ field: 'details.points', op: 'more', value: 100 }] });
ok('more than', r.body.people === 1 && r.body.some[0].name === 'Karim');
r = await m('POST', '/groups/look', { match: 'any', rules: [{ field: 'details.city', op: 'isnt', value: 'Dhaka' }, { field: 'group', op: 'is', value: vip._id }] });
ok('any of', r.body.people === 4, r.body.people);
ok('a rule without a value is refused', (await m('POST', '/groups/look', { rules: [{ field: 'details.city', op: 'is', value: '' }] })).status === 400);
ok('an unknown field is refused', (await m('POST', '/groups/look', { rules: [{ field: 'details.$where', op: 'is', value: 'x' }] })).status === 400);
const dhaka = (await m('POST', '/groups', { name: 'Dhaka', kind: 'auto', rules: [{ field: 'details.city', op: 'is', value: 'Dhaka' }] })).body;

/* a page's records (ES-09) */
const membersMade = (await call('POST', `/tenant/api/p/${project._id}/builder/models`, { name: 'Member', title: 'Members', fields: [{ key: 'name', label: 'Name', kind: 'text', required: true }, { key: 'mobile', label: 'Mobile', kind: 'text' }, { key: 'city', label: 'City', kind: 'text' }] }, t)).body;
const membersRoute = membersMade.route || membersMade.doc?.route || membersMade.model?.route || 'members2';
const member = body => call('POST', `/tenant/api/p/${project._id}/${membersRoute}`, body, t);
const m1 = (await member({ name: 'Member One', mobile: '01611000444', city: 'Khulna' })).body;
await member({ name: 'Member Bad', mobile: 'n/a' });
r = await m('GET', '/sources');
ok('the page is offered with its phone guessed', r.body.choices.find(c => c.route === membersRoute)?.guess.phone === 'mobile', JSON.stringify(r.body.choices?.map(c => c.route)));
r = await m('POST', '/sources', { route: membersRoute, fields: { name: 'name', phone: 'mobile' }, details: ['city'], group: '', agreed: true });
ok('its people come in', r.body.doc?.[0]?.people === 1 && r.body.doc[0].skipped === 1, JSON.stringify(r.body.doc || r.body));
{
	const one = (await m('GET', '/contacts?search=Member')).body.doc[0];
	ok('a contact names the page it came from', (await m('GET', `/contacts/${one._id}`)).body.source.title === 'Members', JSON.stringify(one?.source));
}
await member({ name: 'Member Two', mobile: '01611000555', city: 'Dhaka' });
const id1 = m1.doc?._id || m1._id;
await call('PUT', `/tenant/api/p/${project._id}/${membersRoute}/${id1}`, { name: 'Member One B', mobile: '01611000446' }, t);
ok('new and changed records follow', await until(async () => { const c = (await m('GET', '/contacts?search=Member')).body.doc; return c.length === 2 && c.some(x => x.name === 'Member One B' && x.phone === '+8801611000446') && c.some(x => x.details.city === 'Dhaka'); }), JSON.stringify((await m('GET', '/contacts?search=Member')).body.doc.map(x => [x.name, x.phone])));

/* a campaign (ES-05…ES-07) */
r = await m('POST', '/campaigns', { text: 'Hi {{firstName|friend}}, 20% off today https://tea.example.com/offer?x=1. Come!', groups: [vip._id] });
let c = r.body;
ok('a draft', c.status === 'draft', r.body?.message);
r = await m('GET', `/campaigns/${c._id}/check`);
ok('who, in words', r.body.who.total === 4 && r.body.who.reach === 2 && r.body.who.off === 1 && r.body.who.nophone === 1, JSON.stringify(r.body.who));
ok('SMS, cost and balance', r.body.sms.parts === 2 && r.body.sms.cost === 0.7 && r.body.sms.enough === true && !r.body.problems.length, JSON.stringify(r.body.sms));
await stub('/control', { clear: true });
r = await m('POST', `/campaigns/${c._id}/test`, { to: '01712345678' });
const testText = (await stub('/sent')).sent[0]?.message || '';
ok('a test has names, a short link and the stop line', /^Hi Karim, 20% off today mintapp\.site\/l\/[a-z2-9]{8}1\. Come!\nStop: mintapp\.site\/l\/[a-z2-9]{8}$/.test(testText), testText);
const L = code => `${ROOT}/public/l/${code}`;
const testCode = testText.match(/Stop: mintapp\.site\/l\/(\w+)/)[1];
r = await rawFetch(L(`${testCode}1`), { redirect: 'manual' });
ok('the test’s link works', r.status === 302 && r.headers.get('location') === 'https://tea.example.com/offer?x=1');
await stub('/control', { clear: true });
r = await m('POST', `/campaigns/${c._id}/send`, { at: null });
ok('scheduled a moment from now', r.body.status === 'scheduled' && r.body.name === 'Hi, 20% off today Come!', `${r.body.status} ${r.body.name} ${r.body.message || ''}`);
r = await m('PUT', `/campaigns/${c._id}`, { text: 'changed' });
ok('it can’t change now', r.status === 409);
r = await m('POST', `/campaigns/${c._id}/cancel`);
ok('undo makes it a draft', r.body.status === 'draft');
await wait(2500);
ok('…and nothing went out', (await stub('/sent')).sent.length === 0);
await m('POST', `/campaigns/${c._id}/send`, { at: null });
const sentC = await until(async () => { const x = (await m('GET', `/campaigns/${c._id}/report`)).body; return x.status === 'sent' && x; });
ok('sent to those who may get it', sentC?.counts?.sent === 2 && sentC.counts.parts === 2 && sentC.cost === 0.7, JSON.stringify(sentC?.counts));
let sent = (await stub('/sent')).sent;
ok('each their own text and code', sent.length === 2 && new Set(sent.map(s => s.message)).size === 2 && sent.some(s => s.message.startsWith('Hi Sumi')));
const code = sent.find(s => s.to === '8801811000222').message.match(/Stop: mintapp\.site\/l\/(\w+)/)[1];

/* links and stopping */
await rawFetch(L(`${code}1`), { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile' } });
await rawFetch(L(`${code}1`), { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile' } });
await rawFetch(L(`${code}1`), { redirect: 'manual', headers: { 'user-agent': 'facebookexternalhit/1.1' } });
await wait(300);
r = await m('GET', `/campaigns/${c._id}/report`);
ok('one person, two clicks, the preview not counted', r.body.counts.clicked === 1 && r.body.counts.clicks === 2 && r.body.links[0].people === 1 && r.body.links[0].clicks === 2, JSON.stringify([r.body.counts, r.body.links]));
ok('a link that isn’t there', (await rawFetch(L(`${code}2`), { redirect: 'manual' })).status === 404 && (await rawFetch(L('zzzzzzzz'))).status === 404);
r = await rawFetch(L(code));
let html = await r.text();
ok('the stop page asks first', r.status === 200 && /Stop SMS from Tea &#38; Co\?/.test(html) && !/1811000222/.test(html), html.match(/<h1>.*?<\/h1>/)?.[0]);
const karim = (await m('GET', '/contacts?search=Karim')).body.doc[0];
ok('opening it changed nothing', karim.sms.can === 'yes');
const post = (code, d) => rawFetch(L(code), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `do=${d}` });
await post(code, 'stop');
await post(code, 'stop');
ok('the button stops them', (await m('GET', `/contacts/${karim._id}`)).body.sms.can === 'off' && (await m('GET', `/campaigns/${c._id}`)).body.counts.stopped === 1);
await post(code, 'back');
ok('and they can come back', (await m('GET', `/contacts/${karim._id}`)).body.sms.can === 'yes');
r = await m('GET', `/contacts/${karim._id}`);
ok('their page shows what they got', r.body.sent[0]?.state === 'sent' && r.body.sent[0].clicked && r.body.sent[0].stopped);

/* the 24-hour rule, pauses, silence */
const make = async (over = {}) => (await m('POST', '/campaigns', { text: 'Tea time', groups: [vip._id], ...over })).body;
c = await make();
r = await m('GET', `/campaigns/${c._id}/check`);
ok('people who got one today are left out', r.body.who.recent === 2 && r.body.who.reach === 0 && /Nobody/.test(r.body.problems[0].text), JSON.stringify(r.body.who));
r = await m('POST', `/campaigns/${c._id}/send`, { at: null });
ok('so it can’t be sent', r.status === 409);
const go = async (over, mode, more = {}) => {
	await stub('/control', { mode, clear: true, ...more });
	const x = await make({ skipRecent: false, ...over });
	const s = await m('POST', `/campaigns/${x._id}/send`, { at: null });
	if (s.status !== 200) console.log('   send:', s.status, s.body?.message);
	return x._id;
};
const state = async id => (await m('GET', `/campaigns/${id}/report`)).body;
const reach = (id, st) => until(async () => { const x = await state(id); return x.status === st && x; });
let id = await go({}, 'low');
let x = await reach(id, 'paused');
ok('low balance pauses it, nobody lost', /balance is too low/.test(x?.reason) && x.counts.sent === 0 && x.counts.failed === 0, x?.reason);
r = await call('GET', '/tenant/api/notifications', null, t);
ok('and tells who sent it', JSON.stringify(r.body).includes('is paused'), r.status);
await stub('/control', { mode: 'ok', clear: true });
await m('POST', `/campaigns/${id}/resume`);
x = await reach(id, 'sent');
ok('carried on, each got one', x?.counts?.sent === 2 && (await stub('/sent')).sent.length === 2, JSON.stringify(x?.counts));
id = await go({}, 'silent', { once: true });
x = await until(async () => { const s = await state(id); return s.counts.unsure === 2 && s; });
ok('silence is “not sure”', x?.reasons[0]?.state === 'unsure', JSON.stringify(x?.counts));
await db.collection('marketingcampaigns').updateOne({ _id: oid(id) }, { $set: { retryAt: null } });
x = await reach(id, 'sent');
ok('…and never sent again', (await stub('/sent')).sent.length === 2 && x?.counts?.unsure === 2, `${(await stub('/sent')).sent.length}`);
id = await go({}, 'busy');
x = await until(async () => { const s = await state(id); return s.waiting && s; });
ok('unreachable waits and tries again', x?.status === 'sending' && x.counts.unsure === 0 && /tries again/.test(x.reason), x?.reason);
await stub('/control', { mode: 'ok' });
r = await m('POST', `/campaigns/${id}/cancel`);
ok('stopping it leaves the rest out', r.body.status === 'stopped' && r.body.counts.skipped === 2, JSON.stringify(r.body.counts));
// A server that died mid-batch.
c = await make({ skipRecent: false });
await db.collection('marketingcampaigns').updateOne({ _id: oid(c._id) }, { $set: { status: 'sending', listed: true, startedAt: new Date(), 'counts.people': 1 } });
await db.collection('campaignrecipients').insertOne({ organization: conn.organization, project: oid(project._id), campaign: oid(c._id), contact: oid(karim._id), to: '+8801811000222', code: `l${String(stamp).slice(-7)}`, state: 'sending', claim: 'dead', claimedAt: new Date(Date.now() - 60000), parts: 0 });
await stub('/control', { clear: true });
x = await reach(c._id, 'sent');
ok('a batch lost with its server is “not sure”, not sent again', x?.counts?.unsure === 1 && (await stub('/sent')).sent.length === 0, JSON.stringify(x?.counts));

// One already going out when ES-15 was deployed: no routes, nobody's place written down.
await stub('/control', { clear: true });
c = await make({ skipRecent: false });
await db.collection('marketingcampaigns').updateOne({ _id: oid(c._id) }, { $set: { status: 'sending', listed: true, startedAt: new Date(), price: 0.35, currency: 'BDT', 'counts.people': 1 }, $unset: { routes: 1 } });
await db.collection('campaignrecipients').insertOne({ organization: conn.organization, project: oid(project._id), campaign: oid(c._id), contact: oid(rahim._id), to: rahim.phone, code: `m${String(stamp).slice(-7)}`, state: 'pending', parts: 0 });
const rahimWas = await db.collection('marketingcontacts').findOne({ _id: oid(rahim._id) });
await db.collection('marketingcontacts').updateOne({ _id: oid(rahim._id) }, { $set: { sms: { can: 'yes' }, deleted: false } });
x = await reach(c._id, 'sent');
await db.collection('marketingcontacts').replaceOne({ _id: rahimWas._id }, rahimWas);
ok('one from before several gateways goes on as it was', x?.counts.sent === 1 && x.cost === 0.35 && (await stub('/sent')).sent.length === 1, JSON.stringify([x?.counts, x?.cost, (await state(c._id)).reason]));

/* a bigger list: a wrong number inside a batch, one time each, the first-200 check */
const many = Array.from({ length: 260 }, (_, i) => ({ name: `P ${i}`, phone: `0151${String(1000001 + i)}` }));
many.push({ name: 'Refused', phone: '01515555000' });
const big = (await m('POST', '/groups', { name: 'Big' })).body;
await m('POST', '/contacts/import', { rows: many, agreed: true, groups: [big._id] });
id = await go({ groups: [big._id, vip._id], exclude: [dhaka._id] }, 'ok');
x = await until(async () => { const s = await state(id); return s.status === 'sent' && s; }, 25000);
sent = (await stub('/sent')).sent;
ok('a wrong number costs only itself', x?.counts?.sent === 261 && x.counts.failed === 1, JSON.stringify(x?.counts));
ok('everyone once, left-out groups left out', new Set(sent.map(s => s.to)).size === sent.length && !sent.some(s => s.to === '8801811000222'), sent.length);
r = await m('GET', `/campaigns/${id}/people?state=failed`);
ok('the report names who didn’t', r.body.total === 1 && r.body.doc[0].name === 'Refused' && /number/.test(r.body.doc[0].reason), r.body.doc?.[0]?.reason);
const badRows = Array.from({ length: 60 }, (_, i) => ({ name: `Bad ${i}`, phone: `0141${String(1000 + i)}000` }));
const mixed = (await m('POST', '/groups', { name: 'Mixed' })).body;
await m('POST', '/contacts/import', { rows: [...badRows, ...many.slice(0, 260).map((p, i) => ({ ...p, phone: `0161${1000001 + i}` }))], agreed: true, groups: [mixed._id] });
id = await go({ groups: [mixed._id] }, 'ok');
x = await until(async () => { const s = await state(id); return ['paused', 'sent'].includes(s.status) && s; }, 25000);
ok('a tenth of the first 200 failing stops it', x?.status === 'paused' && /failed/.test(x.reason), `${x?.status} ${x?.reason} ${JSON.stringify(x?.counts)}`);
await m('POST', `/campaigns/${id}/cancel`);

/* when: hours, moving, the limit, typing the number */
const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Dhaka' }).format(new Date()));
const open = hour >= 12 ? { from: 0, to: 6 } : { from: 18, to: 24 };
await m('PUT', '/', { rules: open });
c = await make({ skipRecent: false });
r = await m('GET', `/campaigns/${c._id}/check`);
ok('outside the hours it’s moved, and says so', r.body.when.moved === true && new Date(r.body.when.sendAt) > new Date(), `${r.body.when?.sendAt} ${r.body.when?.hours}`);
r = await m('POST', `/campaigns/${c._id}/send`, { at: null });
const later = new Date(Date.now() + 3 * 86400000);
later.setUTCHours(20, 0, 0, 0); // 2 am in Dhaka
r = await m('POST', `/campaigns/${c._id}/move`, { at: later.toISOString() });
ok('moved to another day', r.body.status === 'scheduled' && new Date(r.body.sendAt) >= later, r.body.sendAt || r.body.message);
r = await m('GET', `/calendar?from=${new Date(Date.now() - 86400000).toISOString()}&to=${new Date(Date.now() + 7 * 86400000).toISOString()}`);
ok('all on the calendar', r.body.doc.some(e => e._id === c._id && e.status === 'scheduled') && r.body.doc.some(e => e.status === 'sent'), r.body.doc?.length);
r = await m('DELETE', `/groups/${vip._id}`);
ok('a group a campaign waits for isn’t deleted', r.status === 409, r.body?.message);
await m('PUT', '/', { rules: { from: 0, to: 24, monthlyLimit: 10 } });
const c2 = await make({ skipRecent: false });
r = await m('GET', `/campaigns/${c2._id}/check`);
ok('the monthly limit is said before', r.body.problems.some(p => /limit/.test(p.text)), r.body.problems?.[0]?.text);
await m('PUT', '/', { rules: { monthlyLimit: 0 } });
r = await m('GET', `/campaigns/${(await make({ text: 'x'.repeat(1000) }))._id}/check`);
ok('too long is refused', r.body.problems.some(p => /too long/.test(p.text)));
for (const text of ['[20]% off today', 'New at [shop name]', '[দোকানের নাম]: আজ ছাড়', '[২০]% ছাড়']) {
	r = await m('GET', `/campaigns/${(await make({ text, skipRecent: false }))._id}/check`);
	ok(`a blank left in is refused: ${text}`, r.body.problems.some(p => p.step === 'message' && /still in the message/.test(p.text)), JSON.stringify(r.body.problems));
}
r = await m('GET', `/campaigns/${(await make({ text: '[HINT] Sale today', skipRecent: false }))._id}/check`);
ok('…their own brackets are fine', !r.body.problems.some(p => /still in/.test(p.text)), JSON.stringify(r.body.problems));
r = await m('GET', `/campaigns/${(await make({ text: 'আজ ২০% ছাড়', skipRecent: false }))._id}/check`);
ok('Bangla counts 70 to an SMS', r.body.sms.most === 1 && r.body.sms.parts === 2, JSON.stringify(r.body.sms));

/* who may do what (E1f) */
const writer = await reg('Wasim Writer', `Wasim ${stamp}`);
const org = (await call('GET', '/tenant/api/auth/self', null, t)).body.organization?._id;
const role = (await call('POST', '/tenant/api/org/roles', { name: 'Marketing writer', permissions: ['records:view', 'marketing:write'] }, t)).body;
ok('a role with the new permission', role.permissions?.includes('marketing:write'), JSON.stringify(role).slice(0, 160));
const w = (await db.collection('tenantusers').findOne({ email: `wasim${stamp}@example.com` }))._id;
await db.collection('organizationmembers').insertOne({ organization: oid(org), user: w, role: oid(role._id), status: 'active', allProjects: true, projects: [], createdAt: new Date(), updatedAt: new Date() });
const wt = (await call('POST', `/tenant/api/org/switch/${org}`, null, writer.token)).body?.token;
r = await m('GET', '/', null, wt);
ok('a writer sees it, can’t send or set it up', r.body.can?.write && !r.body.can.send && !r.body.can.setup, `${r.status} ${JSON.stringify(r.body.can || r.body)}`);
r = await m('POST', '/campaigns', { text: 'From Wasim', groups: [vip._id], skipRecent: false }, wt);
const wc = r.body;
ok('they write', wc.status === 'draft', r.body?.message);
r = await m('POST', `/campaigns/${wc._id}/send`, { at: null }, wt);
ok('they can’t send', r.status === 403, r.body?.message);
r = await m('POST', `/campaigns/${wc._id}/ask`, null, wt);
ok('they ask', r.body.askedBy === 'Wasim Writer', r.body?.message);
ok('a manager hears', JSON.stringify((await call('GET', '/tenant/api/notifications', null, t)).body).includes('asks you to send'));
ok('they can’t change the account', (await m('PUT', '/sms', {}, wt)).status === 403);

/* the dashboard (ES-08) */
r = await m('GET', '/dashboard?days=7');
const d = r.body;
const sentAll = (await db.collection('marketingcampaigns').find({ project: oid(project._id) }).toArray()).reduce((n, x) => n + x.counts.sent, 0);
ok('the numbers add up', d.now.messages === sentAll && d.now.clicked === 1 && d.now.stopped === 1 && d.series.length === 7 && d.series[6].messages === d.now.messages, JSON.stringify(d.now));
ok('what needs a look, what’s next, the last ones', d.attention.some(a => a.kind === 'asked') && d.open.length >= 1 && d.last.length === 5 && d.fresh === false, JSON.stringify(d.attention));

/* another project sees none of it */
const other = (await call('POST', '/tenant/api/projects', { name: 'Other', type: 'app' }, t)).body;
r = await call('GET', `/tenant/api/p/${other._id}/marketing/campaigns/${c._id}`, null, t);
ok('another project can’t open it', r.status === 404);

/* off, on, removed (E1e) */
ok('what turning off stops is named', (await m('GET', '/open')).body.doc.some(o => o._id === c._id));
await m('POST', '/off');
ok('off: no section, the campaign waits', (await section()).length === 0 && (await m('GET', `/campaigns/${c._id}`)).body.status === 'paused');
ok('off: stop links still work', (await rawFetch(L(code))).status === 200);
r = await m('POST', '/on');
ok('on again at once', r.body.status === 'on');
await m('POST', '/remove');
ok('removed: cancelled, contacts kept', (await m('GET', '/')).body.contacts > 200 && (await db.collection('marketingcampaigns').findOne({ _id: oid(c._id) })).status === 'stopped');
r = await m('DELETE', '/data');
ok('its data deleted for good', r.body.status === 'none' && r.body.contacts === 0 && !(await db.collection('campaignrecipients').findOne({ project: oid(project._id) })));

await mongoose.disconnect();
done();
