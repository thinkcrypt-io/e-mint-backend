// Hades sign-up (docs/hades-panel HD-02): register with product 'hades' makes the account, its organization and a Hades
// project (type app, edition hades) with the chatbot on and Hades's first settings (built-in AI, not live); hades/me
// lists it; the first save builds the chat models; a plain register makes no project; New project accepts edition
// 'hades' for app projects only (and turns the chatbot on); 'hades' is a reserved address. Stands alone.
import { call, ok, done } from './lib.mjs';

const stamp = Date.now();
const email = `hades${stamp}@example.com`;
const business = `Rumi Dental ${stamp}`;

/* ---------------------------------------------------------------- sign-up */
let r = await call('POST', '/tenant/api/auth/register', { name: 'Rumi Khan', email, password: 'tenant-pass-123', organization: business, country: 'BD', product: 'hades' });
const T = r.body?.token;
const project = r.body?.project;
ok('a Hades sign-up: token and its project', r.status === 200 && !!T && project?.edition === 'hades' && !!project?.publicSlug, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
ok('the project is named for the business', project?.name === business, project?.name);
ok('…and its address is the business’s, not “<org>-<org>”', project?.publicSlug === `rumi-dental-${stamp}`, project?.publicSlug);

r = await call('POST', '/tenant/api/auth/register', { name: 'Rumi Again', email, password: 'tenant-pass-123', organization: 'Other', country: 'BD', product: 'hades' });
ok('the same email again is refused', r.status === 400 && r.body?.code === 'email_taken', `${r.status} ${r.body?.code}`);
r = await call('POST', '/tenant/api/auth/register', { name: 'X', email: `x${stamp}@example.com`, password: 'tenant-pass-123', organization: 'X', country: 'BD', product: 'mint' });
ok('an unknown product is refused', r.status === 400, `${r.status} ${r.body?.message}`);

/* ---------------------------------------------------------------- hades/me */
r = await call('GET', '/tenant/api/hades/me', null, T);
ok('hades/me lists the one Hades, not live', r.status === 200 && r.body.projects?.length === 1 && r.body.projects[0]._id === project?._id && r.body.projects[0].live === false, `${r.status} ${JSON.stringify(r.body).slice(0, 240)}`);
ok('…with the account', r.body?.user?.email === email, r.body?.user?.email);
r = await call('GET', '/tenant/api/hades/me');
ok('hades/me needs a sign-in', r.status === 401, `${r.status}`);

/* ---------------------------------------------------------------- the chatbot */
const C = (path = '') => `/tenant/api/p/${project?._id}/chatbot${path}`;
r = await call('GET', C(), null, T);
ok('the chatbot is on from the start', r.status === 200 && r.body.locked === false, `${r.status} locked=${r.body?.locked}`);
ok('Hades’s first settings: named Hades, built-in AI, not live', r.body.settings?.name === 'Hades' && r.body.settings?.provider === 'runpod' && r.body.settings?.live === false, JSON.stringify(r.body.settings).slice(0, 200));
r = await call('PUT', C(), { greeting: 'Hi, I’m Hades. How can I help?', instructions: 'A dental clinic in Dhaka.' }, T);
ok('the first save builds the chat models', r.status === 200 && Object.values(r.body.models || {}).every(Boolean), `${r.status} ${JSON.stringify(r.body?.built || r.body?.message)}`);

/* ---------------------------------------------------------------- a plain sign-up */
r = await call('POST', '/tenant/api/auth/register', { name: 'Plain Person', email: `plain${stamp}@example.com`, password: 'tenant-pass-123', organization: `Plain ${stamp}`, country: 'BD' });
const P = r.body?.token;
ok('a plain sign-up makes no project', r.status === 200 && !!P && !r.body.project, `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
r = await call('GET', '/tenant/api/hades/me', null, P);
ok('…and hades/me is empty for it', r.status === 200 && r.body.projects?.length === 0, JSON.stringify(r.body?.projects));

/* ---------------------------------------------------------------- New project */
r = await call('POST', '/tenant/api/projects', { name: 'Website Hades', type: 'website', edition: 'hades' }, P);
ok('a website can’t be a Hades', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call('POST', '/tenant/api/projects', { name: 'App SEO', type: 'app', edition: 'seo' }, P);
ok('an app can’t be an SEO project', r.status === 400, `${r.status} ${r.body?.message}`);
r = await call('POST', '/tenant/api/projects', { name: 'Second Hades', type: 'app', edition: 'hades' }, P);
const second = r.body;
ok('New project makes a Hades app project', r.status === 200 && second?.edition === 'hades' && second?.chatbotEnabled === true, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
r = await call('GET', '/tenant/api/hades/me', null, P);
ok('…and hades/me lists it', r.body.projects?.length === 1 && r.body.projects[0]._id === second?._id, JSON.stringify(r.body?.projects));
r = await call('POST', '/tenant/api/projects', { name: 'Plain app', type: 'app' }, P);
ok('a plain app project stays locked', r.status === 200 && !r.body.edition && r.body.chatbotEnabled === false, `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);

/* ---------------------------------------------------------------- the address */
r = await call('GET', '/tenant/api/projects/address?value=hades', null, P);
ok('“hades” is a reserved address', r.status === 200 && r.body.available === false, JSON.stringify(r.body));

done();
