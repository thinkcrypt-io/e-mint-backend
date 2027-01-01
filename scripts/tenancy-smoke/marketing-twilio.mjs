// Twilio, more than one country and gateway, country rules, delivery reports and STOP (docs/marketing/EMAIL_SMS.md §21,
// ES-15), against twilio-stub.mjs and sms-stub.mjs, never a real gateway. The backend needs what marketing.mjs needs, and
// TWILIO_STUB_URL=http://127.0.0.1:4589, SMS_LOOK_MS=50, SMS_HOURS_STUB=<file> (the same for this script). Reads dist/.
import fs from 'fs';
import mongoose from 'mongoose';
import { ROOT, call, ok as say, done, rawFetch } from './lib.mjs';
const ok = (what, fine, why = '') => say(what, !!fine, fine ? '' : typeof why === 'string' ? why : JSON.stringify(why));
const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('local scratch database only');
const HOURS = process.env.SMS_HOURS_STUB;
if (!HOURS) throw new Error('SMS_HOURS_STUB: the file the backend reads the hours from');
const ALL = ['US', 'GB', 'IN', 'AE', 'AU'];
const hours = async o => { fs.writeFileSync(HOURS, JSON.stringify({ ...Object.fromEntries(ALL.map(c => [c, null])), ...o })); await wait(300); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(200); } };
const on = base => async (path, body) => (await rawFetch(base + path, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json();
const tw = on(process.env.TWILIO_STUB_URL || 'http://127.0.0.1:4589');
const bd = on(process.env.SMS_STUB_URL || 'http://127.0.0.1:4587');
const SID = `AC${'a'.repeat(32)}`, TOKEN = 'b'.repeat(32), SERVICE = `MG${'c'.repeat(32)}`, FROM = '+14155550100';
const KEYS = { accountSid: SID, authToken: TOKEN, sender: FROM };
await hours({});
await tw('/control', { clear: true, smsUrl: 'https://demo.twilio.com/welcome/sms/reply/', serviceUrl: null });
await bd('/control', { mode: 'ok', balance: 500, clear: true });

/* ------------------------------------------ the rules, without a server */
const R = await import('../../dist/library/functions/marketing/rules.js');
const home = { rules: { from: 9, to: 21 }, timeZone: 'Asia/Dhaka', home: 'BD' };
const utc = (h, d = '2027-01-12') => Date.parse(`${d}T${String(h).padStart(2, '0')}:30:00Z`);
// This process has the variable too, and the file says "no hours": read the table itself.
ok('the US: both coasts awake', R.ruleOf('US').hours.join() === '8,21' && R.ruleOf('US').zones.length === 2);
ok('area codes: Canada, the US, the islands', ['+14165550100', '+14155550100', '+18765550100'].map(p => Object.keys(R.PLUS_ONE).find(c => R.PLUS_ONE[c].test(p)) || '').join() === 'CA,US,');
ok('Hawaii has hours of its own', R.placeOf('+18085550100', 'US') === 'US-HI' && R.placeOf('+14155550100', 'US') === 'US' && R.countryOfPlace('US-HI') === 'US');
fs.writeFileSync(HOURS, '{}');
await wait(300);
ok('New York at 9 am is Los Angeles at 6: not yet', !R.isOpen(utc(14), 'US', home) && R.isOpen(utc(18), 'US', home));
ok('…it starts when the west wakes', R.nextOpenIn(utc(14), 'US', home).toISOString() === '2027-01-12T16:00:00.000Z', R.nextOpenIn(utc(14), 'US', home)?.toISOString());
ok('…and ends when the east sleeps', R.nextCloseIn(utc(18), 'US', home).toISOString() === '2027-01-13T02:00:00.000Z', R.nextCloseIn(utc(18), 'US', home)?.toISOString());
ok('the business’s hours count by the clock there', !R.isOpen(utc(8), 'GB', home) && R.isOpen(utc(9), 'GB', home));
ok('its own country: its own clock', R.isOpen(utc(4), 'BD', home) && !R.isOpen(utc(2), 'BD', home));
ok('hours that never meet', R.nextOpenIn(utc(4), 'US', { ...home, rules: { from: 21, to: 24 } }) === null);
ok('a long one goes on the next day', R.finishIn(new Date(utc(18)), 9 * 3600, 'US', home).toISOString() === '2027-01-13T17:30:00.000Z', R.finishIn(new Date(utc(18)), 9 * 3600, 'US', home).toISOString());
ok('how they stop', [['US', FROM], ['GB', FROM], ['GB', '+447700900100'], ['GB', 'Tea'], ['IN', FROM]].map(([c, s]) => R.stopFor(c, { kind: /^\+/.test(s) ? 'number' : 'name', show: s }, true)).join() === 'reply,link,reply,link,none');
await hours({});

/* ----------------------------------------------------------- connecting */
await mongoose.connect(MONGO);
const db = mongoose.connection.db;
const oid = v => new mongoose.Types.ObjectId(String(v));
const s = Date.now();
const t = (await call('POST', '/tenant/api/auth/register', { name: 'Tina Twilio', email: `tina${s}@example.com`, password: 'market-pass-123', organization: `World ${s}`, country: 'BD' })).body.token;
const project = (await call('POST', '/tenant/api/projects', { name: 'Tea & Co', type: 'app' }, t)).body;
const m = (method, path, body) => call(method, `/tenant/api/p/${project._id}/marketing${path}`, body, t);
const conns = () => db.collection('messagingconnections').find({ project: oid(project._id) }).toArray();
await m('PUT', '/', { channels: { sms: true }, business: { name: 'Tea & Co' }, rules: { from: 0, to: 24 } });
let r = await m('GET', '/sms/country/US');
ok('a country says what it asks', r.status === 200 && /Register/.test(r.body.before[0]) && r.body.hours === '8 am to 9 pm' && /twilio\.com/.test(r.body.page), r.body);
ok('Bangladesh through Twilio is called dear', /BulkSMSBD/.test((await m('GET', '/sms/country/BD')).body.dear));
const put = (keys, more = {}) => m('PUT', '/sms', { gateway: 'twilio', countries: ['US'], keys, ...more });
for (const [what, keys, says] of [
	['an API key instead of the account', { ...KEYS, accountSid: `SK${'a'.repeat(32)}` }, /API key/],
	['a short token', { ...KEYS, authToken: 'abc' }, /32/],
	['a number without its country', { ...KEYS, sender: '4155550100' }, /country code/],
	['a name in the US', { ...KEYS, sender: 'Tea Co' }, /don’t take a name/],
]) { r = await put(keys); ok(`refused: ${what}`, r.status === 400 && says.test(r.body.message), r.body); }
r = await m('PUT', '/sms', { gateway: 'bulksmsbd', countries: ['US'], keys: {} });
ok('BulkSMSBD doesn’t send to the US', r.status === 400 && /doesn’t send to/.test(r.body.message), r.body);
r = await m('PUT', '/sms', { gateway: 'telnyx', countries: ['US'], keys: {} });
ok('a coming one is refused', r.body.code === 'gateway_coming', r.body);
r = await put({ ...KEYS, authToken: 'd'.repeat(32) });
ok('a wrong token says so', r.status === 200 && /auth token/.test(r.body.smsAccounts[0].balance.error), r.body);
r = await put({ ...KEYS, sender: '+1 (415) 555-0100' });
let a = r.body.smsAccounts?.[0];
ok('connected: balance, tidy sender, no secret', a?.balance.amount === 25.5 && a.currency === 'USD' && a.keys.sender.value === FROM && !JSON.stringify(r.body).includes(TOKEN), r.body);
ok('the price is from the account’s own price list, the dearest network', r.body.sending[0].price === 0.0083 && r.body.sending[0].stop === 'reply', r.body.sending);
ok('answers come to us: the number had none set', a?.replies.state === 'on' && (await tw('/sent')).smsUrl === a.replies.url, a?.replies);
ok('the token is sealed', !JSON.stringify((await conns())[0]).includes(TOKEN));
await tw('/control', { smsUrl: 'https://their-own.example.com/sms' });
await m('DELETE', '/sms/twilio');
ok('disconnected: their own address is left as it is', (await tw('/sent')).smsUrl === 'https://their-own.example.com/sms' && (await conns()).length === 0);
r = await put(KEYS);
ok('an address of theirs isn’t replaced unasked', r.body.smsAccounts[0].replies.state === 'taken' && (await tw('/sent')).smsUrl === 'https://their-own.example.com/sms', r.body.smsAccounts?.[0].replies);
r = await put({}, { takeReplies: true });
ok('…but is when they say so', r.body.smsAccounts[0].replies.state === 'on' && /\/public\/sms\/twilio\//.test((await tw('/sent')).smsUrl));

r = await m('POST', '/sms/test', { to: '01712345678' });
ok('a test number in another country', r.status === 400 || r.body.ok, r.body);
await tw('/control', { ends: 'unregistered' });
r = await m('POST', '/sms/test', { to: '+14155550123' });
ok('taken but never delivered fails the test, in words', r.body.ok === false && /registered/.test(r.body.message) && !r.body.view.smsAccounts[0].tested, r.body);
await tw('/control', { ends: 'delivered' });
r = await m('POST', '/sms/test', { to: '+1 415 555 0123' });
ok('a real arrival passes', r.body.ok && /arrived/.test(r.body.message) && r.body.view.smsAccounts[0].tested, r.body);
r = await m('POST', '/on');
ok('turned on', r.body.status === 'on', r.body);

/* ------------------------------------------- a second gateway, a country each */
r = await m('PUT', '/sms', { gateway: 'bulksmsbd', countries: ['BD'], keys: { apiKey: 'good-key', senderId: '8809617000001' }, prices: { BD: 0.35 } });
ok('two accounts', r.body.smsAccounts.length === 2 && r.body.sending.map(x => `${x.code}:${x.gateway}`).join() === 'US:twilio,BD:bulksmsbd', r.body.sending);
r = await m('POST', '/sms/test', { to: '01712345678' });
ok('a test for a number the account being tested doesn’t know goes by its own gateway', r.body.ok || /Twilio|BulkSMSBD/.test(r.body.message), r.body);
r = await m('POST', '/sms/test', { to: '01712345678', gateway: 'bulksmsbd' });
ok('each has its own test', r.body.ok && r.body.view.smsAccounts.every(x => x.tested), r.body);
r = await m('PUT', '/', { home: 'BD' });
ok('the home country can be chosen', r.body.country.code === 'BD', r.body.country);
ok('…only from those it sends to', (await m('PUT', '/', { home: 'FR' })).status === 400);
r = await put({}, { countries: ['US', 'GB', 'IN', 'AE'], prices: { AE: 0.1 } });
ok('more countries, prices kept or looked up', JSON.stringify(r.body.sending.filter(x => x.gateway === 'twilio').map(x => [x.code, x.price, x.stop])) === '[["US",0.0083,"reply"],["GB",0.056,"link"],["IN",0.0832,"none"],["AE",0.1,"none"]]', r.body.sending);
ok('same keys: still tested', r.body.smsAccounts.find(x => x.gateway === 'twilio').tested);
ok('balances of both', (await m('GET', '/sms/balance')).body.balances.map(b => b.currency).join() === 'USD,BDT');
const add = async (name, phone) => (await m('POST', '/contacts', { name, phone })).body;
const [uma, hal, bob, ina, ari, bdi] = [await add('Uma US', '+14155550001'), await add('Hal Hawaii', '+18085550002'), await add('Bob UK', '+447700900003'), await add('Ina India', '+919812345678'), await add('Ari Emirates', '+971501234567'), await add('Babu BD', '01711000111')];
ok('numbers without a code are home’s', bdi.phone === '+8801711000111');
const can = await add('Cam Canada', '+14165550004');
r = await call('GET', `/tenant/api/p/${project._id}/marketing/contacts/${can._id}`, null, t);
const make = async over => (await m('POST', '/campaigns', { everyone: true, skipRecent: false, ...over })).body;
const check = async id => (await m('GET', `/campaigns/${id}/check`)).body;
const go = async id => { const x = await m('POST', `/campaigns/${id}/send`, { at: null }); if (x.status !== 200) console.log('   send:', x.status, x.body); return x.body; };
const report = async id => (await m('GET', `/campaigns/${id}/report`)).body;
const reach = (id, st, ms) => until(async () => { const x = await report(id); return x.status === st && x; }, ms);

await bd('/control', { clear: true }); await tw('/control', { clear: true, ends: 'delivered' });
let c = await make({ text: 'Tea & Co: 20% off today' });
let k = await check(c._id);
ok('Canada isn’t sent to', k.who.reach === 6 && k.who.abroad === 1, k.who);
ok('each country its own price, two currencies', k.sms.accounts.length === 2 && k.sms.accounts.find(x => x.currency === 'USD').cost === 0.26 && k.sms.accounts.find(x => x.currency === 'BDT').cost === 0.35, k.sms.accounts);
ok('no stop line is said', k.notes.some(n => /India/.test(n) && /stop line/.test(n)), k.notes);
ok('the message names them, so no note about that', !k.notes.some(n => /only see a number/.test(n)), k.notes);
ok('without the name there is one', (await check((await make({ text: 'Sale today' }))._id)).notes.some(n => /United States/.test(n) && /Tea & Co/.test(n)));
k = await check((await make({ text: 'Tea & Co sale https://tea.example.com/x' }))._id);
ok('a link leaves out where links are blocked', k.who.links === 2 && k.who.reach === 4, k.who);
ok('…www without https:// too', (await check((await make({ text: 'Tea & Co sale www.teaco.com now' }))._id)).who.links === 2);

await go(c._id);
let x = await reach(c._id, 'sent');
let sent = (await tw('/sent')).sent;
ok('everyone once, through their own gateway', x?.counts?.sent === 6 && sent.length === 5 && (await bd('/sent')).sent.length === 1, [x?.status, x?.reason, x?.counts, sent.length]);
const to = p => sent.find(y => y.To === p)?.Body || '';
ok('the US answers STOP', to(uma.phone).endsWith('\nReply STOP to opt out'), to(uma.phone));
ok('the UK has a link', /\nStop: mintapp\.site\/l\/\w{8}$/.test(to(bob.phone)), to(bob.phone));
ok('India and the Emirates: no link', to(ina.phone) === 'Tea & Co: 20% off today' && to(ari.phone) === 'Tea & Co: 20% off today', to(ina.phone));
ok('the cost in each currency', JSON.stringify(x.costs.map(y => y.currency).sort()) === '["BDT","USD"]' && x.costs.find(y => y.currency === 'USD').amount === 0.26, x.costs);
x = await until(async () => { const y = await report(c._id); return y.counts.delivered === 5 && y; });
ok('delivered, whatever order the reports came in', x?.counts.delivered === 5 && x.counts.undelivered === 0 && x.reports === 'some', x?.counts || await report(c._id));
ok('the delivered are listed', (await m('GET', `/campaigns/${c._id}/people?state=delivered`)).body.total === 5);
ok('each SMS has an end of its own for Twilio', sent.every(y => Number(y.ValidityPeriod || 36000) <= 36000 && /\/status\/\w{8}$/.test(y.StatusCallback)), sent[0]);

/* --------------------------------------------------- who may call back */
const code = sent[0].StatusCallback.split('/').pop();
const url = sent[0].StatusCallback;
r = await tw('/hook', { url, body: { MessageSid: sent[0].sid, MessageStatus: 'undelivered', ErrorCode: '30003' }, signature: 'forged' });
ok('a forged report is refused', r.status === 403);
await tw('/hook', { url, body: { MessageSid: sent[0].sid, MessageStatus: 'undelivered', ErrorCode: '30003' } });
ok('a second ending changes nothing', (await report(c._id)).counts.undelivered === 0);
await tw('/hook', { url, body: { MessageSid: `SM${'9'.repeat(32)}`, MessageStatus: 'undelivered' } });
ok('another message’s id neither', (await report(c._id)).counts.undelivered === 0, code);
ok('an unknown account is 404', (await rawFetch(`${ROOT}/public/sms/twilio/${'0'.repeat(24)}/reply`, { method: 'POST' })).status === 404 && (await rawFetch(`${ROOT}/public/sms/twilio/x/reply`, { method: 'POST' })).status === 404);

/* ---------------------------------------------------------- STOP, START */
const replyTo = (await tw('/sent')).smsUrl;
const says = (From, Body, more = {}) => tw('/hook', { url: replyTo, body: { From, To: FROM, Body, MessageSid: 'SMx', ...more } });
const consent = async p => (await m('GET', `/contacts/${p._id}`)).body.sms;
r = await says(uma.phone, 'Thanks, stop by soon!');
ok('a sentence with stop in it isn’t STOP', r.status === 200 && /xml/.test(r.type) && /<Response><\/Response>/.test(r.text) && (await consent(uma)).can === 'yes', r);
ok('a forged STOP is refused', (await tw('/hook', { url: replyTo, body: { From: uma.phone, Body: 'STOP' }, signature: 'x' })).status === 403 && (await consent(uma)).can === 'yes');
await says(uma.phone, ' Stop. ');
await says(uma.phone, 'STOP');
ok('STOP stops them, counted once', (await consent(uma)).can === 'off' && (await consent(uma)).how === 'reply' && (await report(c._id)).counts.stopped === 1, await consent(uma));
await says(uma.phone, 'start');
ok('START brings them back', (await consent(uma)).can === 'yes');
await says(uma.phone, 'parar', { OptOutType: 'STOP' });
ok('in another language, when Twilio says so', (await consent(uma)).can === 'off');
await m('PUT', `/contacts/${bob._id}`, { sms: 'off' });
const was = await consent(bob);
await says(bob.phone, 'START');
ok('START doesn’t undo what the business did', (await consent(bob)).can === was.can && was.how !== 'reply', was);
await says('+14155559999', 'STOP');
ok('a stranger’s STOP is kept', (await db.collection('marketingcontacts').findOne({ project: oid(project._id), phone: '+14155559999' }))?.sms.can === 'off');

/* ------------------------------------------------------ when it goes wrong */
const gone = await add('Gone', '+14155551111'), lost = await add('Lost', '+14155552222'), bad = await add('Bad', '+14155553000');
const group = (await m('POST', '/groups', { name: 'US' })).body;
for (const p of [gone, lost, bad, hal]) await m('PUT', `/contacts/${p._id}`, { groups: [group._id] });
const us = over => make({ everyone: false, groups: [group._id], text: 'Tea & Co: new tea', ...over });
await tw('/control', { clear: true, ends: 'delivered' });
c = await us();
await go(c._id);
await reach(c._id, 'sent');
x = await until(async () => { const y = await report(c._id); return y.counts.undelivered === 1 && y.counts.delivered === 1 && y; });
ok('one refused, one who had stopped, one not delivered, one arrived', x?.counts.sent === 2 && x.counts.failed === 1 && x.counts.skipped === 1, x?.counts || (await report(c._id)).counts);
ok('the reason is in words', x?.reasons.some(y => y.state === 'undelivered' && /phone was off/.test(y.reason)) && x.reasons.some(y => y.state === 'failed' && /isn’t a number/.test(y.reason)), x?.reasons);
ok('Twilio knew they stopped: now we do', (await consent(gone)).can === 'off');
await m('DELETE', `/contacts/${gone._id}`); await m('DELETE', `/contacts/${bad._id}`);

await tw('/control', { clear: true, mode: 'geo' });
c = await us();
await go(c._id);
x = await reach(c._id, 'paused');
ok('a country not switched on pauses it, nobody lost', /Geo permissions/.test(x?.reason) && x.counts.failed === 0 && x.counts.sent === 0, x?.reason || await report(c._id));
await tw('/control', { mode: 'ok', ends: 'unregistered' });
await m('POST', `/campaigns/${c._id}/resume`);
await until(async () => (await report(c._id)).counts.undelivered >= 1);
x = await report(c._id);
ok('not registered: said after the fact, in words', x.reasons.some(y => y.state === 'undelivered' && /A2P 10DLC/.test(y.reason)), x.reasons);

// 12 people, so several rounds: the first reports that say "not registered" stop the rest.
const many = (await m('POST', '/groups', { name: 'Many' })).body;
await m('POST', '/contacts/import', { rows: Array.from({ length: 40 }, (_, i) => ({ name: `P ${i}`, phone: `+1415556${String(1001 + i)}` })), agreed: true, groups: [many._id] });
await tw('/control', { clear: true, ends: 'unregistered' });
c = await make({ everyone: false, groups: [many._id], text: 'Tea & Co: hello' });
await go(c._id);
x = await reach(c._id, 'paused');
ok('it stops the rest from going the same way', /10DLC/.test(x?.reason) && x.counts.sent < 40, [x?.reason, x?.counts, (await report(c._id)).status]);
await tw('/control', { ends: 'delivered', callbacks: 'twice' });
await m('POST', `/campaigns/${c._id}/resume`);
x = await reach(c._id, 'sent');
ok('fixed and carried on: everyone once', x?.counts.sent === 40 && new Set((await tw('/sent')).sent.map(y => y.To)).size === 40 && (await tw('/sent')).sent.length === 40, x?.counts || await report(c._id));
ok('a report sent twice counts once', await until(async () => { const n = (await report(c._id)).counts; return n.delivered + n.undelivered === 40; }), (await report(c._id)).counts);

await tw('/control', { clear: true, ends: 'delivered', callbacks: 'before', mode: 'silent' });
c = await us();
await go(c._id);
x = await until(async () => { const y = await report(c._id); return y.counts.sent === 2 && y; });
ok('its answer was lost but a report came: it was sent', x?.counts.unsure === 0 && x.counts.parts === 2, x?.counts || await report(c._id));
await m('POST', `/campaigns/${c._id}/cancel`);
await tw('/control', { clear: true, mode: 'silent', ends: 'none', callbacks: 'after' });
// Silent, and the reports come later than our "not sure": the one that says "sent" settles it.
c = await us();
await go(c._id);
x = await until(async () => { const y = await report(c._id); return y.counts.sent === 2 && y; });
ok('…also when it comes after', x?.counts.unsure === 0, x?.counts || await report(c._id));
await m('POST', `/campaigns/${c._id}/cancel`);

await tw('/control', { clear: true, mode: 'busy' });
c = await us();
await go(c._id);
x = await until(async () => { const y = await report(c._id); return y.waiting && y; });
ok('busy: it waits and tries again', x?.counts.sent === 0 && /tries again/.test(x.reason), x || await report(c._id));
await m('POST', `/campaigns/${c._id}/cancel`);

/* ------------------------------------------------------------ the night */
await tw('/control', { clear: true, mode: 'ok', ends: 'delivered' });
await bd('/control', { clear: true });
const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/London' }).format(new Date()));
const night = h < 20 ? [h + 2, h + 4] : [1, 3];
await hours({ GB: night });
const mix = (await m('POST', '/groups', { name: 'Mix' })).body;
await m('PUT', `/contacts/${bob._id}`, { sms: 'yes', groups: [mix._id] });
const bob2 = await add('Bea UK', '+447700900005');
for (const p of [bob2, hal, bdi]) await m('PUT', `/contacts/${p._id}`, { groups: [mix._id] });
c = await make({ everyone: false, groups: [mix._id], text: 'Tea & Co: good morning' });
k = await check(c._id);
ok('the check says who waits for the morning', k.sms.countries.find(y => y.code === 'GB')?.opensAt && !k.sms.countries.find(y => y.code === 'US').opensAt && !k.when.moved && new Date(k.when.endsAt) > new Date(k.sms.countries.find(y => y.code === 'GB').opensAt), [k.sms.countries, k.when]);
await go(c._id);
x = await until(async () => { const y = await report(c._id); return y.waiting && y; });
ok('the rest got it, the UK waits for its morning', x?.counts.sent === 2 && /United Kingdom/.test(x.reason) && !(await tw('/sent')).sent.some(y => /^\+44/.test(y.To)), x || await report(c._id));
await hours({});
await db.collection('marketingcampaigns').updateOne({ _id: oid(c._id) }, { $set: { retryAt: null } });
x = await reach(c._id, 'sent');
ok('…and gets it then', x?.counts.sent === 3, x?.counts);

/* ------------------------------------------------ changing the accounts */
const later = new Date(Date.now() + 3 * 86400000).toISOString();
c = await make({ everyone: false, groups: [mix._id], text: 'Tea & Co: later' });
await m('POST', `/campaigns/${c._id}/send`, { at: later });
r = await put({}, { countries: ['US', 'IN'] });
ok('a country someone waits in isn’t left', r.status === 409 && /on its way/.test(r.body.message), r.body);
ok('nor its account removed', (await m('DELETE', '/sms/twilio')).status === 409);
await m('POST', `/campaigns/${c._id}/cancel`);
r = await put({}, { countries: ['US', 'GB', 'CA'] });
ok('Canada added: its people are found', r.status === 200 && (await check((await make({ text: 'Tea & Co hi' }))._id)).sms.countries.some(y => y.code === 'CA'), r.body?.message);
r = await put({}, { countries: ['US', 'GB', 'CA', 'BD'] });
ok('a country moves from one account to the other', r.body.sending.find(y => y.code === 'BD')?.gateway === 'twilio' && r.body.smsAccounts.find(y => y.gateway === 'bulksmsbd').countries.length === 0, r.body.sending);
await m('PUT', '/sms', { gateway: 'bulksmsbd', countries: ['BD'], keys: {} });
r = await put({ ...KEYS, sender: SERVICE }, { countries: ['US', 'GB'] });
ok('a Messaging Service: asks for a test, answers set there', r.body.smsAccounts.find(y => y.gateway === 'twilio').tested === false && /\/reply$/.test((await tw('/sent')).serviceUrl || ''), r.body);
c = await make({ everyone: false, groups: [mix._id], text: 'Tea & Co: x' });
ok('until then nothing goes through it, and it’s named', (await check(c._id)).problems.some(p => /Twilio needs a test/.test(p.text)), (await check(c._id)).problems);
await m('POST', '/sms/test', { to: '+14155550123', gateway: 'twilio' });
ok('a service sends by its id', (await tw('/sent')).sent.at(-1).MessagingServiceSid === SERVICE);
r = await m('DELETE', '/sms/bulksmsbd');
ok('one account removed, the other stays', r.status === 200 && r.body.smsAccounts.length === 1 && r.body.country.code === 'US', r.body);
ok('the last one can’t go while SMS is on', (await m('DELETE', '/sms/twilio')).body.code === 'last_gateway');

/* --------------------------------------------------------- the dashboard */
const d = (await m('GET', '/dashboard?days=7')).body;
ok('the dashboard: both currencies, delivered', d.now.costs.length === 2 && d.now.delivered > 40 && d.now.undelivered >= 2, d.now);
await m('POST', '/remove');
ok('removed: STOP still counts', (await says(hal.phone, 'STOP')).status === 200 && (await db.collection('marketingcontacts').findOne({ _id: oid(hal._id) })).sms.can === 'off');
await m('DELETE', '/data');
ok('deleted: answers don’t come here any more', !(await tw('/sent')).serviceUrl);
await mongoose.disconnect();
done();
