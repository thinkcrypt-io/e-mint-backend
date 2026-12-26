// Previous / Next on a record's page: GET /<route>/get/stack/:id follows the
// table's own order — every record, or the filtered, searched and sorted ones.
// Stands alone (its own accounts). Local scratch server only (SMOKE_MONGO).
import mongoose from 'mongoose';
import { call, ok, done } from './lib.mjs';
const stamp = Date.now();
const PASS = 'stack-pass-123';
const P = (pid, path) => `/tenant/api/p/${pid}${path}`;
const MONGO = process.env.SMOKE_MONGO || process.env.MONGO_CONNECTION_URI || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
await mongoose.connect(MONGO);
const db = mongoose.connection.db;
const email = key => `${key}${stamp}@example.com`;
const register = async (name, key) =>
	(await call('POST', '/tenant/api/auth/register', { name, email: email(key), password: PASS, organization: `${name} Co ${stamp}`, country: 'BD' })).body.token;

const [alma, bea0, ivy0, zed] = await Promise.all([register('Alma', 'alma'), register('Bea', 'bea'), register('Ivy', 'ivy'), register('Zed', 'zed')]);
await db.collection('tenantusers').updateMany({ email: { $in: [email('bea'), email('ivy')] } }, { $set: { emailVerified: true } });
const shop = (await call('POST', '/tenant/api/projects', { name: 'Shop', type: 'app' }, alma)).body;
const model = body => call('POST', P(shop._id, '/builder/models'), body, alma);

let r = await model({
	name: 'Ticket', title: 'Tickets',
	fields: [
		{ key: 'name', label: 'Name', kind: 'text', required: true },
		{ key: 'status', label: 'Status', kind: 'select', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] },
		{ key: 'price', label: 'Price', kind: 'number' },
	],
});
ok('Tickets made', r.status === 201, r.body?.message);
r = await model({ name: 'Deal', title: 'Deals', access: { enabled: true }, fields: [{ key: 'title', label: 'Title', kind: 'text', required: true }] });
ok('Deals made (per-record access)', r.status === 201, r.body?.message);
r = await call('POST', P(shop._id, '/people/roles'), { name: 'Deal desk', permissions: ['view-deals'] }, alma);
await call('POST', P(shop._id, '/people/invitations'), { email: email('bea'), role: 'member' }, alma);
await call('POST', P(shop._id, '/people/invitations'), { email: email('ivy'), role: r.body?._id }, alma);
const join = async token => {
	const inv = (await call('GET', '/tenant/api/invitations/for-me', null, token)).body?.doc?.[0];
	return (await call('POST', `/tenant/api/invitations/for-me/${inv?._id}/accept`, null, token)).body?.token;
};
const [bea, ivy] = [await join(bea0), await join(ivy0)];
ok('Bea and Ivy are in Shop', !!bea && !!ivy);

const add = async (route, body) => { const b = (await call('POST', P(shop._id, `/${route}`), body, alma)).body; return b?._id || b?.doc?._id; };
const col = db.collection(`t_${shop._id}`);
const oid = id => new mongoose.Types.ObjectId(id);

// 25 tickets in groups of five sharing a createdAt, as an import leaves them; one with no price.
const ids = [];
for (let i = 0; i < 25; i++) ids.push(await add('tickets', { name: `Ticket ${i}${i % 4 ? '' : ' rush'}`, status: i % 3 ? 'open' : 'closed', ...(i !== 7 && { price: i % 5 }) }));
const base = Date.now() - 1e6;
await Promise.all(ids.map((id, i) => col.updateOne({ _id: oid(id) }, { $set: { createdAt: new Date(base + Math.floor(i / 5) * 1000) } })));
ok('25 tickets', ids.every(Boolean));

const stack = (route, id, q = '', who = alma) => call('GET', P(shop._id, `/${route}/get/stack/${id}${q ? `?${q}` : ''}`), null, who);
/** The table's rows in order, page by page as the panel reads them. */
const table = async (route, q = '', who = alma) => {
	const out = [];
	for (let page = 1; page < 20; page++) {
		const b = (await call('GET', P(shop._id, `/${route}?page=${page}&limit=4${q ? `&${q}` : ''}`), null, who)).body;
		out.push(...b.doc.map(d => d._id));
		if (page >= b.totalPages) break;
	}
	return out;
};
/** Next from the first row to the last, then Previous back. */
const walk = async (route, first, q = '', who = alma) => {
	const there = [first];
	for (let next = (await stack(route, first, q, who)).body?.next; next && there.length < 60; next = (await stack(route, next, q, who)).body?.next) there.push(next);
	const back = [there[there.length - 1]];
	for (let prev = (await stack(route, back[0], q, who)).body?.prev; prev && back.length < 60; prev = (await stack(route, prev, q, who)).body?.prev) back.unshift(prev);
	return { there, back };
};
const follows = async (label, q, count) => {
	const rows = await table('tickets', q);
	const { there, back } = await walk('tickets', rows[0], q);
	ok(`${label}: the table shows each row once (${rows.length})`, new Set(rows).size === count && rows.length === count, `${new Set(rows).size} of ${count}`);
	ok(`${label}: Next goes down the table to its end`, there.join() === rows.join());
	ok(`${label}: Previous goes back up to the top`, back.join() === rows.join());
};
await follows('no filters', '', 25);
await follows('oldest first', 'sort=createdAt', 25);
await follows('filtered', 'status=open', 16);
await follows('searched', 'search=rush', 7);
await follows('sorted by a repeated value', 'sort=status', 25);
await follows('sorted by a number, one blank', 'sort=-price', 25);
await follows('filter, range, search and sort', 'status=open&price_gte=1&search=ticket&sort=price', 12);

/* ---- the ends, and a record that left the filter */
const open = await table('tickets', 'status=open');
r = await stack('tickets', open[0], 'status=open');
ok('the first record has no previous', r.status === 200 && r.body.prev === null && r.body.next === open[1], JSON.stringify(r.body));
r = await stack('tickets', open[15], 'status=open');
ok('the last record has no next', r.body.next === null && r.body.prev === open[14], JSON.stringify(r.body));
r = await stack('tickets', open[0], `status=open&search=${encodeURIComponent('no such ticket')}`);
ok('alone in the stack: neither', r.status === 200 && r.body.prev === null && r.body.next === null);
await call('PUT', P(shop._id, `/tickets/${open[5]}`), { status: 'closed' }, alma);
r = await stack('tickets', open[5], 'status=open');
ok('closed while going through open ones: goes on from where it stood', r.body.prev === open[4] && r.body.next === open[6], JSON.stringify(r.body));
r = await stack('tickets', open[4], 'status=open');
ok('…and its neighbour now skips it', r.body.next === open[6]);
await col.updateOne({ _id: oid(open[8]) }, { $set: { archivedAt: new Date() } });
r = await stack('tickets', open[7], 'status=open');
ok('an archived record is skipped', r.body.next === open[9]);

/* ---- who may see what */
await add('deals', { title: 'One', privacy: 'public' });
const secret = await add('deals', { title: 'Two', privacy: 'only-me' });
await add('deals', { title: 'Three', privacy: 'public' });
const mine = await table('deals', '', alma);
const hers = await table('deals', '', bea);
ok('Alma lists three deals, Bea two', mine.length === 3 && hers.length === 2, `${mine.length} / ${hers.length}`);
ok("Bea's Next steps over the deal she can't see", (await walk('deals', hers[0], '', bea)).there.join() === hers.join());
r = await stack('deals', secret, '', bea);
ok("…and asking from it is a 404", r.status === 404 && !r.body?.next, r.status);
r = await stack('tickets', open[0], '', ivy);
ok("a role that can't view Tickets: 403", r.status === 403, r.status);
r = await stack('tickets', open[0], '', zed);
ok('another organization: refused', [403, 404].includes(r.status), r.status);
r = await stack('tickets', open[0], '', null);
ok('signed out: 401', r.status === 401, r.status);

/* ---- what can't be answered */
r = await stack('tickets', 'nope');
ok('a bad id: 400', r.status === 400, r.status);
r = await stack('tickets', String(new mongoose.Types.ObjectId()));
ok('no such record: 404', r.status === 404, r.status);
r = await stack('tickets', open[0], 'price_gte=abc');
ok("a filter that doesn't fit: 400", r.status === 400, `${r.status} ${r.body?.message}`);
r = await stack('tickets', open[0], 'sort=$where&tab=history');
ok('an odd sort and an unknown parameter are ignored', r.status === 200, r.status);

await call('DELETE', `/tenant/api/projects/${shop._id}?force=1`, null, alma);
await mongoose.disconnect();
done();
