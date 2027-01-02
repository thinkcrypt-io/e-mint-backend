// An SMS company the owner fills in themself (docs/marketing/EMAIL_SMS.md §22, ES-16), against own-sms-stub.mjs, never a
// real one. The backend needs what marketing-twilio.mjs needs, and OWN_SMS_STUB_URL=http://127.0.0.1:4591
// OWN_SMS_TIMEOUT_MS=900. Reads dist/: `npx tsc` first.
import mongoose from 'mongoose';
import { call, ok as say, done, rawFetch } from './lib.mjs';
const ok = (what, fine, why = '') => say(what, !!fine, fine ? '' : typeof why === 'string' ? why : JSON.stringify(why)?.slice(0, 700));
const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('local scratch database only');
const STUB = (process.env.OWN_SMS_STUB_URL ||= 'http://127.0.0.1:4591');
const KEY = 'good-own-key';
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(200); } };
const own = async (path, body) => (await rawFetch(STUB + path, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json();
const mode = (m, clear = true) => own('/control', { mode: m, clear });
await mode('ok');

/* ------------------------------------- reading answers, without a server */
const O = await import('../../dist/library/functions/marketing/gateways/own.js');
const first = (text, to = '+8801712345678') => O.marksOf(text, to)[0]?.label || '';
ok('JSON: the part that tells', first('{"data":{"request_id":123},"msg":"Request successfully submitted","error":0}') === 'error is “0”', O.marksOf('{"data":{"request_id":123},"msg":"Request successfully submitted","error":0}'));
ok('…not what changes each time', !O.marksOf('{"status":"OK","messageId":"ab12","to":"8801712345678","parts":1,"balance":"12.5","sent_at":"2027-01-02 10:00"}', '+8801712345678').some(m => /to is|parts is|balance is|sent_at is|messageId is/.test(m.label)));
ok('…an id can be looked for instead', O.marksOf('{"messageId":"ab12"}').map(m => m.label).join() === 'It has a messageId', O.marksOf('{"messageId":"ab12"}'));
ok('words: up to what changes', O.marksOf('OK: 0; Sent queued message ID: 941596d028699601').map(m => m.label).join('|') === 'It starts with “OK: 0”|It starts with “OK: 0; Sent queued message ID”', O.marksOf('OK: 0; Sent queued message ID: 941596d028699601'));
ok('pipes: 1701|880…|id', first('1701|8801712345678:8a7e7b62') === 'It starts with “1701”', O.marksOf('1701|8801712345678:8a7e7b62'));
ok('XML', first('<?xml version="1.0"?><r><text>Success</text><code>0</code></r>') === 'code is “0”', O.marksOf('<?xml version="1.0"?><r><text>Success</text><code>0</code></r>'));
ok('an empty one', first('') === 'It answers without an error and says nothing');
ok('JSON cut short isn’t pointed at', O.marksOf('{"status":"OK","da').length === 0);
const nested = O.requestFor({ name: 'x', method: 'POST', url: 'https://x.example', body: 'json', numbers: 'plain', parts: [{ id: 'a', in: 'body', name: 'messages[0].to[]', role: 'to', value: '' }, { id: 'b', in: 'body', name: 'messages[0].content.text', role: 'text', value: '' }, { id: 'c', in: 'body', name: 'route', role: 'fixed', value: '5', raw: true }] }, {}, { to: '+14155550123', text: 'Hi "you"\n✓' }, []);
ok('fields inside fields', nested.body === '{"messages":[{"to":["14155550123"],"content":{"text":"Hi \\"you\\"\\n✓"}}],"route":5}', nested.body);

/* --------------------------------------------------------------- saving */
await mongoose.connect(MONGO);
const db = mongoose.connection.db;
const oid = v => new mongoose.Types.ObjectId(String(v));
const s = Date.now();
const t = (await call('POST', '/tenant/api/auth/register', { name: 'Omar Own', email: `omar${s}@example.com`, password: 'market-pass-123', organization: `Local ${s}`, country: 'BD' })).body.token;
let project = (await call('POST', '/tenant/api/projects', { name: 'Tea & Co', type: 'app' }, t)).body;
const m = (method, path, body) => call(method, `/tenant/api/p/${project._id}/marketing${path}`, body, t);
const conns = () => db.collection('messagingconnections').find({ project: oid(project._id) }).toArray();
await m('PUT', '/', { channels: { sms: true }, business: { name: 'Tea & Co' }, rules: { from: 0, to: 24 } });
const part = (name, role, value = '', more = {}) => ({ in: 'body', name, role, value, ...more });
const FORM = { name: 'Dhaka SMS', method: 'POST', url: `${STUB}/form`, body: 'form', numbers: 'plain', parts: [part('api_key', 'key', KEY), part('to', 'to'), part('msg', 'text'), part('sender_id', 'sender', 'TeaCo'), part('type', 'letters', 'text', { other: 'unicode' }), part('ref', 'id')] };
const put = (o, more = {}) => m('PUT', '/sms', { gateway: 'own', countries: ['BD'], own: o, ...more });
const swap = (name, p) => FORM.parts.map(x => (x.name === name ? { ...x, ...p } : x));
for (const [what, o, says] of [
	['no name', { ...FORM, name: '' }, /name of your SMS company/],
	['no address', { ...FORM, url: '' }, /web address/],
	['not an address', { ...FORM, url: 'sms.example' }, /whole web address/],
	['http', { ...FORM, url: 'http://example.com/send' }, /https/],
	['this computer', { ...FORM, url: 'https://127.0.0.1/send' }, /private network/],
	['…by name', { ...FORM, url: 'https://localhost:5148/send' }, /private network|No server/],
	['…in IPv6', { ...FORM, url: 'https://[::1]/send' }, /private network/],
	['…as a whole number', { ...FORM, url: 'https://2130706433/send' }, /private network/],
	['an office network', { ...FORM, url: 'https://192.168.0.10/send' }, /private network/],
	['a cloud’s own address', { ...FORM, url: 'https://169.254.169.254/latest' }, /private network/],
	['no such server', { ...FORM, url: 'https://no-such-host.invalid/send' }, /No server answers/],
	['a password in the address', { ...FORM, url: 'https://me:pw@example.com/send' }, /user name and password/],
	['fields in the address', { ...FORM, url: `${STUB}/form?api_key=x` }, /after the \?/],
	['no number field', { ...FORM, parts: swap('to', { role: 'fixed', value: 'x' }) }, /person’s number/],
	['two messages', { ...FORM, parts: swap('ref', { role: 'text' }) }, /Only one field can hold the message/],
	['no key', { ...FORM, parts: swap('api_key', { value: '' }) }, /Paste what goes in api_key/],
	['no sender', { ...FORM, parts: swap('sender_id', { value: '' }) }, /sender ID/],
	['a header that is ours', { ...FORM, parts: [...FORM.parts, part('Host', 'fixed', 'evil', { in: 'header' })] }, /Host/],
	['two lines in a header', { ...FORM, parts: [...FORM.parts, part('X-A', 'fixed', 'a\r\nX-B: c', { in: 'header' })] }, /header/],
	['a field called __proto__', { ...FORM, body: 'json', parts: [...FORM.parts, part('__proto__.x', 'fixed', '1')] }, /can’t be a field name/],
	['fields that don’t fit', { ...FORM, body: 'json', parts: [...FORM.parts, part('to.x', 'fixed', '1')] }, /doesn’t fit/],
	['the name of one of ours', { ...FORM, name: 'twilio' }, /already one/],
]) { const r = await put(o); ok(`refused: ${what}`, r.status === 400 && says.test(r.body.message), r.body); }
ok('nothing was saved by those, and nobody was asked', (await conns()).length === 0 && (await own('/sent')).asked === 0);
ok('one that isn’t there', (await m('PUT', '/sms', { gateway: 'own-deadbeef', countries: ['BD'], own: FORM })).status === 404);

let r = await put(FORM, { prices: { BD: 0.3 } });
let a = r.body.smsAccounts?.[0];
const id = a?.gateway;
ok('saved, untested, in the country’s own money', r.status === 200 && /^own-[0-9a-f]{8}$/.test(id) && !a.tested && a.name === 'Dhaka SMS' && a.currency === 'BDT' && a.balance === null && a.sender.show === 'TeaCo', r.body);
ok('the key is never sent back', !JSON.stringify(r.body).includes(KEY) && a.own.parts[0].set === true && a.own.parts[0].value === '');
ok('…and sealed where it’s kept', !JSON.stringify(await conns()).includes(KEY));
ok('it isn’t in the list old panels draw', !r.body.gateways.some(g => /^own/.test(g.id)) && r.body.ownGateways.left === 4, r.body.ownGateways);
ok('country: link stop, its price', r.body.sending[0].stop === 'link' && r.body.sending[0].price === 0.3 && r.body.sending[0].gateway === id, r.body.sending);
ok('no balance, no error', (await m('GET', '/sms/balance')).body.balances[0].amount === null && !(await m('GET', '/sms/balance')).body.balances[0].error);
ok('can’t be turned on yet', (await m('POST', '/on')).status === 409);
ok('can’t be confirmed before a test', (await m('POST', '/sms/confirm', { gateway: id, arrived: true, mark: 0 })).status === 409);

/* ------------------------------------------------------------- the test */
const test = (to = '01712345678', gateway = id) => m('POST', '/sms/test', { to, gateway });
const confirm = (body, gateway = id) => m('POST', '/sms/confirm', { gateway, arrived: true, ...body });
const mine = (v, gateway = id) => v.smsAccounts.find(x => x.gateway === gateway);
r = await test();
a = mine(r.body.view);
ok('taken: it asks whether it arrived', r.body.ok === false && a.test.asking && !a.tested && /Did the SMS arrive/.test(r.body.message) && /successfully submitted/.test(a.test.answer), r.body);
let got = (await own('/sent')).sent[0];
ok('what it was asked', got.raw.startsWith(`api_key=${KEY}&to=8801712345678&msg=Tea%20%26%20Co%3A%20this%20is%20a%20test`) && got.body.type === 'text' && got.body.sender_id === 'TeaCo' && /^[0-9a-f]{16}$/.test(got.body.ref) && !got.headers.cookie && !got.headers.authorization, got.raw);
ok('what shows a yes, in words', a.test.marks[0] === 'error is “0”', a.test.marks);
r = await confirm({ arrived: false });
ok('it didn’t arrive', r.body.ok === false && !mine(r.body.view).test.asking && !mine(r.body.view).tested, r.body);
ok('…then a new test is needed', (await confirm({ mark: 0 })).status === 409);
await test();
ok('words that aren’t in the answer', (await confirm({ text: 'DELIVERED' })).status === 400);
ok('nothing chosen', (await confirm({})).status === 400);
r = await confirm({ mark: 0 });
ok('confirmed: it works', r.body.ok && mine(r.body.view).tested && mine(r.body.view).own.yes === 'error is “0”', r.body);
r = await test();
ok('the next test knows by itself', r.body.ok && /Sent to/.test(r.body.message) && mine(r.body.view).tested, r.body);

for (const [how, says] of [['refuse', /Authorization required/], ['login', /let us in.*IP list.*IP is not allowed/], ['gone', /Nothing takes SMS/], ['moved', /another address/], ['busy', /busy/], ['down', /error of its own/], ['silent', /didn’t answer/], ['drop', /didn’t answer/]]) {
	await mode(how);
	r = await test();
	ok(`test, company says: ${how}`, r.body.ok === false && says.test(r.body.message) && !mine(r.body.view).tested, r.body.message || r.body);
}
await mode('echo');
r = await test();
ok('a key it repeats isn’t shown', !JSON.stringify(r.body).includes(KEY) && /•••/.test(mine(r.body.view).test.answer) && !JSON.stringify(await conns()).includes(KEY), r.body.message);
await mode('big');
r = await test();
ok('an endless answer is cut', r.body.ok === false && JSON.stringify(r.body).length < 60000, r.body.message?.length);
await mode('ok');
r = await test();
ok('well again', r.body.ok && mine(r.body.view).tested, r.body);

/* ------------------------------------------------------------- changing */
const saved = () => m('GET', '/').then(x => mine(x.body).own);
let o = await saved();
r = await put({ ...o, name: 'Dhaka SMS Ltd' }, { gateway: id });
ok('another name: still tested', mine(r.body).tested && mine(r.body).name === 'Dhaka SMS Ltd', r.body);
r = await put(undefined, { gateway: id, prices: { BD: 0.4 } });
ok('another price: still tested', mine(r.body).tested && r.body.sending[0].price === 0.4, r.body);
r = await put({ ...o, url: 'https://example.com/collect' }, { gateway: id });
ok('the keys don’t go to another server', r.status === 400 && /another server/.test(r.body.message), r.body);
ok('…nor when a key turns into a shown field', !JSON.stringify((await put({ ...o, parts: o.parts.map(p => (p.role === 'key' ? { ...p, role: 'fixed' } : p)) }, { gateway: id })).body).includes(KEY));
r = await put({ ...o, parts: o.parts.map(p => (p.name === 'api_key' ? { ...p, value: KEY } : p)) }, { gateway: id });
ok('put back', r.status === 200, r.body);
await test(); r = await test();
ok('tested again with what its yes was', r.body.ok, r.body);
o = await saved();
r = await put({ ...o, parts: o.parts.map(p => (p.name === 'sender_id' ? { ...p, value: '8809617000001' } : p)) }, { gateway: id });
ok('another sender needs a new test', !mine(r.body).tested && mine(r.body).sender.kind === 'number' && /changed/.test(r.body.problems[0]?.text), r.body.problems);
r = await test();
ok('…which passes by itself', r.body.ok && mine(r.body.view).tested);
ok('turned on', (await m('POST', '/on')).body.status === 'on');

/* --------------------------------------------------- the other companies */
// A project of its own: there are 20 test messages an hour in each.
const main = project;
project = (await call('POST', '/tenant/api/projects', { name: 'Tea Two', type: 'app' }, t)).body;
await m('PUT', '/', { channels: { sms: true }, business: { name: 'Tea & Co' }, rules: { from: 0, to: 24 } });
await put(FORM);
const kinds = {
	json: [{ name: 'Json Co', method: 'POST', url: `${STUB}/json`, body: 'json', numbers: 'local', parts: [part('api_token', 'key', KEY), part('sid', 'sender', 'TEA'), part('sms[0].msisdn', 'to'), part('sms[0].text', 'text'), part('sms[0].csms_id', 'id'), part('route', 'fixed', '5', { raw: true })] }, 'status is “SUCCESS”', g => g.to === '01712345678' && g.body.route === 5 && g.body.sms.length === 1],
	bearer: [{ name: 'Bearer Co', method: 'POST', url: `${STUB}/bearer`, body: 'json', numbers: 'plus', parts: [part('Authorization', 'key', `Bearer ${KEY}`, { in: 'header' }), part('recipients[]', 'to'), part('body', 'text'), part('sender', 'sender', 'TEA')] }, 'statusCode is “201”', g => g.to === '+8801712345678' && g.headers.authorization === `Bearer ${KEY}`],
	words: [{ name: 'Words Co', method: 'GET', url: `${STUB}/words`, body: 'form', numbers: 'bare', parts: [part('user', 'fixed', 'tea'), part('pass', 'key', KEY), part('to', 'to'), part('text', 'text')] }, 'It starts with “OK: 0”', g => g.method === 'GET' && g.to === '1712345678' && !g.raw],
	xml: [{ name: 'Xml Co', method: 'POST', url: `${STUB}/xml`, body: 'form', numbers: 'plain', parts: [part('key', 'key', KEY), part('mobile', 'to'), part('message', 'text')] }, 'code is “0”', () => true],
};
const ids = {};
for (const [k, [req, mark, fine]] of Object.entries(kinds)) {
	await mode('ok');
	const before = (await m('GET', '/')).body.smsAccounts.map(x => x.gateway);
	r = await put(req, { countries: ['BD'] });
	const made = r.body.smsAccounts?.find(x => !before.includes(x.gateway));
	ids[k] = made?.gateway;
	r = await test('01712345678', ids[k]);
	const g = (await own('/sent')).sent[0];
	ok(`${k}: asked its way`, g && g.text.startsWith('Tea & Co: this is a test') && fine(g), g || r.body);
	ok(`${k}: its yes`, mine(r.body.view, ids[k])?.test.marks[0] === mark, mine(r.body.view, ids[k])?.test.marks);
	r = await confirm({ mark: 0 }, ids[k]);
	ok(`${k}: works`, mine(r.body.view, ids[k])?.tested, r.body);
	await mode('refuse');
	r = await test('01712345678', ids[k]);
	ok(`${k}: its no isn’t taken for a yes`, r.body.ok === false && !mine(r.body.view, ids[k]).tested, r.body.message);
}
ok('a country is in one of them', (await m('GET', '/')).body.sending.length === 1);
r = await put({ ...FORM, name: 'A sixth' });
ok('no more than five', r.status === 409 && /5/.test(r.body.message), r.body);
ok('two with one name', (await put({ ...kinds.xml[0], name: 'json co' }, { gateway: ids.xml })).status === 400);
for (const k of Object.values(ids)) await m('DELETE', `/sms/${k}`);
ok('removed', (await conns()).length === 1);
project = main;
r = await put(undefined, { gateway: id, countries: ['BD', 'GB'], prices: { GB: 1.5 } });
ok('two countries', r.body.sending?.map(x => `${x.code}:${x.price}`).sort().join() === 'BD:0.4,GB:1.5', r.body);

/* ------------------------------------------------------------- campaigns */
await mode('ok'); await test();
await m('POST', '/contacts/import', { rows: [...Array(12)].map((_, i) => ({ name: `Rahim ${i + 1}`, phone: `0171100${1001 + i}` })), agreed: true });
await m('POST', '/contacts', { name: 'Bob UK', phone: '+447700900003' });
await m('POST', '/contacts', { name: 'Bad', phone: '01711002000' });
const make = async over => (await m('POST', '/campaigns', { everyone: true, skipRecent: false, ...over })).body;
const go = async c => { const x = await m('POST', `/campaigns/${c}/send`, { at: null }); if (x.status !== 200) console.log('   send:', x.status, x.body); return x.body; };
const report = async c => (await m('GET', `/campaigns/${c}/report`)).body;
const reach = (c, st) => until(async () => { const x = await report(c); return x.status === st && x; }, 25000);
await mode('ok');
let c = await make({ text: 'Tea & Co: 20% off today' });
let k = (await m('GET', `/campaigns/${c._id}/check`)).body;
ok('the check: its cost, no balance to compare', !k.problems.length && k.sms.accounts[0].name === 'Dhaka SMS' && k.sms.accounts[0].balance.amount === null && k.sms.accounts[0].enough === null && k.sms.cost > 0, k.problems || k);
await go(c._id);
let x = await reach(c._id, 'sent');
let out = (await own('/sent')).sent;
ok('everyone once', x?.counts?.sent === 13 && out.length === 13 && new Set(out.map(y => y.to)).size === 13, [x?.status, x?.reason, x?.counts, out.length]);
ok('one person’s no is theirs', x?.counts?.failed === 1, x?.counts);
ok('a stop link in each', out.every(y => /\nStop: mintapp\.site\/l\/\w{8}$/.test(y.text)), out[0]?.text);
ok('no promise of delivery reports', x?.reports === undefined || x.reports === 'none', x?.reports);
await mode('ok');
c = await make({ text: 'চা আজ ২০% ছাড়' });
await go(c._id); await reach(c._id, 'sent');
ok('other letters: the other value', (await own('/sent')).sent.every(y => y.body.type === 'unicode') && (await own('/sent')).sent.length === 13);

await mode('refuse');
c = await make({ text: 'Tea & Co: refused' });
await go(c._id); x = await reach(c._id, 'paused');
ok('a no to everyone stops it', x && /Nobody in the last \d+ got it.*Authorization required/.test(x.reason) && (await own('/sent')).asked <= 10, [x?.reason, (await own('/sent')).asked]);
await mode('ok');
await m('POST', `/campaigns/${c._id}/resume`); x = await reach(c._id, 'sent');
out = (await own('/sent')).sent;
ok('…and the rest go on, nobody twice', x && new Set(out.map(y => y.to)).size === out.length && out.length === 14 - 10 - (x.counts.failed > 10 ? 1 : 0), [x?.counts, out.length]);
await mode('login');
c = await make({ text: 'Tea & Co: key' });
await go(c._id); x = await reach(c._id, 'paused');
ok('a key that’s refused stops it, and nobody is lost', x && /let us in/.test(x.reason) && !x.counts.sent, [x?.reason, x?.counts]);
await mode('ok');
await m('POST', `/campaigns/${c._id}/resume`); x = await reach(c._id, 'sent');
ok('…then everyone gets it', x?.counts?.sent === 13, x?.counts);
await mode('silent');
c = await make({ text: 'Tea & Co: silent' });
await go(c._id); x = await until(async () => { const y = await report(c._id); return y.reason && y; });
out = (await own('/sent')).sent;
ok('no answer: not sure, it waits, nobody twice', x && /can’t tell/.test(x.reason) && x.counts.sent === 0 && x.counts.unsure === out.length && new Set(out.map(y => y.to)).size === out.length, [out.length, x?.counts, x?.reason]);
await m('POST', `/campaigns/${c._id}/cancel`);

/* ------------------------------------------------------- beside the others */
const only = await db.collection('messagingconnections').findOne({ project: oid(project._id) });
ok('kept sealed through all of it', !JSON.stringify(only).includes(KEY));
await m('POST', '/off');
r = await m('DELETE', `/sms/${id}`);
ok('removed, keys and all', r.status === 200 && (await conns()).length === 0, r.body);
await mongoose.disconnect();
await mode('ok');
done();
process.exit(0);
