// Email campaigns (docs/marketing/EMAIL_SMS.md ES-13): the draft and its check, sending, what a mail server can answer,
// limits, pausing, opens, clicks, one-click unsubscribe, the report and the dashboard. A tiny SMTP server on 127.0.0.1:2525
// stands in for the real one: don't run it beside marketing-mail.mjs. The backend needs SMS_TICK_MS=1000, SMS_UNDO_MS=1500,
// SMS_LOST_MS=4000, MAIL_MINUTE_MS=100, MAIL_DNS_STUB (any file), SMS_STUB_URL.
import net from 'net';
import mongoose from 'mongoose';
import { ROOT, call, ok as say, done } from './lib.mjs';
const ok = (what, fine, why = '') => say(what, !!fine, fine ? '' : why);
const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('local scratch database only');
await mongoose.connect(MONGO);
const db = mongoose.connection.db;
const oid = v => new mongoose.Types.ObjectId(String(v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };

/* a mail server whose answer depends on who it's to, or on `mood` */
const inbox = [];
const tried = {};
let mood = '', slow = 0, connections = 0;
const smtp = net.createServer(sock => {
	connections++;
	sock.write('220 sink ESMTP\r\n');
	let buf = '', inData = false, msg = '', to = '';
	sock.on('error', () => undefined);
	const answer = async line => {
		const up = line.toUpperCase();
		if (inData) {
			if (line !== '.') return void (msg += line + '\n');
			inData = false;
			const raw = msg;
			msg = '';
			if (slow) await sleep(slow);
			if (to.startsWith('drop') || mood === 'drop') { inbox.push({ to, raw }); return sock.destroy(); }
			if (to.startsWith('spam') || mood === 'spam') return sock.write('554 5.7.1 Message rejected as spam id 8f3a9c2d1e77\r\n');
			inbox.push({ to, raw });
			return sock.write('250 OK queued\r\n');
		}
		if (up.startsWith('EHLO')) return sock.write('250-sink\r\n250-AUTH PLAIN\r\n250 OK\r\n');
		if (up.startsWith('AUTH')) return sock.write(mood === 'auth' ? '535 5.7.8 Authentication failed\r\n' : '235 OK\r\n');
		if (up.startsWith('MAIL') && mood === 'quota') return sock.write('550 5.4.5 Daily user sending limit exceeded\r\n');
		if (up.startsWith('RCPT')) {
			to = line.match(/<([^>]*)>/)[1];
			tried[to] = (tried[to] || 0) + 1;
			if (to.startsWith('nobody')) return sock.write('550 5.1.1 The email account that you tried to reach does not exist\r\n');
			if (to.startsWith('full')) return sock.write('452 4.2.2 The recipient’s inbox is over quota\r\n');
			if (to.startsWith('later') && tried[to] < 2) return sock.write('451 4.7.1 Greylisted, please try again later\r\n');
			if (to.startsWith('never')) return sock.write('451 4.7.1 Greylisted, please try again later\r\n');
			return sock.write('250 OK\r\n');
		}
		if (up === 'DATA') { inData = true; return sock.write('354 go\r\n'); }
		if (up === 'QUIT') { sock.write('221 bye\r\n'); return sock.end(); }
		sock.write('250 OK\r\n');
	};
	let turn = Promise.resolve();
	sock.on('data', chunk => {
		buf += chunk.toString('utf8');
		for (let i; (i = buf.indexOf('\r\n')) >= 0; ) {
			const line = buf.slice(0, i);
			buf = buf.slice(i + 2);
			turn = turn.then(() => answer(line)).catch(() => undefined);
		}
	});
});
await new Promise(r => smtp.listen(2525, '127.0.0.1', r));
const got = to => inbox.filter(m => m.to === to);
/** An email as text: its soft line breaks and =XX undone. */
const plain = raw => Buffer.from(raw.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');

/* two projects and a member who can only write */
const s = Date.now();
const reg = async (name, org) => (await call('POST', '/tenant/api/auth/register', { name, email: `${name.split(' ')[0].toLowerCase()}${s}@example.com`, password: 'market-pass-123', organization: org, country: 'BD' })).body.token;
const [t, other] = await Promise.all([reg('Emma Email', `Emails ${s}`), reg('Omar Other', `Others ${s}`)]);
const project = (await call('POST', '/tenant/api/projects', { name: 'Tea shop', type: 'app' }, t)).body;
const P = `/tenant/api/p/${project._id}`;
const m = (method, path, body, token = t) => call(method, `${P}/marketing${path}`, body, token);
const c = (method, id, path = '', body) => m(method, `/campaigns/${id}${path}`, body);
const status = async id => (await c('GET', id)).body;
let r = await call('POST', `${P}/mail-accounts/`, { name: 'Offers', fromName: 'Tea & Co', host: '127.0.0.1', port: 2525, email: 'hello@teaco.example', password: 'x' }, t);
const account = r.body.doc[0]._id;
await m('PUT', '/', { channels: { sms: false, email: true }, business: { name: 'Tea & Co', address: '1 Road, Dhaka', timeZone: 'Asia/Dhaka' }, rules: { from: 9, to: 10 } });
await m('PUT', '/mail', { account, perHour: 0, perDay: 0 });
await m('POST', '/mail/test', { to: 'me@teaco.example' });
r = await m('POST', '/on');
ok('on, with email alone and no switch', r.body?.status === 'on', r.body?.message);
const nav = (await call('GET', `${P}/get/sidebar`, null, t)).body;
if (Array.isArray(nav)) ok('the sidebar says Templates', JSON.stringify(nav).includes('"Templates"') && !JSON.stringify(nav).includes('Saved messages'));

/* people */
const group = async (name, people, extra = {}) => {
	const g = (await m('POST', '/groups', { name })).body;
	await m('POST', '/contacts/import', { rows: people, agreed: true, groups: [g._id], file: 'x.csv', ...extra });
	return g._id;
};
const at = (name, n = '') => `${name}${n}@${name.replace(/\W/g, '')}.example`;
const main = await group('Main', [
	{ name: 'Md. Rahim Uddin', email: at('rahim'), phone: '01711000111' }, { name: '', email: at('karim') }, { name: 'Nobody', email: at('nobody') }, { name: 'Full', email: at('full') },
	{ name: 'Later', email: at('later') }, { name: 'Never', email: at('never') }, { name: 'Drop', email: at('drop') }, { name: 'Spam', email: at('spam') }, { name: 'Phone only', phone: '01811000222' },
]);
await group('Not agreed', [{ name: 'Nina', email: at('nina') }], { agreed: false });
r = await m('GET', '/groups');
ok('a group says how many can get email', r.body.doc.find(g => g._id === main)?.mail === 8 && r.body.doc.find(g => g._id === main)?.sms === 2, JSON.stringify(r.body.doc));

/* the draft */
const links = Array.from({ length: 11 }, (_, i) => `https://teaco.example/p/${i + 1}`);
const design = { version: 1, settings: {}, rows: [{ id: 'r1', layout: '1', columns: [{ blocks: [{ id: 't', type: 'text', html: `<p>Hi {{firstName|there}}, our new teas are here and they smell of the hills. Come and try them with us this week.</p><p>${links.map((l, i) => `<a href="${l}">Tea ${i + 1}</a>`).join(' ')}</p>` }, { id: 'b', type: 'button', label: 'Shop now', href: 'https://teaco.example/shop?a=1&b=2' }] }] }, { id: 'r2', layout: '1', columns: [{ blocks: [{ id: 'f', type: 'footer' }] }] }] };
ok('SMS isn’t this project’s', (await m('POST', '/campaigns', { channel: 'sms' })).body.code === 'channel_off');
r = await m('POST', '/campaigns', { channel: 'email' });
const one = r.body;
ok('a new email draft', r.status === 200 && one.channel === 'email' && one.design === null && one.rev === 1, JSON.stringify(r.body));
r = await c('GET', one._id, '/check');
ok('what’s missing, said in words', ['who', 'message'].every(step => r.body.problems.some(p => p.step === step)) && !r.body.problems.some(p => p.step === 'setup'), JSON.stringify(r.body.problems));
ok('nothing to send yet', (await c('POST', one._id, '/send', { at: null })).status === 409);
r = await c('PUT', one._id, '', { rev: 1, subject: 'New teas {{firstName|for you}}', preview: 'Come and see', design });
ok('subject, preview and design', r.body.rev === 2 && r.body.design.rows.length === 2, JSON.stringify(r.body).slice(0, 300));
r = await c('PUT', one._id, '', { rev: 1, subject: 'From an old tab' });
ok('an old tab can’t undo it', r.status === 409 && r.body.code === 'changed' && (await status(one._id)).subject.startsWith('New teas'), JSON.stringify(r.body));
r = await c('PUT', one._id, '', { groups: [main] });
ok('who it goes to needs no rev', r.status === 200 && r.body.rev === 2);
ok('a design that can’t be is refused', (await c('PUT', one._id, '', { rev: 2, design: { rows: [{ id: 'x', layout: '9' }] } })).status === 400);
r = await c('GET', one._id, '/check');
ok('checked: who, from, no problems', r.body.who.reach === 8 && r.body.who.noemail === 1 && r.body.mail.from.address === 'hello@teaco.example' && r.body.mail.links === 12 && !r.body.problems.length, JSON.stringify(r.body));
ok('the domain’s missing records are advice', r.body.notes.some(n => /spam/.test(n)), JSON.stringify(r.body.notes));
r = await m('GET', '/campaigns');
ok('lists don’t carry the design', !('design' in r.body.doc[0]) && !JSON.stringify(r.body).includes('Shop now'));
r = await c('GET', one._id, '/email');
ok('seen as its first person gets it', /Hi (Rahim|there)/.test(r.body.html) && r.body.subject.startsWith('New teas') && !r.body.html.includes('{{'), JSON.stringify(r.body).slice(0, 200));
ok('other organizations can’t see it', (await m('GET', `/campaigns/${one._id}`, null, other)).status >= 400);

/* a test */
r = await c('POST', one._id, '/test', { to: 'boss@teaco.example' });
const test = got('boss@teaco.example')[0]?.raw || '';
ok('a test arrives, marked as one', r.body.ok && /Subject: Test: New teas/.test(test) && /List-Unsubscribe-Post: List-Unsubscribe=One-Click/.test(test), JSON.stringify(r.body));
const testCode = plain(test).match(/\/l\/([a-z0-9]{8})(?![a-z0-9])/)?.[1];
const link = (code, end = '') => `${ROOT}/public/l/${code}${end}`;
const hit = (url, o = {}) => fetch(url, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1', ...o.headers }, ...o });
const oneClick = code => hit(link(code), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
ok('unsubscribing from a test changes nothing', (await oneClick(testCode)).status === 200 && (await db.collection('marketingcontacts').countDocuments({ project: oid(project._id), 'mail.can': 'off' })) === 0);
ok('its links go straight there', plain(test).includes('https://teaco.example/shop?a=1'));

/* sent off, and back */
const later = new Date(Date.now() + 3 * 86400_000).toISOString();
r = await c('POST', one._id, '/send', { at: later });
ok('scheduled at the time chosen, SMS hours or not', r.body.status === 'scheduled' && r.body.sendAt === later && r.body.from.address === 'hello@teaco.example', JSON.stringify(r.body).slice(0, 300));
r = await m('GET', `/calendar?from=${new Date().toISOString()}&to=${new Date(Date.now() + 9 * 86400_000).toISOString()}`);
ok('on the calendar, as an email', r.body.doc.length === 1 && r.body.doc[0].channel === 'email' && !r.body.doc[0].design);
ok('it doesn’t change while it waits', (await c('PUT', one._id, '', { rev: 2, subject: 'x' })).status === 409);
r = await c('POST', one._id, '/cancel');
ok('cancelled: a draft again', r.body.status === 'draft');
inbox.length = 0;
connections = 0;
r = await c('POST', one._id, '/send', { at: null });
ok('sent now', r.body.status === 'scheduled', JSON.stringify(r.body).slice(0, 200));
const sent = await until(async () => { const x = await status(one._id); return x.status === 'sent' && x; }, 25_000);
ok('it finishes by itself', !!sent, JSON.stringify(await status(one._id)));
ok('each outcome counted', sent && sent.counts.people === 8 && sent.counts.sent === 3 && sent.counts.failed === 4 && sent.counts.unsure === 1, JSON.stringify(sent?.counts));
ok('nobody gets it twice', [...new Set(inbox.map(x => x.to))].length === inbox.length && inbox.length === 4, inbox.map(x => x.to).join());
ok('one connection for many emails', connections <= 6, String(connections));
r = await c('GET', one._id, '/people?limit=50');
const by = Object.fromEntries(r.body.doc.map(p => [p.email.split('@')[0], p]));
ok('said in words: no such address, full, spam, try later, not sure', /no such address/.test(by.nobody.reason) && /full/.test(by.full.reason) && /said no/.test(by.spam.reason) && /later/.test(by.never.reason) && by.drop.state === 'unsure', JSON.stringify(r.body.doc.map(p => [p.email, p.state, p.reason])));
ok('no codes of theirs in the reason', !/8f3a9c/.test(by.spam.reason), by.spam.reason);
ok('“try later” is tried again', by.later.state === 'sent' && tried[at('later')] === 2 && tried[at('never')] === 3, JSON.stringify(tried));
const contact = async email => db.collection('marketingcontacts').findOne({ project: oid(project._id), email });
ok('an address that doesn’t exist isn’t emailed again', (await contact(at('nobody'))).mail.can === 'bounced' && (await contact(at('full'))).mail.can === 'yes' && (await contact(at('spam'))).mail.can === 'yes');

/* the email itself */
const raw = got(at('rahim'))[0].raw;
const body = plain(raw);
const code = body.match(/List-Unsubscribe: <https?:\/\/[^>]*\/([a-z0-9]{8})>/)?.[1];
ok('its links go to the address that answers without forwarding', process.env.SHORT_LINK_BASE || (/List-Unsubscribe: <https:\/\/www\.mintapp\.site\/l\/[a-z0-9]{8}>/.test(body) && !/\/\/mintapp\.site/.test(body)), body.match(/List-Unsubscribe: .*/)?.[0]);
ok('one-click headers, from the account', !!code && /List-Unsubscribe-Post: List-Unsubscribe=One-Click/.test(raw) && /From: "?Tea & Co"? <hello@teaco\.example>/.test(raw) && /Subject: New teas Rahim/.test(raw), raw.slice(0, 700));
ok('their name, their links, and the address', body.includes('Hi Rahim') && body.includes(`/${code}12`) && body.includes(`/${code}o`) && body.includes('1 Road, Dhaka') && !body.includes('teaco.example/p/11'), body.slice(0, 1500));
ok('a person without a name', plain(got(at('karim'))[0].raw).includes('Hi there'));

/* opens and clicks */
r = await hit(link(code, 'o'));
ok('the picture is a picture', r.status === 200 && r.headers.get('content-type') === 'image/gif' && /no-store/.test(r.headers.get('cache-control')));
await hit(link(code, 'o'));
const counts = async () => (await status(one._id)).counts;
ok('opened once, however often', await until(async () => (await counts()).opened === 1, 3000), JSON.stringify(await counts()));
r = await hit(link(code, 12));
ok('link 12 goes to its address', r.status === 302 && r.headers.get('location') === 'https://teaco.example/shop?a=1&b=2', r.headers.get('location'));
await hit(link(code, 3));
await hit(link(code, 3), { headers: { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' } });
ok('clicks counted, crawlers’ not', await until(async () => { const x = await counts(); return x.clicked === 1 && x.clicks === 2; }, 3000), JSON.stringify(await counts()));
const codeOf = async email => (await db.collection('campaignrecipients').findOne({ campaign: oid(one._id), to: email })).code;
const karim = await codeOf(at('karim'));
await hit(link(karim, 1));
ok('a click without the picture is an open too', await until(async () => (await counts()).opened === 2, 3000), JSON.stringify(await counts()));
ok('a link that isn’t there', (await hit(link(code, 13))).status === 404 && (await hit(link('abcdefgh', 'x'))).status === 404);
const many = await Promise.all(Array.from({ length: 150 }, () => hit(link(code, 'o'))));
ok('one inbox server loads pictures for many people', many.every(x => x.status === 200), String(many.filter(x => x.status !== 200).length));

/* unsubscribing */
r = await hit(link(code));
const pageText = await r.text();
ok('the page asks, about emails, with a masked address', r.status === 200 && /Unsubscribe from Tea &(#38;|amp;)? Co’s emails/.test(pageText) && pageText.includes('r•••@rahim.example') && !pageText.includes(at('rahim')), pageText.slice(-900));
ok('opening it changes nothing', (await contact(at('rahim'))).mail.can === 'yes');
r = await oneClick(code);
ok('the inbox’s own button unsubscribes at once', r.status === 200 && (await contact(at('rahim'))).mail.can === 'off' && (await contact(at('rahim'))).mail.how === 'inbox' && (await contact(at('rahim'))).sms.can === 'yes');
await oneClick(code);
const form = (x, act) => hit(link(x), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `do=${act}` });
await form(karim, 'stop');
ok('and so does the page', (await contact(at('karim'))).mail.can === 'off');
ok('each counted once', (await counts()).stopped === 2, JSON.stringify(await counts()));
await form(karim, 'back');
ok('changed their mind', (await contact(at('karim'))).mail.can === 'yes');
const rahim = String((await contact(at('rahim')))._id);
r = await m('PUT', `/contacts/${rahim}`, { mail: 'yes' });
ok('the team can’t quietly switch them back', r.status === 409 && r.body.code === 'was_off' && /unsubscribed/.test(r.body.message), JSON.stringify(r.body));
await m('POST', '/contacts/import', { rows: [{ name: 'Rahim', email: at('rahim') }], agreed: true, groups: [], file: 'again.csv' });
ok('nor can an import', (await contact(at('rahim'))).mail.can === 'off');
ok('their other details still save', (await m('PUT', `/contacts/${rahim}`, { name: 'Rahim U' })).status === 200 && (await contact(at('rahim'))).mail.can === 'off');
const nobody = String((await contact(at('nobody')))._id);
await m('PUT', `/contacts/${nobody}`, { name: 'Still nobody', mail: 'yes' });
ok('a bounced address stays so', (await contact(at('nobody'))).mail.can === 'bounced');
r = await m('PUT', `/contacts/${nobody}`, { email: 'somebody@fixed.example' });
ok('…until it’s changed', r.body.mail?.can === 'yes', JSON.stringify(r.body.mail));

/* report, contact, dashboard */
r = await c('GET', one._id, '/report');
ok('the report: links in order, reasons', r.body.links.length === 12 && r.body.links[11].people === 1 && r.body.links[2].clicks === 1 && r.body.reasons.length >= 4 && r.body.subject, JSON.stringify(r.body).slice(0, 400));
ok('who opened, clicked, unsubscribed', (await c('GET', one._id, '/people?state=opened')).body.total === 2 && (await c('GET', one._id, '/people?state=clicked')).body.total === 2 && (await c('GET', one._id, '/people?state=stopped')).body.total === 2);
r = await c('GET', one._id, '/email');
ok('the email as it went out', r.status === 200 && r.body.html.includes('Shop now'));
r = await m('GET', `/contacts/${rahim}`);
ok('their page shows it', r.body.sent[0].channel === 'email' && r.body.sent[0].opened && r.body.sent[0].clicked && r.body.sent[0].stopped && r.body.lastMailAt && r.body.lastOpenAt, JSON.stringify(r.body.sent));
r = await m('GET', '/dashboard?days=7');
ok('the dashboard counts emails apart from SMS', r.body.now.emails === 3 && r.body.now.opened === 2 && r.body.now.mailClicked === 2 && r.body.now.unsubscribed === 2 && r.body.now.messages === 0 && r.body.now.clicked === 0 && r.body.now.mailFailed === 4 && r.body.series.at(-1).emails === 3 && r.body.channels.email, JSON.stringify(r.body.now));
ok('who can be emailed now', r.body.mailReach === 7, String(r.body.mailReach));
r = await m('GET', '/contacts?mail=off');
ok('contacts by what they said', r.body.total === 1 && (await m('GET', '/contacts?mail=noemail')).body.total === 1);
r = await m('POST', '/groups/look', { match: 'all', rules: [{ field: 'opened', op: 'within', value: 7 }] });
ok('a group of who opened', r.body.people === 2, JSON.stringify(r.body).slice(0, 200));

/* again tomorrow: the 24 hours */
r = await m('POST', '/campaigns', { copyOf: one._id });
const two = r.body;
ok('a copy brings the email', two.design?.rows.length === 2 && two.subject === one.subject || two.subject.startsWith('New teas'), JSON.stringify(two).slice(0, 200));
r = await c('GET', two._id, '/check');
ok('who just got one waits a day', r.body.who.recent === 2 && r.body.who.off === 1, JSON.stringify(r.body.who));

/* trouble with the account */
const crowd = await group('Crowd', Array.from({ length: 6 }, (_, i) => ({ name: `Person ${i}`, email: `p${i}@crowd.example` })));
const send = async (name, groups) => { const x = (await m('POST', '/campaigns', { channel: 'email', name, subject: name, preview: 'p', design, groups, skipRecent: false })).body; const y = await c('POST', x._id, '/send', { at: null }); if (y.status !== 200) console.log('     send:', JSON.stringify(y.body)); return x._id; };
const settled = (id, test, ms) => until(async () => { const x = await status(id); return test(x) && x; }, ms);
mood = 'auth';
let id = await send('Refused', [crowd]);
let x = await settled(id, v => v.status === 'paused');
ok('a refused sign-in pauses it, in words, nobody lost', x && /username or password/.test(x.reason) && x.counts.sent === 0 && x.counts.failed === 0, JSON.stringify(x));
mood = 'quota';
await c('POST', id, '/resume');
x = await settled(id, v => v.waiting);
ok('“you’ve sent enough” waits', x && x.status === 'sending' && /enough/.test(x.reason) && x.counts.failed === 0, JSON.stringify(x));
mood = '';
await db.collection('marketingcampaigns').updateOne({ _id: oid(id) }, { $set: { retryAt: null } });
x = await settled(id, v => v.status === 'sent');
ok('and then goes on to everyone', x?.counts.sent === 6, JSON.stringify(x?.counts));

mood = 'spam';
id = await send('Turned down', [crowd]);
x = await settled(id, v => v.status === 'paused');
ok('turned down five times running, it stops', x && /5 emails in a row/.test(x.reason) && x.counts.failed === 5, JSON.stringify(x));
mood = '';
r = await c('POST', id, '/cancel');
ok('stopped for good; the last one is left out', r.body.status === 'stopped' && r.body.counts.skipped === 1, JSON.stringify(r.body.counts));

/* pausing in the middle, and nobody twice */
slow = 400;
inbox.length = 0;
id = await send('Slow', [crowd]);
await until(() => inbox.length >= 2);
await c('POST', id, '/pause');
await sleep(1500);
const half = inbox.length;
x = await status(id);
ok('paused while it goes out: the rest wait', half < 6 && x.status === 'paused' && x.counts.sent === half, `${half} ${JSON.stringify(x.counts)}`);
slow = 0;
await c('POST', id, '/resume');
x = await settled(id, v => v.status === 'sent');
ok('carried on: everyone, once', x?.counts.sent === 6 && inbox.length === 6 && new Set(inbox.map(e => e.to)).size === 6, inbox.map(e => e.to).join());

/* the account's own limit, a tenth kept */
await m('PUT', '/mail', { account, perHour: 0, perDay: 24 });
id = await send('Limited', [crowd]);
x = await settled(id, v => v.waiting);
const used = await db.collection('campaignrecipients').countDocuments({ account: oid(account) }) + (await db.collection('mailmessages').countDocuments({ account: oid(account), status: 'sent' }));
ok('the last tenth of a day’s limit is kept', x && /24 a day/.test(x.reason) && used === 21, `${used} ${JSON.stringify(x)}`);
r = await c('GET', two._id, '/check');
ok('a full day shows in when it ends', new Date(r.body.when.endsAt).getTime() - Date.now() > 20 * 3600_000, r.body.when.endsAt);
await c('POST', id, '/cancel');
await m('PUT', '/mail', { account, perHour: 0, perDay: 0 });

/* a server that stopped in the middle of a batch */
id = await send('Lost', [crowd]);
await settled(id, v => v.status === 'sent');
const rows = await db.collection('campaignrecipients').find({ campaign: oid(id) }).toArray();
await db.collection('campaignrecipients').updateMany({ _id: { $in: rows.slice(0, 2).map(q => q._id) } }, { $set: { state: 'sending', claim: 'dead', claimedAt: new Date(Date.now() - 60_000) }, $unset: { leftAt: 1 } });
await db.collection('campaignrecipients').updateOne({ _id: rows[2]._id }, { $set: { state: 'sending', claim: 'dead', claimedAt: new Date(Date.now() - 60_000), leftAt: new Date(Date.now() - 60_000) } });
await db.collection('marketingcampaigns').updateOne({ _id: oid(id) }, { $set: { status: 'sending' }, $inc: { 'counts.sent': -3 } });
inbox.length = 0;
x = await settled(id, v => v.status === 'sent' && v.counts.unsure === 1);
ok('those that never left go out; the one that may have doesn’t', x?.counts.sent === 5 && inbox.length === 2 && !inbox.some(e => e.to === rows[2].to), `${inbox.map(e => e.to)} ${JSON.stringify(x?.counts)}`);

/* links outlive the widget */
await m('POST', '/off');
r = await m('GET', '/campaigns');
await m('POST', '/remove');
ok('unsubscribing works after it’s removed', (await oneClick(await codeOf(at('later')))).status === 200 && (await contact(at('later'))).mail.can === 'off' && (await hit(link(code, 12))).status === 302);

smtp.close();
await mongoose.disconnect();
done();
process.exit(0);
