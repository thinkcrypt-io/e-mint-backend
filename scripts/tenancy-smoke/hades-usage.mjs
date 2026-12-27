// The Usage page's numbers (docs/hades-panel HD-36): credits left, what took them by day, kind and Hades, today's
// limits, and who may see it. No AI is called: the ledger's lines are written here.
// Start the server on a local scratch database, then:
//   SMOKE_ROOT=http://localhost:5093 SMOKE_MONGO=mongodb://127.0.0.1:27017/<scratch db> node scripts/tenancy-smoke/hades-usage.mjs
import mongoose from 'mongoose';
import { call, ok as check, done } from './lib.mjs';

const ok = (passed, label) => check(label, !!passed);

const MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
await mongoose.connect(MONGO);
const col = n => mongoose.connection.collection(n);
const stamp = Date.now();
const DAY = 24 * 3600 * 1000;

const register = async (n, product) => {
	const r = await call('POST', '/tenant/api/auth/register', { name: `Owner ${n}`, email: `usage${n}-${stamp}@example.com`, password: 'tenant-pass-123', organization: `Usage ${n} ${stamp}`, country: 'BD', ...(product && { product }) });
	return r.body.token;
};
const token = await register(1, 'hades');
const project = await col('tenantprojects').findOne({ edition: 'hades' }, { sort: { _id: -1 } });
const at = p => `/tenant/api/p/${p._id}/hades/usage?tz=Asia/Dhaka`;

let r = await call('GET', at(project), undefined, token);
const trial = r.body.credits;
ok(r.status === 200 && trial > 0, `a new Hades has its trial credits (${trial})`);
ok(r.body.by.length === 0 && r.body.series.length === 30 && r.body.series.every(d => !d.reply && !d.analysis && !d.knowledge), 'nothing used yet: 30 empty days');
ok(r.body.limits.answers.used === 0 && r.body.limits.answers.limit === 500 && r.body.limits.voice === null, 'no answers today of 500, and no voice limit while voice is off');
ok(new Date(r.body.limits.resetsAt) > new Date() && new Date(r.body.limits.resetsAt) - Date.now() <= DAY, 'the daily limits start again within a day');

const other = new mongoose.Types.ObjectId();
await col('tenantprojects').insertOne({ ...project, _id: other, name: 'Second Hades', slug: `second-${stamp}`, publicSlug: `second-${stamp}`, apiKey: `mint_pk_second${stamp}` });
const line = (kind, credits, note, ago, p = project._id, mode = 'live') => ({ key: `t:${new mongoose.Types.ObjectId()}`, organization: project.organization, mode, kind, amount: -credits * 1000, price: credits * 1000, note, project: p, createdAt: new Date(Date.now() - ago * DAY) });
await col('hades-ledger').insertMany([
	line('reply', 1.5, 'website', 0), line('reply', 2.5, 'messenger', 0), line('reply', 2, 'website', 2), line('reply', 1, 'demo chat', 2),
	line('analysis', 5, 'https://example.com', 3), line('knowledge', 8, 'menu.pdf', 3), line('knowledge', 4, 'prices.pdf', 4, other),
	line('reply', 50, 'website', 40), line('reply', 70, 'website', 0, project._id, 'sandbox'),
]);
r = await call('GET', at(project), undefined, token);
const b = r.body;
const row = l => b.by.find(x => x.label === l);
const sum = (rows, k) => rows.reduce((n, x) => n + x[k], 0);
ok(row('Website')?.times === 2 && row('Website').credits === 3.5 && row('Messenger')?.credits === 2.5 && row('Test chat')?.credits === 1, 'replies are counted by channel');
ok(row('Website analysis')?.credits === 5 && row('Generated knowledge')?.times === 2 && row('Generated knowledge').credits === 12, 'analyses and knowledge are one row each');
ok(sum(b.by, 'credits') === 24, 'older than 30 days and test credits aren’t counted');
ok(sum(b.series, 'reply') === 7 && sum(b.series, 'analysis') === 5 && sum(b.series, 'knowledge') === 12, 'the days add up to the same');
ok(b.projects.length === 2 && b.projects.find(p => p.name === 'Second Hades')?.credits === 4 && b.projects.find(p => p.here)?.credits === 20, 'the owner sees which Hades used them');

await col('chatbotsettings').updateOne({ project: project._id }, { $set: { organization: project.organization, project: project._id, provider: 'hades', dailyLimit: 40, voice: { on: true, dailyMinutes: 30 } } }, { upsert: true });
r = await call('GET', at(project), undefined, token);
ok(r.body.limits.answers.limit === 40 && r.body.limits.answers.by === 'owner' && r.body.limits.voice?.minutes === 30, 'the owner’s own limits show');
await col('chatbotsettings').updateOne({ project: project._id }, { $set: { dailyLimit: 9000 } });
r = await call('GET', at(project), undefined, token);
ok(r.body.limits.answers.limit === 500 && r.body.limits.answers.by === 'hades' && r.body.ownKey === false, 'Hades AI’s cap wins over a higher one');
await col('chatbotsettings').updateOne({ project: project._id }, { $set: { provider: 'openai' } });
r = await call('GET', at(project), undefined, token);
ok(r.body.limits.answers.limit === 9000 && r.body.ownKey === true, 'on the owner’s key only their own limit counts');

const stranger = await register(2, 'hades');
r = await call('GET', at(project), undefined, stranger);
ok(r.status >= 400 && !r.body.credits, `another organization can’t see it (${r.status})`);
r = await call('GET', at(project));
ok(r.status === 401, 'nor can someone signed out');
const users = col('tenantusers');
const me = await users.findOne({ email: `usage1-${stamp}@example.com` });
const role = (await col('organizationroles').insertOne({ organization: project.organization, name: `Viewer ${stamp}`, slug: `viewer-${stamp}`, permissions: ['records:view'], isSystem: false })).insertedId;
const moved = await col('organizationmembers').updateOne({ user: me._id, organization: project.organization }, { $set: { role } });
r = await call('GET', at(project), undefined, token);
ok(moved.modifiedCount === 1 && r.status === 403, `a role that can’t set Hades up is refused (${r.status})`);
await mongoose.disconnect();
done();
