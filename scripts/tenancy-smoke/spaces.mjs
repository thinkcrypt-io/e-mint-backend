// Project addresses (docs/spaces SP-01/02): New project's address is checked as it's typed and becomes the
// publicSlug and the subdomain (<address>.mintapp.dev); on a subdomain only that project's panel logins sign in.
import { call, ok, done } from './lib.mjs';
const stamp = Date.now();
let r = await call('POST', '/tenant/api/auth/register', { name: 'Sid Space', email: `sid${stamp}@example.com`, password: 'tenant-pass-123', organization: `Space ${stamp}`, country: 'BD' });
const t = r.body?.token;
const want = `acme-${stamp}`;

// ---- the address check
r = await call('GET', `/tenant/api/projects/address?value=${encodeURIComponent(`Acme ${stamp}`)}`, null, t);
ok('a free address: cleaned and available, with its url', r.status === 200 && r.body?.address === want && r.body.available === true && /^https:\/\/acme-\d+\.mintapp\.dev$/.test(r.body.url), JSON.stringify(r.body));
for (const [value, label] of [['ab', 'too short'], ['admin', 'kept for Mint'], ['sites', 'kept for Mint'], ['dashboard', 'a panel page']]) {
	r = await call('GET', `/tenant/api/projects/address?value=${value}`, null, t);
	ok(`refused: ${label}`, r.status === 200 && r.body?.available === false && !!r.body.reason, JSON.stringify(r.body));
}
r = await call('GET', '/tenant/api/projects/address?value=A--B  c', null, t);
ok('typed loosely: cleaned to a-b-c', r.body?.address === 'a-b-c', JSON.stringify(r.body));
r = await call('GET', '/tenant/api/projects/address?value=x');
ok('needs a sign-in', r.status === 401);

// ---- made with it
r = await call('POST', '/tenant/api/projects', { name: 'Acme', type: 'app', address: want }, t);
const app = r.body;
ok('project made with the address as its publicSlug + spaceUrl', r.status === 200 && app?.publicSlug === want && app.spaceUrl === `https://${want}.mintapp.dev`, JSON.stringify(r.body));
r = await call('GET', `/tenant/api/projects/address?value=${want}`, null, t);
ok('now taken, with a free one offered', r.body?.available === false && r.body.suggestion === `${want}-2`, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/projects', { name: 'Acme again', type: 'app', address: want }, t);
ok('the same address again: 409 address_taken + suggestion', r.status === 409 && r.body?.code === 'address_taken' && r.body.suggestion === `${want}-2`, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/projects', { name: 'No address', type: 'app' }, t);
ok('no address: one made as before', r.status === 200 && !!r.body?.publicSlug);
const other = r.body;

// ---- the subdomain's sign-in page
r = await call('GET', `/tenant/api/panel/auth/space/${want}`);
ok('space lookup (public): name, organization, app', r.status === 200 && r.body?.name === 'Acme' && r.body.organization === `Space ${stamp}` && r.body.app === 'panel', JSON.stringify(r.body));
r = await call('GET', `/tenant/api/panel/auth/space/nothing-here-${stamp}`);
ok('no such space: 404 no_space', r.status === 404 && r.body?.code === 'no_space');

// ---- logins
const P = `/tenant/api/p/${app._id}`;
r = await call('POST', `${P}/panel-users`, { name: 'Ann', username: `ann${stamp}`, password: 'panel-pass-123', superAdmin: true }, t);
ok('a panel user in Acme', r.status === 201, JSON.stringify(r.body));
r = await call('POST', `/tenant/api/p/${other._id}/panel-users`, { name: 'Bo', username: `bo${stamp}`, password: 'panel-pass-123', superAdmin: true }, t);
ok('a panel user in the other project', r.status === 201, JSON.stringify(r.body));

r = await call('POST', '/tenant/api/panel/auth/login', { username: `ann${stamp}`, password: 'panel-pass-123', app: 'panel', space: want });
ok('Ann signs in at her project’s address', r.status === 200 && !!r.body?.token && r.body.project?.publicSlug === want, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/panel/auth/login', { username: `bo${stamp}`, password: 'panel-pass-123', app: 'panel', space: want });
ok('Bo is refused there (as a wrong password: wrong_space)', r.status === 400 && r.body?.code === 'wrong_space', JSON.stringify(r.body));
r = await call('POST', '/tenant/api/panel/auth/login', { username: `bo${stamp}`, password: 'panel-pass-123', app: 'panel' });
ok('Bo still signs in with no address (panel.tcrypt.site)', r.status === 200 && !!r.body?.token);
r = await call('POST', '/tenant/api/panel/auth/login', { username: `bo${stamp}`, password: 'panel-pass-123', app: 'panel', space: other.publicSlug });
ok('…and at his own project’s address', r.status === 200 && !!r.body?.token, JSON.stringify(r.body));

for (const p of [app, other]) await call('DELETE', `/tenant/api/projects/${p._id}?force=1`, null, t);
done();
