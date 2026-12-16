// Every country for Hades, and the super admin's two Hades lists (docs/hades-panel HD-30): the public list carries
// all countries with flags and dial codes; a Hades sign-up may pick one Mint doesn't sell in, a Mint sign-up may
// not; the super admin lists and edits countries and sees the sign-ups. Needs seedTenancyAdmin.js and
// seedHadesAdmin.js on the scratch DB.
import { call, ok, done } from './lib.mjs';

const stamp = Date.now();
const account = (who, extra) => ({ name: who, email: `${who.toLowerCase().replace(/\s/g, '')}${stamp}@example.com`, password: 'tenant-pass-123', organization: `${who} Co ${stamp}`, ...extra });

let r = await call('GET', '/public/hades-countries');
const all = r.body?.doc || [];
ok('every country is listed', r.status === 200 && all.length >= 250, `${r.status} ${all.length}`);
ok('…each with a flag, a picture and a phone extension', all.every(c => c.flag && c.flagUrl && /^\+\d{1,4}$/.test(c.dialCode) && c.code.length === 2));
ok('…Bangladesh first, then by name', all[0]?.code === 'BD' && all[1]?.name === 'Afghanistan', `${all[0]?.name}, ${all[1]?.name}`);
ok('…with no database ids', !('_id' in all[0]));
r = await call('GET', '/public/countries');
ok('the platform’s own list is unchanged', r.status === 200 && r.body.doc.length < 30, r.body?.doc?.length);

r = await call('POST', '/tenant/api/auth/register', account('Ana Mint', { country: 'PE' }));
ok('a Mint sign-up still can’t pick Peru', r.status === 400 && r.body?.code === 'country_unknown', `${r.status} ${r.body?.code}`);
r = await call('POST', '/tenant/api/auth/register', account('Ana Hades', { country: 'pe', product: 'hades' }));
const T = r.body?.token;
ok('a Hades sign-up can', r.status === 200 && !!T && !!r.body.project?._id, `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
r = await call('POST', '/tenant/api/auth/register', account('Zed Hades', { country: 'ZZ', product: 'hades' }));
ok('a code that is no country is refused', r.status === 400, `${r.status}`);
r = await call('GET', '/tenant/api/org', null, T);
const org = r.body?.organization || r.body;
ok('the organization keeps PE', org?.country === 'PE', JSON.stringify(org).slice(0, 160));
r = await call('PUT', '/tenant/api/org', { country: 'AF' }, T);
ok('its country can be changed to another', r.status === 200 && r.body?.country === 'AF', `${r.status} ${r.body?.message || r.body?.country}`);
await call('PUT', '/tenant/api/org', { country: 'PE' }, T);
r = await call('POST', '/tenant/api/org', { name: `Ana Two ${stamp}`, country: 'NO' }, T);
ok('…and a second organization made anywhere', r.status === 200, `${r.status} ${r.body?.message || ''}`);

/* ---------------------------------------------------------------- super admin */
const admin = (await call('POST', '/admin/api/auth/login', { email: 'admin@example.com', password: 'tenancy-dev-pass-1' })).body.token;

r = await call('GET', '/admin/api/hades-countries?limit=300&sort=name', null, admin);
ok('countries listed for the super admin', r.status === 200 && r.body.totalDocs >= 250, `${r.status} ${r.body?.totalDocs}`);
r = await call('GET', '/admin/api/hades-countries?search=Norway', null, admin);
const norway = r.body?.doc?.[0];
ok('…searched by name', norway?.code === 'NO' && norway?.dialCode === '+47', JSON.stringify(norway).slice(0, 120));
r = await call('GET', '/admin/api/hades-countries/get/config', null, admin);
ok('…with a table config', r.status === 200 && !!r.body, r.status);
r = await call('GET', '/admin/api/hades-countries/get/route', null, admin);
ok('…and a page', r.body?.title === 'Countries', JSON.stringify(r.body).slice(0, 100));
r = await call('PUT', `/admin/api/hades-countries/${norway._id}`, { active: false }, admin);
ok('a country can be switched off', r.status === 200, `${r.status} ${r.body?.message || ''}`);
r = await call('GET', '/public/hades-countries');
ok('…and leaves the sign-up list', !r.body.doc.some(c => c.code === 'NO'));
r = await call('POST', '/tenant/api/auth/register', account('Ola Hades', { country: 'NO', product: 'hades' }));
ok('…and can’t be signed up with', r.status === 400, r.status);
await call('PUT', `/admin/api/hades-countries/${norway._id}`, { active: true }, admin);
r = await call('DELETE', `/admin/api/hades-countries/${norway._id}`, null, admin);
ok('countries aren’t deleted', r.status === 404, r.status);

r = await call('GET', `/admin/api/hades-signups?limit=100&search=anahades${stamp}`, null, admin);
const row = r.body?.doc?.[0];
ok('the Hades sign-up is listed', r.status === 200 && r.body.totalDocs === 1 && row?.name === 'Ana Hades', `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
ok('…with business, country, extension and Hades', row?.organization === `Ana Hades Co ${stamp}` && row?.country === '🇵🇪 Peru' && row?.dialCode === '+51' && !!row?.project, JSON.stringify(row));
ok('…setup not started, not live', row?.setup === 'Not started' && row?.live === false && row?.signedUpOn === 'Hades' && !!row?.lastActiveAt, JSON.stringify(row));
ok('…no secrets', !/password|resetPassword|BackupCodes/.test(JSON.stringify(r.body)));
r = await call('GET', `/admin/api/hades-signups?search=anamint${stamp}`, null, admin);
ok('a refused Mint sign-up is not there', r.body?.totalDocs === 0, r.body?.totalDocs);
const mint = await call('POST', '/tenant/api/auth/register', account('Bo Mint', { country: 'BD' }));
r = await call('GET', `/admin/api/hades-signups?search=bomint${stamp}`, null, admin);
ok('a Mint account is not a Hades sign-up', mint.status === 200 && r.body?.totalDocs === 0, `${mint.status} ${r.body?.totalDocs}`);
r = await call('GET', '/admin/api/tenant-users?limit=1&search=bomint' + stamp, null, admin);
const bo = r.body?.doc?.[0]?._id;
r = await call('GET', `/admin/api/hades-signups/${bo}`, null, admin);
ok('…nor readable there', r.status === 404, r.status);
r = await call('PUT', `/admin/api/hades-signups/${bo}`, { isActive: false }, admin);
ok('…nor editable there', r.status === 404, r.status);
r = await call('GET', `/admin/api/hades-signups/${row._id}`, null, admin);
ok('one sign-up opens', r.status === 200 && r.body.country === '🇵🇪 Peru', `${r.status}`);
r = await call('GET', `/admin/api/hades-signups/edit/${row._id}`, null, admin);
ok('…and its edit form loads', r.status === 200 && r.body.isActive === true, `${r.status}`);
r = await call('GET', '/admin/api/hades-signups/get/route', null, admin);
ok('the sign-ups page, with no export button', r.body?.title === 'Hades sign-ups' && !r.body.export, JSON.stringify(r.body).slice(0, 100));
const login = () => call('POST', '/tenant/api/auth/login', { email: `anahades${stamp}@example.com`, password: 'tenant-pass-123' });
const fresh = (await login()).body?.token;
r = await call('GET', '/tenant/api/auth/self', null, fresh);
ok('signed in before being switched off', r.status === 200, r.status);
r = await call('PUT', `/admin/api/hades-signups/${row._id}`, { name: 'Changed' }, admin);
ok('a sign-up’s name can’t be changed here', r.status >= 400, r.status);
r = await call('PUT', `/admin/api/hades-signups/${row._id}`, { isActive: false }, admin);
ok('switch a sign-up off', r.status === 200, `${r.status} ${r.body?.message || ''}`);
r = await call('GET', '/tenant/api/auth/self', null, fresh);
ok('switched off, they’re signed out', r.status === 401, r.status);
r = await call('GET', `/admin/api/hades-signups/${row._id}`, null, admin);
ok('…and only Active changed', r.body.isActive === false && r.body.name === 'Ana Hades', JSON.stringify(r.body).slice(0, 120));
r = await call('DELETE', `/admin/api/hades-signups/${row._id}`, null, admin);
ok('sign-ups aren’t deleted', r.status === 404, r.status);
r = await call('GET', '/admin/api/sidebar/crm/server', null, admin);
ok('the Hades section in the admin sidebar', JSON.stringify(r.body).includes('/hades-signups') && JSON.stringify(r.body).includes('/hades-countries'));
r = await call('GET', '/admin/api/hades-signups');
ok('both lists need a super admin', r.status === 401 && (await call('GET', '/admin/api/hades-countries', null, T)).status === 401, r.status);
done();
