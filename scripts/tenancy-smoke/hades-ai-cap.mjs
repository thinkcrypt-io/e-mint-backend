// Hades AI's daily cap (docs/hades-panel HD-34): the super admin sets the most replies one agent gives a day on Hades
// AI; an owner's own "replies a day" can only go below it. Needs the server pointed at a stand-in Anthropic
// (ANTHROPIC_BASE_URL) that keeps a count at STUB/log — never run it against the real API, it saves a made-up key.
import { call, ok, done, ROOT, projectKey } from './lib.mjs';

const STUB = process.env.STUB || 'http://127.0.0.1:5099';
const calls = async () => (await (await fetch(`${STUB}/log`)).json()).length;
const stamp = Date.now();

const A = (await call('POST', '/admin/api/auth/login', { email: 'admin@example.com', password: 'tenancy-dev-pass-1' })).body?.token;
let r = await call('GET', '/admin/api/hades-ai', null, A);
ok('the super admin reads the cap: 500 a day until set', r.status === 200 && r.body.dailyCap === 500, `${r.status} ${r.body?.dailyCap}`);
r = await call('PUT', '/admin/api/hades-ai', { dailyCap: 0 }, A);
ok('0 a day is refused', r.status === 400, `${r.status}`);
r = await call('PUT', '/admin/api/hades-ai', { dailyCap: 2000000 }, A);
ok('…and so is more than a million', r.status === 400, `${r.status}`);
r = await call('PUT', '/admin/api/hades-ai', { provider: 'anthropic', ai: 'anthropic', apiKey: 'sk-ant-made-up-0001', model: 'claude-haiku-5-5', dailyCap: 2 }, A);
ok('the cap saves with the key', r.status === 200 && r.body.dailyCap === 2 && r.body.ais.anthropic.hasKey, `${r.status} ${r.body?.dailyCap}`);

r = await call('POST', '/tenant/api/auth/register', { name: 'Cap Tester', email: `cap${stamp}@example.com`, password: 'tenant-pass-123', organization: `Cap Dental ${stamp}`, country: 'BD', product: 'hades' });
const T = r.body?.token;
const project = r.body?.project;
const C = () => `/tenant/api/p/${project?._id}/chatbot`;
r = await call('PUT', C(), { name: 'Hades', live: true, dailyLimit: 100000 }, T);
ok('the owner can set their own limit as high as they like', r.status === 200 && r.body.settings?.dailyLimit === 100000, `${r.status} ${r.body?.message}`);
r = await call('GET', C(), null, T);
ok('…and the page is told the platform’s cap', r.body?.hadesCap === 2 && r.body.settings?.provider === 'hades', `${r.body?.hadesCap} ${r.body?.settings?.provider}`);

const key = await projectKey(project.publicSlug);
const say = text => fetch(`${ROOT}/public/api/chatbot/chat?apiKey=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ visitorId: 'visitor-cap-1', message: text }) }).then(async x => ({ status: x.status, body: await x.json().catch(() => null) }));
const before = await calls();
r = await say('one');
ok('reply 1 comes from the AI', r.status === 200 && /stub/i.test(r.body?.reply), JSON.stringify(r.body).slice(0, 120));
r = await say('two');
ok('reply 2 comes from the AI', /stub/i.test(r.body?.reply), JSON.stringify(r.body).slice(0, 120));
r = await say('three');
ok('reply 3 is the fallback: the cap is 2, though the owner allows 100000', r.status === 200 && !/stub/i.test(r.body?.reply) && !!r.body?.reply, JSON.stringify(r.body).slice(0, 120));
ok('…and nothing was asked of the AI for it', (await calls()) - before === 2, `${(await calls()) - before} calls`);

r = await call('PUT', '/admin/api/hades-ai', { dailyCap: 1000 }, A);
r = await say('four');
ok('the super admin raises the cap: replies come from the AI again', /stub/i.test(r.body?.reply), JSON.stringify(r.body).slice(0, 120));
r = await call('PUT', C(), { dailyLimit: 3 }, T);
r = await say('five');
ok('the owner’s lower limit still holds under a higher cap', !/stub/i.test(r.body?.reply) && !!r.body?.reply, JSON.stringify(r.body).slice(0, 120));
r = await call('PUT', '/admin/api/hades-ai', { dailyCap: 500, provider: 'anthropic' }, A);
done();
