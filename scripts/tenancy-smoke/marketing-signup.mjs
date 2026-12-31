// The Sign-up form and contacts over the public API (docs/marketing/EMAIL_SMS.md ES-14): what's told to the website, who it
// adds, what a stranger can't change, confirming by email, limits, and the server-key endpoints. A tiny SMTP server on
// 127.0.0.1:2525 stands in for the real one: don't run it beside marketing-mail.mjs or marketing-email-campaign.mjs.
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
const until = async (fn, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; } return null; };

const inbox = [];
const smtp = net.createServer(sock => {
	sock.write('220 sink ESMTP\r\n');
	let buf = '', inData = false, msg = '', to = '';
	sock.on('error', () => undefined);
	sock.on('data', chunk => {
		buf += chunk.toString('utf8');
		for (let i; (i = buf.indexOf('\r\n')) >= 0; ) {
			const line = buf.slice(0, i), up = line.toUpperCase();
			buf = buf.slice(i + 2);
			if (inData) { if (line === '.') { inData = false; inbox.push({ to, raw: msg }); msg = ''; sock.write('250 OK queued\r\n'); } else msg += line + '\n'; continue; }
			if (up.startsWith('EHLO')) sock.write('250-sink\r\n250-AUTH PLAIN\r\n250 OK\r\n');
			else if (up.startsWith('AUTH')) sock.write('235 OK\r\n');
			else if (up.startsWith('RCPT')) { to = line.match(/<([^>]*)>/)[1]; sock.write('250 OK\r\n'); }
			else if (up === 'DATA') { inData = true; sock.write('354 go\r\n'); }
			else if (up === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
			else sock.write('250 OK\r\n');
		}
	});
});
await new Promise(r => smtp.listen(2525, '127.0.0.1', r));
const plain = raw => Buffer.from(raw.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
const got = to => inbox.filter(m => m.to === to);
const codeIn = m => (plain(m.raw).match(/\/l\/([a-z0-9]{24})/) || [])[1];

const s = Date.now();
const reg = await call('POST', '/tenant/api/auth/register', { name: 'Sara Signup', email: `sara${s}@example.com`, password: 'market-pass-123', organization: `Signups ${s}`, country: 'BD' });
const t = reg.body.token;
const [project, bare] = await Promise.all(['Tea shop', 'No marketing'].map(name => call('POST', '/tenant/api/projects', { name, type: 'website' }, t).then(r => r.body)));
const P = `/tenant/api/p/${project._id}`;
const m = (method, path, body) => call(method, `${P}/marketing${path}`, body, t);
const W = (body, p = project) => call('PUT', `/tenant/api/p/${p._id}/widgets?with=marketing`, { widgets: { signup: body } }, t);
const keyOf = async p => (await db.collection('tenantprojects').findOne({ _id: oid(p._id) })).apiKey;
const contact = q => db.collection('marketingcontacts').findOne({ project: oid(project._id), ...q });
// Every test visitor has an address of its own: the limit is by address.
let who = 0;
const post = async (path, body, { key, ip = `10.1.${++who >> 8}.${who & 255}`, server, ua = 'Mozilla/5.0 (Macintosh) Chrome/140', origin } = {}, method = 'POST') => {
	const r = await fetch(`${ROOT}/public/api${path}${path.includes('?') ? '&' : '?'}apiKey=${key || PK}`, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': ua, ...(server && { authorization: `Bearer ${server}` }), ...(origin && { origin }) }, ...(method !== 'GET' && { body: JSON.stringify(body) }) });
	return { status: r.status, body: await r.json().catch(() => null) };
};
const sign = (body, o) => post('/marketing/signup', body, o);

/* -------------------------------------------------- switching it on */
let r = await call('GET', `${P}/widgets`, null, t);
ok('a panel without Marketing isn’t offered the form', r.status === 200 && !r.body.catalog.some(w => w.name === 'signup'));
const script = r.body.script;
const PK = (script.match(/mint_pk_[0-9a-f]+/) || [])[0];
r = await call('GET', `${P}/widgets?with=marketing`, null, t);
const type = r.body.catalog.find(w => w.name === 'signup');
ok('one with it is', type && type.options.some(o => o.kind === 'group') && type.snippet.includes('data-mint="signup"'));
r = await W({ added: true, enabled: true });
ok('it can’t be on before Marketing is', r.status === 400 && r.body.code === 'marketing_not_on', JSON.stringify(r.body));
r = await W({ added: true, enabled: false });
ok('but it can be added, off', r.status === 200 && r.body.widgets.signup.added && !r.body.widgets.signup.enabled);
ok('and then nobody can sign up', (await sign({ email: 'early@tea.example' })).body?.code === 'signup_off');

const account = (await call('POST', `${P}/mail-accounts/`, { name: 'Offers', fromName: 'Tea & Co', host: '127.0.0.1', port: 2525, email: 'hello@teaco.example', password: 'x' }, t)).body.doc[0]._id;
await m('PUT', '/', { channels: { sms: false, email: true }, business: { name: 'Tea & Co', address: '1 Road, Dhaka', timeZone: 'Asia/Dhaka' } });
await m('PUT', '/mail', { account, perHour: 0, perDay: 0 });
await m('POST', '/mail/test', { to: 'me@teaco.example' });
r = await m('POST', '/on');
ok('Marketing on', r.body?.status === 'on', r.body?.message);
const web = (await m('POST', '/groups', { name: 'From the website' })).body._id;
const auto = (await m('POST', '/groups', { name: 'New ones', kind: 'auto', rules: [{ field: 'added', op: 'within', value: 30 }] })).body._id;
ok('a group that fills itself is refused', (await W({ options: { group: auto } })).body?.code === 'group');
r = await W({ enabled: true, options: { ask: 'both', group: web }, texts: { confirmText: 'Press it for {business} <b>news</b>', thanks: 'Dhonnobad!' } });
ok('on, asking for both, into a group', r.status === 200 && r.body.widgets.signup.enabled && r.body.widgets.signup.options.group === web, JSON.stringify(r.body).slice(0, 200));
r = await call('GET', `/public/api/widgets?apiKey=${PK}`);
const pub = r.body.widgets.signup;
ok('the website is told what to draw', pub?.options.ask === 'both' && pub.texts.thanks === 'Dhonnobad!', JSON.stringify(pub));
ok('but not the group, the confirming or the email’s words', pub && !('group' in pub.options) && !('confirm' in pub.options) && !Object.keys(pub.texts).some(k => k.startsWith('confirm')));

/* ------------------------------------------------------ the scripts */
const parses = code => { try { new Function(code); return true; } catch (e) { return e.message; } };
const [mintJs, formJs] = await Promise.all(['mint.js', 'widgets/signup.js'].map(p => fetch(`${ROOT}/public/${p}`).then(x => x.text())));
ok('mint.js and the form’s script parse', parses(mintJs) === true && parses(formJs) === true && formJs.includes("define('signup'") && mintJs.includes('signUp:'), `${parses(mintJs)} ${parses(formJs)}`);

/* -------------------------------------------- what's typed is checked */
for (const [what, body, code] of [['nothing', {}, 'email'], ['a bad email', { email: 'nope' }, 'email'], ['a bad number', { phone: '123' }, 'phone']]) {
	r = await sign(body);
	ok(`${what}: said in words, on the right field`, r.status === 400 && r.body.code === code && r.body.message.length > 10, JSON.stringify(r.body));
}

/* ------------------------------------------------ someone new, by email */
r = await sign({ email: ' Rahim@Tea.Example ', name: 'Rahim Uddin' });
ok('signed up, and told to look in their inbox', r.status === 200 && r.body.ok && r.body.confirm === true && Object.keys(r.body).length === 2, JSON.stringify(r.body));
let c = await contact({ email: 'rahim@tea.example' });
ok('a contact in the group, not to be emailed yet', c && c.name === 'Rahim Uddin' && c.source.how === 'form' && c.mail.can === 'none' && c.sms.can === 'none' && c.groups.map(String).includes(web), JSON.stringify(c));
let mail = await until(() => got('rahim@tea.example')[0]);
ok('the email with the button came', mail && codeIn(mail), 'no email');
ok('in the owner’s words, their HTML as text, and nothing the visitor typed', mail && plain(mail.raw).includes('Press it for Tea & Co <b>news</b>') && plain(mail.raw).includes('Press it for Tea &amp; Co &lt;b&gt;news&lt;/b&gt;') && !/Rahim Uddin/.test(plain(mail.raw)), mail && plain(mail.raw).slice(0, 1500));
r = await m('GET', `/contacts/${c._id}`);
ok('the panel says they haven’t confirmed', r.body.waiting === true);
ok('a campaign leaves them out', (await m('GET', '/groups')).body.doc.find(g => g._id === web)?.mail === 0);
await sign({ email: 'rahim@tea.example' });
await sleep(500);
ok('typed again at once: no second email', got('rahim@tea.example').length === 1);

const code = codeIn(mail);
const page = (method, body) => fetch(`${ROOT}/public/l/${code}`, { method, ...(body && { body }) }).then(async x => ({ status: x.status, html: await x.text() }));
r = await page('GET');
ok('the link opens a page that asks', r.status === 200 && r.html.includes('Get emails from Tea') && r.html.includes('r•••@tea.example') && r.html.includes('<button>'));
ok('and opening it changes nothing', (await contact({ email: 'rahim@tea.example' })).mail.can === 'none');
r = await page('POST');
c = await contact({ email: 'rahim@tea.example' });
ok('pressing it does', r.status === 200 && r.html.includes('You’re on the list') && c.mail.can === 'yes' && c.mail.how === 'confirm', JSON.stringify(c.mail));
ok('no longer waiting', (await m('GET', `/contacts/${c._id}`)).body.waiting === false);
ok('pressed again, or opened: still on the list', (await page('GET')).html.includes('You’re on the list') && (await page('POST')).status === 200);

/* ------------------------------------- what a stranger can't do to them */
await db.collection('marketingcontacts').updateOne({ _id: c._id }, { $set: { groups: [] } });
r = await sign({ email: 'rahim@tea.example', name: 'Somebody Else', phone: '01711000999' });
c = await contact({ email: 'rahim@tea.example' });
ok('the same answer for someone already on the list', r.status === 200 && r.body.confirm === true && Object.keys(r.body).length === 2);
ok('their name and number aren’t changed, only the group', c.name === 'Rahim Uddin' && !c.phone && c.groups.map(String).includes(web), JSON.stringify(c));
ok('the number is a contact of its own', (await contact({ phone: '+8801711000999' }))?.sms.can === 'yes');
await sleep(300);
ok('and no email goes to someone who already gets them', got('rahim@tea.example').length === 1);

await db.collection('marketingcontacts').updateOne({ _id: c._id }, { $set: { mail: { can: 'off', at: new Date(), how: 'link' }, 'asked.from': new Date(Date.now() - 2 * 864e5) } });
ok('the old link can’t bring back someone who unsubscribed', (await page('GET')).status === 404 && (await page('POST')).status === 404 && (await contact({ _id: c._id })).mail.can === 'off');
await m('POST', '/contacts/delete', { ids: [String(c._id)] });
r = await sign({ email: 'rahim@tea.example', name: 'Rahim' });
c = await contact({ email: 'rahim@tea.example' });
ok('unsubscribed and deleted, then typed again: still off and hidden', c.mail.can === 'off' && c.deleted === true && r.body.confirm === true, JSON.stringify(c));
mail = await until(() => got('rahim@tea.example')[1]);
const again = mail && codeIn(mail);
ok('they get a new button', again && again !== code);
await fetch(`${ROOT}/public/l/${again}`, { method: 'POST' });
c = await contact({ email: 'rahim@tea.example' });
ok('and pressing it brings them back, in the group', c.mail.can === 'yes' && !c.deleted && c.name === 'Rahim' && c.groups.map(String).includes(web), JSON.stringify(c));

/* ----------------------------------------------------------- by phone */
r = await sign({ phone: '01811-222 333', name: 'Karim' });
c = await contact({ phone: '+8801811222333' });
ok('a phone number: on the list at once', r.body.confirm === false && c?.sms.can === 'yes' && c.mail.can === 'none' && c.country === 'BD', JSON.stringify(c));
await db.collection('marketingcontacts').updateOne({ _id: c._id }, { $set: { sms: { can: 'off', at: new Date(), how: 'link' } } });
r = await sign({ phone: '+8801811222333' });
ok('a number that stopped SMS stays stopped, and nothing says so', r.status === 200 && r.body.ok && (await contact({ _id: c._id })).sms.can === 'off');
r = await sign({ email: 'both@tea.example', phone: '01911222333', name: 'Both' });
c = await contact({ email: 'both@tea.example' });
ok('both, and new: one person', c?.phone === '+8801911222333' && c.sms.can === 'yes' && c.mail.can === 'none');

/* --------------------------------------------------- scripts and rushes */
await sign({ email: 'bot1@tea.example', extra: 'http://spam.example' });
await sign({ email: 'bot2@tea.example', took: 40 });
r = await sign({ email: 'bot3@tea.example' }, { ua: 'python-requests/2.31' });
ok('a script is thanked and left out', r.status === 200 && !(await contact({ email: /^bot\d@/ })));
await sign({ phone: '01611000001', name: 'WIN www.spam.example' });
ok('a name with an address in it isn’t kept', (await contact({ phone: '+8801611000001' }))?.name === '');
const twice = await Promise.all([1, 2, 3].map(() => sign({ email: 'twice@tea.example', name: 'Twice' })));
await sleep(700);
ok('sent three times at once: one contact, one email', twice.every(x => x.status === 200) && (await db.collection('marketingcontacts').countDocuments({ project: oid(project._id), email: 'twice@tea.example' })) === 1 && got('twice@tea.example').length === 1, `${twice.map(x => x.status)} ${got('twice@tea.example').length}`);
let last;
for (let i = 0; i < 16; i++) last = await sign({ email: 'nope' }, { ip: '10.9.9.9' });
ok('one address can’t keep trying', last.status === 429);
await m('PUT', '/mail', { account, perHour: 4, perDay: 0 });
r = await sign({ email: 'rush@tea.example' });
ok('half the account’s hour is kept for other emails: nobody is half signed up', r.status === 429 && r.body.code === 'signup_busy' && !(await contact({ email: 'rush@tea.example' })), JSON.stringify(r.body));
await m('PUT', '/mail', { account, perHour: 0, perDay: 0 });

/* ------------------------------------------- other settings of the form */
await W({ options: { ask: 'email', confirm: false, tickBox: true } });
r = await sign({ email: 'tick@tea.example', phone: '01511222333' });
ok('the box has to be ticked', r.status === 400 && r.body.code === 'agreed');
r = await sign({ email: 'tick@tea.example', phone: '01511222333', agreed: true });
c = await contact({ email: 'tick@tea.example' });
ok('no confirming: on the list at once; what isn’t asked for isn’t kept', r.body.confirm === false && c.mail.can === 'yes' && !c.phone, JSON.stringify(c));
await db.collection('marketingcontacts').updateOne({ _id: c._id }, { $set: { mail: { can: 'off', at: new Date(), how: 'inbox' } } });
r = await sign({ email: 'tick@tea.example', agreed: true });
ok('even then, someone who unsubscribed has to press the button', r.body.confirm === false && (await contact({ _id: c._id })).mail.can === 'off' && (await until(() => got('tick@tea.example')[0])));
await db.collection('tenantprojects').updateOne({ _id: oid(project._id) }, { $set: { domains: ['teaco.example'] } });
const far = await until(async () => { const x = await sign({ email: 'far@tea.example', agreed: true }, { origin: 'https://other.example' }); return x.status === 403 && x; }, 35_000);
ok('with a domain set, other websites can’t use the form', far?.body.code === 'wrong_site', JSON.stringify(far));
ok('and its own still can', (await sign({ email: 'near@tea.example', agreed: true }, { origin: 'https://www.teaco.example' })).status === 200);
await db.collection('tenantprojects').updateOne({ _id: oid(project._id) }, { $set: { domains: [] } });

/* ------------------------------------------------ the server-key API */
const sk = (await call('POST', `${P}/api-builder/keys`, { name: 'Our server' }, t)).body.secret;
const api = (method, path, body) => post(path, body, { server: sk }, method);
r = await post('/marketing/contacts', { email: 'x@tea.example', agreed: true });
ok('contacts need a server key', r.status === 401 && r.body.code === 'key_required');
ok('and so does reading them', (await post('/marketing/contacts?email=rahim@tea.example', null, {}, 'GET')).status === 401 && (await post('/marketing/groups', null, {}, 'GET')).status === 401);
r = await api('GET', '/marketing/groups');
ok('the groups', r.status === 200 && r.body.doc.some(g => g.name === 'New ones' && g.fillsItself) && r.body.doc.some(g => g.name === 'From the website' && !g.fillsItself), JSON.stringify(r.body));
r = await api('POST', '/marketing/contacts', { email: 'x@tea.example' });
ok('it has to say whether they agreed', r.status === 400 && r.body.code === 'agreed');
await m('POST', '/details', { labels: ['City'] });
r = await api('POST', '/marketing/contacts', { email: 'Xena@Tea.example', phone: '01711555666', name: 'Xena', details: { city: 'Dhaka' }, groups: ['from the website'], agreed: true });
ok('added, with a detail and a group by name', r.status === 200 && r.body.added && r.body.contact.details.City === 'Dhaka' && r.body.contact.groups[0] === 'From the website' && r.body.contact.canGetEmail === 'yes' && r.body.contact.phone === '+8801711555666', JSON.stringify(r.body));
r = await api('POST', '/marketing/contacts', { email: 'xena@tea.example', name: 'Xena Khan', agreed: true });
ok('sent again: the same person, renamed', r.body.added === false && r.body.contact.name === 'Xena Khan' && r.body.contact.phone === '+8801711555666', JSON.stringify(r.body));
for (const [what, extra, on] of [['a detail nobody made', { details: { Shoe: 42 } }, 'details'], ['a group that isn’t there', { groups: ['Nope'] }, 'groups'], ['a group that fills itself', { groups: ['New ones'] }, 'groups']]) {
	r = await api('POST', '/marketing/contacts', { email: 'y@tea.example', agreed: true, ...extra });
	ok(`${what} is refused, and nobody is added`, r.status === 400 && r.body.code === on && !(await contact({ email: 'y@tea.example' })), JSON.stringify(r.body));
}
r = await api('POST', '/marketing/contacts/stop', { email: 'xena@tea.example', channels: ['email'] });
r = await api('GET', '/marketing/contacts?email=xena@tea.example');
ok('stopped for email only', r.status === 200 && r.body.canGetEmail === 'no' && r.body.canGetSms === 'yes', JSON.stringify(r.body));
r = await api('POST', '/marketing/contacts', { email: 'xena@tea.example', agreed: true });
ok('the API can’t undo a stop', r.body.contact.canGetEmail === 'no');
await api('POST', '/marketing/contacts/stop', { email: 'never@tea.example', phone: '01711777888' });
c = await contact({ email: 'never@tea.example' });
ok('stopping someone unknown keeps them off for good, out of sight', c.deleted && c.mail.can === 'off' && c.sms.can === 'off' && c.phone === '+8801711777888' && (await api('GET', '/marketing/contacts?email=never@tea.example')).status === 404);
const otherKey = (await call('GET', `/tenant/api/p/${bare._id}/widgets`, null, t)).body.script.match(/mint_pk_[0-9a-f]+/)[0];
ok('a server key works for its own project only', (await post('/marketing/groups', null, { key: otherKey, server: sk }, 'GET')).status === 401);

/* --------------------------------------------------- Marketing off */
await m('POST', '/off');
await sleep(100);
r = await sign({ email: 'late@tea.example', agreed: true });
ok('Marketing off: the form is closed', r.status === 404 && r.body.code === 'signup_off' && !(await contact({ email: 'late@tea.example' })));
ok('and so is the API', (await api('GET', '/marketing/groups')).status === 409);

done();
smtp.close();
await mongoose.disconnect();
process.exit(0);
