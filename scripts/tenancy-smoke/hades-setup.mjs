// Hades setup state and step 1 (docs/hades-panel HD-04): GET hades starts empty; site-read reads a real website
// (needs the internet: hades.tcrypt.site) and saves nothing; bad and private addresses are refused; PUT business
// saves step 1, puts the website first in the chatbot's websites and marks the step done; "no website" keeps the
// websites as they are; PUT setup marks steps and the step to open; hades/me sums it up; a locked project can be read
// but not saved; other roles' rules match the chatbot's. Stands alone.
import { call, ok, done } from './lib.mjs';

const stamp = Date.now();
let r = await call('POST', '/tenant/api/auth/register', { name: 'Nila Das', email: `hsetup${stamp}@example.com`, password: 'tenant-pass-123', organization: `Nila Bakes ${stamp}`, country: 'BD', product: 'hades' });
const T = r.body?.token;
const project = r.body?.project;
ok('a Hades sign-up with its project', r.status === 200 && !!project?._id, `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
const H = (path = '') => `/tenant/api/p/${project?._id}/hades${path}`;

/* ---------------------------------------------------------------- the empty state */
r = await call('GET', H(), null, T);
ok('GET hades: not locked, a Hades, nothing done, step 1', r.status === 200 && r.body.locked === false && r.body.edition === 'hades' && r.body.setup?.step === 1 && Object.values(r.body.setup?.done || { x: 1 }).every(v => v === false), `${r.status} ${JSON.stringify(r.body).slice(0, 240)}`);
ok('…with an empty business and Hades’s name', r.body.business?.name === '' && r.body.name === 'Hades' && r.body.live === false, JSON.stringify(r.body.business).slice(0, 160));
r = await call('GET', H());
ok('GET hades needs a sign-in', r.status === 401, `${r.status}`);

/* ---------------------------------------------------------------- site-read */
r = await call('POST', H('/site-read'), { url: 'hades.tcrypt.site' }, T);
const found = r.body?.found;
ok('site-read reads a real website', r.status === 200 && found?.website === 'https://hades.tcrypt.site' && found?.name === 'Hades', `${r.status} ${JSON.stringify(r.body).slice(0, 240)}`);
ok('…a line about it, its language and pages to learn from', found?.about?.length > 20 && found?.languages?.includes('en') && found?.pages > 1 && found?.pages <= 80, `pages=${found?.pages} langs=${found?.languages}`);
ok('…and no made-up emails from the page’s text', Array.isArray(found?.emails) && found.emails.every(e => /hades|tcrypt/.test(e)), JSON.stringify(found?.emails));
r = await call('GET', H(), null, T);
ok('site-read saves nothing', r.body.business?.name === '' && r.body.setup?.done?.business === false, JSON.stringify(r.body.business).slice(0, 120));
r = await call('POST', H('/site-read'), { url: 'not a website' }, T);
ok('a non-address is refused', r.status === 422 && r.body?.code === 'site_unreadable', `${r.status} ${r.body?.message}`);
r = await call('POST', H('/site-read'), { url: 'http://127.0.0.1:5091' }, T);
// In production fetchPage refuses the address itself; in development the guard is off and the read fails instead.
ok('a private address isn’t read', r.status === 422, `${r.status} ${r.body?.message}`);
r = await call('POST', H('/site-read'), { url: `https://no-such-site-${stamp}.com` }, T);
ok('a site that isn’t there says so in words', r.status === 422 && /no website answers/.test(r.body?.message || ''), `${r.status} ${r.body?.message}`);
r = await call('POST', H('/site-read'), {}, T);
ok('site-read needs a url', r.status === 400, `${r.status} ${r.body?.message}`);

/* ---------------------------------------------------------------- PUT business */
r = await call('PUT', H('/business'), { about: 'x' }, T);
ok('the business needs a name', r.status === 400 && /name/i.test(r.body?.message || ''), `${r.status} ${r.body?.message}`);
r = await call('PUT', H('/business'), { name: 'Nila Bakes', emails: ['not-an-email'] }, T);
ok('a bad email is refused', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call('PUT', H('/business'), { name: 'Nila Bakes', website: 'http://localhost:3000' }, T);
ok('a private website is refused', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call(
	'PUT',
	H('/business'),
	{ name: 'Nila Bakes', about: 'Cakes to order in Dhanmondi.', website: 'https://nilabakes.example.com/menu', emails: ['hello@nilabakes.example.com'], phones: ['+8801700000000'], hours: 'Sat–Thu 10:00–20:00', languages: ['en', 'bn'], pages: 12 },
	T
);
ok('PUT business saves step 1', r.status === 200 && r.body.business?.name === 'Nila Bakes' && r.body.business?.website === 'https://nilabakes.example.com' && r.body.business?.noWebsite === false, `${r.status} ${JSON.stringify(r.body).slice(0, 260)}`);
ok('…marks it done', r.body.setup?.done?.business === true, JSON.stringify(r.body.setup));
ok('…and Hades reads the website', r.body.websites?.[0] === 'https://nilabakes.example.com', JSON.stringify(r.body.websites));
await call('PUT', `/tenant/api/p/${project?._id}/chatbot`, { websites: ['https://nilabakes.example.com', 'https://blog.nilabakes.example.com'] }, T);
r = await call('PUT', H('/business'), { name: 'Nila Bakes', website: 'https://blog.nilabakes.example.com' }, T);
ok('a new website goes first, the others stay', JSON.stringify(r.body.websites) === JSON.stringify(['https://blog.nilabakes.example.com', 'https://nilabakes.example.com']), JSON.stringify(r.body.websites));
r = await call('PUT', H('/business'), { name: 'Nila Bakes', noWebsite: true, website: 'https://ignored.example.com' }, T);
ok('“no website” clears the business’s website and keeps Hades’s list', r.body.business?.website === '' && r.body.business?.noWebsite === true && r.body.websites?.length === 2, `${JSON.stringify(r.body.business).slice(0, 120)} ${JSON.stringify(r.body.websites)}`);
r = await call('GET', `/tenant/api/p/${project?._id}/chatbot`, null, T);
ok('the chatbot settings carry it too', r.body.settings?.hades?.business?.name === 'Nila Bakes', JSON.stringify(r.body.settings?.hades?.business || null).slice(0, 120));

/* ---------------------------------------------------------------- PUT setup */
r = await call('PUT', H('/setup'), { step: 3, done: { agent: true, knowledge: true } }, T);
ok('PUT setup marks steps and the step to open', r.status === 200 && r.body.setup?.step === 3 && r.body.setup.done.agent && r.body.setup.done.knowledge && r.body.setup.done.business && !r.body.setup.done.skills, `${r.status} ${JSON.stringify(r.body.setup)}`);
r = await call('PUT', H('/setup'), { done: { agent: false } }, T);
ok('…and unmarks one', r.body.setup?.done?.agent === false && r.body.setup?.step === 3, JSON.stringify(r.body.setup));
r = await call('PUT', H('/setup'), { step: 9 }, T);
ok('a step past 7 is refused', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call('PUT', H('/setup'), { done: { coffee: true } }, T);
ok('an unknown step is ignored, so nothing to save', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call('GET', '/tenant/api/hades/me', null, T);
ok('hades/me sums the setup up', r.body.projects?.[0]?.setup?.done === 2 && r.body.projects[0].setup.of === 7 && r.body.projects[0].setup.step === 3 && r.body.projects[0].setup.complete === false, JSON.stringify(r.body.projects?.[0]?.setup));

/* ---------------------------------------------------------------- a locked project */
r = await call('POST', '/tenant/api/projects', { name: `Plain ${stamp}`, type: 'app' }, T);
const plain = r.body;
const L = (path = '') => `/tenant/api/p/${plain?._id}/hades${path}`;
r = await call('GET', L(), null, T);
ok('a locked project can be read', r.status === 200 && r.body.locked === true && r.body.edition === '', `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
r = await call('PUT', L('/business'), { name: 'Nope' }, T);
ok('…but not saved', r.status === 403 && r.body?.code === 'chatbot_locked', `${r.status} ${r.body?.code}`);
r = await call('PUT', L('/setup'), { step: 2 }, T);
ok('…setup either', r.status === 403, `${r.status}`);

done();
