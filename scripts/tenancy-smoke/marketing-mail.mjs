// The email step of the Marketing widget (docs/marketing/EMAIL_SMS.md ES-10): choosing one of the project's email
// accounts, a login that isn't the address, limits, the test email, the domain check, email joining and leaving a widget
// that's on. A tiny SMTP server on 127.0.0.1:2525 stands in for the real one; the domain's records come from a file.
// The backend needs MARKETING_EMAIL=on, MAIL_DNS_STUB=<file> (the same one here), SMS_STUB_URL.
import fs from 'fs';
import net from 'net';
import mongoose from 'mongoose';
import { call, ok, done, rawFetch } from './lib.mjs';
const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('local scratch database only');
const DNS = process.env.MAIL_DNS_STUB;
if (!DNS) throw new Error('MAIL_DNS_STUB: the file the backend reads the records from');
const zone = o => fs.writeFileSync(DNS, JSON.stringify(o));
zone({});
await mongoose.connect(MONGO);
const db = mongoose.connection.db;
const oid = v => new mongoose.Types.ObjectId(String(v));

/* a mail server that keeps mail and says who signed in */
const USERS = { apikey: 'service-key', 'hello@teaco.example': 'hello-pass' };
const inbox = [];
let login = '';
const smtp = net.createServer(sock => {
	sock.write('220 sink ESMTP\r\n');
	let buf = '', inData = false, msg = '';
	sock.on('error', () => undefined);
	sock.on('data', chunk => {
		buf += chunk.toString('utf8');
		let i;
		while ((i = buf.indexOf('\r\n')) >= 0) {
			const line = buf.slice(0, i);
			buf = buf.slice(i + 2);
			if (inData) {
				if (line === '.') { inData = false; inbox.push(msg); msg = ''; sock.write('250 OK\r\n'); } else msg += line + '\n';
				continue;
			}
			const up = line.toUpperCase();
			if (up.startsWith('EHLO')) sock.write('250-sink\r\n250-AUTH PLAIN\r\n250 OK\r\n');
			else if (up.startsWith('AUTH PLAIN')) {
				const [, user, pass] = Buffer.from(line.split(' ')[2] || '', 'base64').toString().split('\0');
				login = user;
				sock.write(USERS[user] && USERS[user] === pass ? '235 OK\r\n' : '535 5.7.8 Authentication failed\r\n');
			} else if (up === 'DATA') { inData = true; sock.write('354 go\r\n'); }
			else if (up === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
			else sock.write('250 OK\r\n');
		}
	});
});
await new Promise(r => smtp.listen(2525, '127.0.0.1', r));

const stamp = Date.now();
const reg = async (name, org) => (await call('POST', '/tenant/api/auth/register', { name, email: `${name.split(' ')[0].toLowerCase()}${stamp}@example.com`, password: 'market-pass-123', organization: org, country: 'BD' })).body;
const t = (await reg('Emma Email', `Emails ${stamp}`)).token;
const project = (await call('POST', '/tenant/api/projects', { name: 'Tea shop', type: 'app' }, t)).body;
const m = (method, path, body, token = t) => call(method, `/tenant/api/p/${project._id}/marketing${path}`, body, token);
const a = (method, path, body, token = t) => call(method, `/tenant/api/p/${project._id}/mail-accounts${path}`, body, token);
let r;

/* a login that isn't the address */
const base = { name: 'Offers', fromName: 'Tea & Co', host: '127.0.0.1', port: 2525, email: 'hello@teaco.example' };
r = await a('POST', '/test', { ...base, username: 'apikey', password: 'service-key' });
ok('signs in with its own username', r.body.ok === true && login === 'apikey', r.body?.message);
r = await a('POST', '/test', { ...base, password: 'service-key' });
ok('without one, the address signs in', r.body.ok === false && login === 'hello@teaco.example', r.body?.message);
r = await a('POST', '/', { ...base, username: 'apikey', password: 'service-key' });
const acc = r.body.doc[0];
ok('connected and working', r.status === 201 && acc.username === 'apikey' && !!acc.verifiedAt && !JSON.stringify(r.body).includes('service-key'), acc?.lastError);
ok('an unknown server starts carefully', acc.limits.perHour === 100 && acc.limits.own === false);
r = await a('PUT', `/${acc._id}`, { ...base, name: 'Offers 2' });
ok('an older panel that knows no username keeps it', r.body.doc[0].username === 'apikey' && !r.body.doc[0].lastError);
r = await a('POST', '/test', { ...base, id: acc._id });
ok('testing a saved one uses its username and password', r.body.ok === true && login === 'apikey', r.body?.message);

/* set-up */
r = await m('PUT', '/', { channels: { sms: false, email: false } });
ok('nothing chosen is refused', r.status === 400);
r = await m('PUT', '/', { channels: { sms: false, email: true } });
ok('email only', r.status === 200 && r.body.channels.email && !r.body.channels.sms && r.body.problems.length === 1 && r.body.problems[0].step === 'email', JSON.stringify(r.body.problems || r.body));
ok('the project’s accounts are offered', r.body.mailAccounts.length === 1 && r.body.mailAccounts[0].email === 'hello@teaco.example' && r.body.mayConnect === true && r.body.mail === null);
ok('can’t turn on yet', (await m('POST', '/on')).status === 409);
r = await m('POST', '/mail/test', { to: 'me@example.com' });
ok('a test needs an account', r.status === 409);
ok('someone else’s account is refused', (await m('PUT', '/mail', { account: String(oid('a'.repeat(24))) })).status === 400);
r = await m('PUT', '/mail', { account: acc._id });
ok('chosen, not tested', r.body.mail.email === 'hello@teaco.example' && r.body.mail.tested === false, r.body?.message);
ok('a bad address is refused', (await m('POST', '/mail/test', { to: 'me@' })).status === 400);
r = await m('POST', '/mail/test', { to: 'me@example.com' });
await new Promise(x => setTimeout(x, 200));
ok('the test arrives', r.body.ok === true && r.body.view.mail.tested === true && inbox.length === 1 && /From: "?Tea & Co"? <hello@teaco\.example>/.test(inbox[0]) && /To: me@example.com/.test(inbox[0]), r.body?.message);
r = await m('POST', '/on');
ok('turned on with email alone', r.body.status === 'on', r.body?.message);
r = await m('GET', '/dashboard');
ok('nothing about SMS needs attention', r.status === 200 && !r.body.attention.some(x => ['sms', 'balance'].includes(x.kind)), JSON.stringify(r.body?.attention));

/* limits */
r = await m('PUT', '/mail', { account: acc._id, perHour: 500, perDay: '' });
ok('own limits; the test still counts', r.body.mail.limits.perHour === 500 && r.body.mail.limits.perDay === 0 && r.body.mail.limits.own && r.body.mail.tested, JSON.stringify(r.body.mail?.limits));
ok('a silly limit is refused', (await m('PUT', '/mail', { account: acc._id, perHour: -5, perDay: 0 })).status === 400);
r = await m('PUT', '/mail', { account: acc._id, perHour: null, perDay: null });
ok('back to the usual', r.body.mail.limits.own === false && r.body.mail.limits.perHour === 100);

/* a change to the account asks for a new test; a refusal is said in words */
await a('PUT', `/${acc._id}`, { ...base, username: 'apikey', password: 'changed' });
r = await m('GET', '/');
ok('a new password asks for a new test', r.body.mail.tested === false && /changed/.test(r.body.problems[0].text), JSON.stringify(r.body.problems));
r = await m('POST', '/mail/test', { to: 'me@example.com' });
ok('a refused login says so', r.body.ok === false && /username or password/.test(r.body.message), r.body?.message);
await a('PUT', `/${acc._id}`, { ...base, username: 'apikey', password: 'service-key' });
await m('POST', '/mail/test', { to: 'me@example.com' });

/* channels while it's on */
r = await m('PUT', '/', { channels: { sms: true, email: true } });
ok('SMS can’t join before it can send', r.status === 409 && /gateway/i.test(r.body.message), r.body?.message);
await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { apiKey: 'good-key', senderId: '8809617000001' }, price: 0.35 });
await m('POST', '/sms/test', { to: '01712345678' });
r = await m('PUT', '/', { channels: { sms: true, email: true } });
ok('…and joins once tested', r.body.channels?.sms && r.body.channels?.email, r.body?.message);
const camp = await db.collection('marketingcampaigns').insertOne({ organization: oid((await db.collection('tenantprojects').findOne({ _id: oid(project._id) })).organization), project: oid(project._id), channel: 'sms', name: 'Friday', status: 'paused' });
r = await m('PUT', '/', { channels: { sms: false, email: true } });
ok('a channel with a campaign waiting stays', r.status === 409 && /Friday/.test(r.body.message), r.body?.message);
await db.collection('marketingcampaigns').deleteOne({ _id: camp.insertedId });
r = await m('PUT', '/', { channels: { sms: false, email: true } });
ok('…and leaves after it', r.status === 200 && r.body.channels.sms === false);

/* the domain's records */
const domain = async (host, email = 'hello@teaco.example') => {
	await db.collection('mailaccounts').updateOne({ _id: oid(acc._id) }, { $set: { host, email } });
	const { body } = await m('GET', '/mail/domain');
	return { ...body, by: Object.fromEntries((body.items || []).map(i => [i.key, i])) };
};
let d = await domain('mail.privateemail.com');
ok('nothing set: SPF and DMARC to add', !d.ready && d.by.spf.record.value === 'v=spf1 include:spf.privateemail.com ~all' && d.by.dmarc.record.name === '_dmarc' && d.by.dkim.state === 'look' && d.by.mx, d.summary);
zone({ 'TXT teaco.example': ['google-site-verification=x', 'v=spf1 include:_spf.google.com -all'], 'TXT _dmarc.teaco.example': ['v=DMARC1; p=none'], 'TXT default._domainkey.teaco.example': ['v=DKIM1; k=rsa; p=MIIB'], 'MX teaco.example': ['mx1.privateemail.com'] });
d = await domain('mail.privateemail.com');
ok('SPF without this provider: added to the one there', d.by.spf.record?.value === 'v=spf1 include:_spf.google.com include:spf.privateemail.com -all' && d.by.dkim.state === 'good' && d.by.dmarc.state === 'good' && !d.by.mx, JSON.stringify(d.by.spf));
zone({ 'TXT shop.teaco.example': ['v=spf1 include:mail.teaco.example ~all'], 'TXT mail.teaco.example': ['v=spf1 include:spf.privateemail.com ~all'], 'TXT _dmarc.teaco.example': ['v=DMARC1; p=reject'], 'TXT default._domainkey.shop.teaco.example': ['p=MIIB'], 'MX shop.teaco.example': ['mx'] });
d = await domain('mail.privateemail.com', 'hello@shop.teaco.example');
ok('an include inside an include, and the parent’s DMARC', d.ready && d.summary === 'shop.teaco.example is ready', JSON.stringify(d));
zone({ 'TXT teaco.example': ['v=spf1 a ~all', 'v=spf1 mx ~all'], 'TXT selector1._domainkey.teaco.example': ['v=DKIM1; p='] });
d = await domain('smtp.office365.com');
ok('two SPF records, and a DKIM key that was switched off', /2 SPF records/.test(d.by.spf.text) && d.by.dkim.state === 'fix', d.by.dkim.text);
d = await domain('smtp.sendgrid.net');
ok('a bulk service needs no SPF', d.by.spf.state === 'good' && /SendGrid/.test(d.by.spf.text));
zone({ 'TXT teaco.example': 'FAIL', 'TXT _dmarc.teaco.example': 'FAIL' });
d = await domain('smtp.gmail.com');
ok('a lookup that fails isn’t called missing', d.by.spf.state === 'look' && d.by.dmarc.state === 'look' && d.ready, d.summary);
d = await domain('smtp-relay.brevo.com', 'teashop@gmail.com');
ok('a personal address is told to change', !d.ready && d.items.length === 1 && /Brevo/.test(d.items[0].text), d.items[0]?.text);
r = await a('GET', '/');
ok('…and sends a few hundred a day', r.body.doc[0].limits.perDay === 400);
ok('the same check from Project → Email', (await a('GET', `/${acc._id}/domain`)).body.items.length === 1);

/* who, and an account that's gone */
const other = (await reg('Otto Other', `Other ${stamp}`)).token;
ok('another business sees none of it', (await m('GET', '/', null, other)).status >= 400 && (await m('GET', '/mail/domain', null, other)).status >= 400);
await a('DELETE', `/${acc._id}`);
r = await m('GET', '/');
ok('the account removed: it says so', r.body.mail === null && r.body.problems[0].step === 'email' && r.body.status === 'on', JSON.stringify(r.body.problems));

smtp.close();
await mongoose.disconnect();
done();
process.exit(0);
