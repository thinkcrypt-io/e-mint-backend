// Changing a project's address (docs/spaces SP-07): PUT /projects/:id/address moves its panel addresses and its own
// <address>.mintapp.dev; once every 30 days; the old address keeps leading to it and no other project can take it.
import { call, ok, done } from './lib.mjs';
const stamp = Date.now();
const SMOKE_MONGO = process.env.SMOKE_MONGO || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
let r = await call('POST', '/tenant/api/auth/register', { name: 'Ada Address', email: `ada${stamp}@example.com`, password: 'tenant-pass-123', organization: `Address ${stamp}`, country: 'BD' });
const t = r.body?.token;
const first = `first-${stamp}`;
const second = `second-${stamp}`;

r = await call('POST', '/tenant/api/projects', { name: 'Moving', type: 'app', address: first }, t);
const p = r.body;
ok('a project at its first address', r.status === 200 && p?.publicSlug === first && !p.nextAddressChangeAt, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/projects', { name: 'Neighbour', type: 'app' }, t);
const neighbour = r.body;
r = await call('POST', `/tenant/api/p/${p._id}/panel-users`, { name: 'Cy', username: `cy${stamp}`, password: 'panel-pass-123', superAdmin: true }, t);
ok('a panel user in it', r.status === 201, JSON.stringify(r.body));

// ---- refused
r = await call('PUT', `/tenant/api/projects/${p._id}/address`, { address: first }, t);
ok('its own address: 400 address_same', r.status === 400 && r.body?.code === 'address_same', JSON.stringify(r.body));
r = await call('PUT', `/tenant/api/projects/${p._id}/address`, { address: neighbour.publicSlug }, t);
ok('another project’s address: 409 address_taken + suggestion', r.status === 409 && r.body?.code === 'address_taken' && !!r.body.suggestion, JSON.stringify(r.body));
r = await call('PUT', `/tenant/api/projects/${p._id}/address`, { address: 'admin' }, t);
ok('a name kept for Mint: refused', r.status === 409 && r.body?.code === 'address_taken', JSON.stringify(r.body));
r = await call('PUT', `/tenant/api/projects/${p._id}/address`, {}, t);
ok('no address: 400', r.status === 400, JSON.stringify(r.body));

// ---- changed
r = await call('PUT', `/tenant/api/projects/${p._id}/address`, { address: `Second ${stamp}` }, t);
ok('changed: cleaned, new publicSlug + spaceUrl, old one listed, next change in ~30 days',
	r.status === 200 && r.body?.publicSlug === second && r.body.spaceUrl === `https://${second}.mintapp.dev` && r.body.previousSlugs?.includes(first) &&
		Math.abs(new Date(r.body.nextAddressChangeAt).getTime() - Date.now() - 30 * 86_400_000) < 120_000,
	JSON.stringify(r.body));
r = await call('PUT', `/tenant/api/projects/${p._id}/address`, { address: `third-${stamp}` }, t);
ok('again at once: 400 address_change_too_soon + nextChangeAt', r.status === 400 && r.body?.code === 'address_change_too_soon' && !!r.body.nextChangeAt, JSON.stringify(r.body));

// ---- the old address still leads to it, and stays its own
r = await call('GET', `/tenant/api/projects/address?value=${first}`, null, t);
ok('the old address is not free for anyone else', r.body?.available === false, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/projects', { name: 'Squatter', type: 'app', address: first }, t);
ok('…a new project can’t take it (409)', r.status === 409 && r.body?.code === 'address_taken', JSON.stringify(r.body));
r = await call('GET', `/tenant/api/projects/address?value=${first}&project=${p._id}`, null, t);
ok('…but free for the project itself (?project=)', r.body?.available === true, JSON.stringify(r.body));
r = await call('GET', `/tenant/api/projects/address?value=${first}&project=${neighbour._id}`, null, t);
ok('…not for its neighbour', r.body?.available === false, JSON.stringify(r.body));
r = await call('GET', `/tenant/api/projects/address?value=x&project=000000000000000000000000`, null, t);
ok('?project= of a project you can’t open: 404', r.status === 404, JSON.stringify(r.body));
r = await call('GET', `/tenant/api/p/${first}/panel-users`, null, t);
ok('tenant API: /p/<old address>/… opens the project', r.status === 200, `status ${r.status}`);
r = await call('GET', `/tenant/api/panel/auth/space/${first}`);
ok('space lookup at the old address: movedTo the new one', r.status === 200 && r.body?.movedTo === second && r.body.name === 'Moving', JSON.stringify(r.body));
r = await call('GET', `/tenant/api/panel/auth/space/${second}`);
ok('space lookup at the new address: no movedTo', r.status === 200 && !r.body?.movedTo, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/panel/auth/login', { username: `cy${stamp}`, password: 'panel-pass-123', app: 'panel', space: second });
ok('its login signs in at the new address', r.status === 200 && r.body?.project?.publicSlug === second, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/panel/auth/login', { username: `cy${stamp}`, password: 'panel-pass-123', app: 'panel', space: first });
ok('…and at the old one', r.status === 200 && !!r.body?.token, JSON.stringify(r.body));
r = await call('POST', '/tenant/api/panel/auth/login', { username: `cy${stamp}`, password: 'panel-pass-123', app: 'panel', space: neighbour.publicSlug });
ok('…never at another project’s', r.status === 400 && r.body?.code === 'wrong_space', JSON.stringify(r.body));

// ---- a month later: back to the first one
if (/127\.0\.0\.1|localhost/.test(SMOKE_MONGO)) {
	const { MongoClient } = await import('../../node_modules/mongodb/lib/index.js');
	const client = await new MongoClient(SMOKE_MONGO).connect();
	const { ObjectId } = await import('../../node_modules/mongodb/lib/index.js');
	await client.db().collection('tenantprojects').updateOne({ _id: new ObjectId(p._id) }, { $set: { addressChangedAt: new Date(Date.now() - 31 * 86_400_000) } });
	await client.close();
	r = await call('PUT', `/tenant/api/projects/${p._id}/address`, { address: first }, t);
	ok('31 days on: back to its old address (not in previousSlugs any more)', r.status === 200 && r.body?.publicSlug === first && !r.body.previousSlugs?.includes(first) && r.body.previousSlugs?.includes(second), JSON.stringify(r.body));
}

for (const x of [p, neighbour]) await call('DELETE', `/tenant/api/projects/${x._id}?force=1`, null, t);
done();
