// The super admin's MCP (WO-64): the platform's tools on /mcp, their scopes and permissions, and that no tenant key
// reaches them. Makes its own organization. Needs seedTenancyDev.js + seedConnectAi.js on the scratch DB.
import { call, ok, done, ROOT } from './lib.mjs';
const MONGO = process.env.SMOKE_MONGO || process.env.MONGO_CONNECTION_URI || 'mongodb://127.0.0.1:27999/emint_tenancy_dev';
if (!/127\.0\.0\.1|localhost/.test(MONGO)) throw new Error('SMOKE_MONGO must be a local scratch database');
const { MongoClient, ObjectId } = await import('../../node_modules/mongodb/lib/index.js');
const client = await new MongoClient(MONGO).connect();
const db = client.db();

const rpc = async (path, key, method, params) => {
	const r = await fetch(ROOT + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
	return { status: r.status, body: await r.json().catch(() => null) };
};
const tool = async (key, name, args = {}, path = '/mcp') => {
	const r = await rpc(path, key, 'tools/call', { name, arguments: args });
	return r.body?.result || { isError: true, content: [{ text: r.body?.error?.message || `HTTP ${r.status}` }] };
};
const text = r => r.content?.[0]?.text || '';
const names = async (key, path = '/mcp') => ((await rpc(path, key, 'tools/list', {})).body?.result?.tools || []).map(t => t.name);

const stamp = Date.now();
const admin = (await call('POST', '/admin/api/auth/login', { email: 'admin@example.com', password: 'tenancy-dev-pass-1' })).body.token;
const email = `owner${stamp}@example.com`;
const orgName = `Globex ${stamp}`;
const owner = (await call('POST', '/tenant/api/auth/register', { name: `Gale ${stamp}`, email, password: 'tenant-pass-123', organization: orgName, country: 'BD' })).body.token;
const project = (await call('POST', '/tenant/api/projects', { name: `Ledger ${stamp}`, type: 'app' }, owner)).body;
ok('a tenant to look after', !!owner && !!project?._id, project?.message || '');

// Keys, as the Connect AI page makes them.
const make = async scopes => (await call('POST', '/admin/api/builder/api-keys', { name: `Key ${scopes.join('+')}`, scopes }, admin)).body;
const full = await make(['read', 'build', 'data', 'manage']);
const key = full.secret;
ok('a key with every scope', key?.startsWith('emk_') && full.doc.scopes.includes('manage') && !full.doc.hash, JSON.stringify(full.doc?.scopes));
const reader = (await make(['read', 'data'])).secret;
const builder = (await make(['read', 'build'])).secret;
let r = await call('GET', '/admin/api/builder/api-keys', null, admin);
ok('listed, without secrets', r.body?.doc?.length >= 3 && !JSON.stringify(r.body).includes(key) && !/"hash"/.test(JSON.stringify(r.body)));

// What each key is offered.
const CHANGES = ['update_organization', 'update_tenant_project', 'update_tenant_user', 'update_waitlist_entry', 'reply_support_ticket'];
const READS = ['platform_overview', 'list_organizations', 'get_organization', 'list_tenant_projects', 'list_tenant_users', 'list_waitlist', 'list_support_tickets', 'get_support_ticket'];
let list = await names(key);
ok('the platform’s tools and the builder’s', [...READS, ...CHANGES, 'build_feature', 'query_records'].every(n => list.includes(n)), list.length);
list = await names(reader);
ok('without manage: reading only', READS.every(n => list.includes(n)) && !CHANGES.some(n => list.includes(n)));
list = await names(builder);
ok('a builder key from before sees none of them', ![...READS, ...CHANGES].some(n => list.includes(n)) && list.includes('build_feature'));
r = await tool(reader, 'update_organization', { organization: orgName, plan: 'pro' });
ok('…and calling one anyway is refused', r.isError && /manage/.test(text(r)), text(r));
r = await rpc('/mcp', key, 'initialize', { protocolVersion: '2025-06-18' });
ok('instructions name the platform', /super admin’s server|super admin's server/.test(r.body?.result?.instructions || ''));
r = await rpc(`/mcp/${key}`, null, 'tools/list', {});
ok('the key works in the URL too', r.status === 200 && r.body.result.tools.length > 0);
r = await rpc('/mcp', null, 'tools/list', {});
ok('no key: 401, pointing to Connect AI', r.status === 401 && /Connect AI/.test(r.body?.error?.message), r.body?.error?.message);

// Reading.
r = await tool(key, 'platform_overview');
ok('overview', !r.isError && r.structuredContent.organizations.total >= 1 && r.structuredContent.projects.app.total >= 1, text(r).split('\n')[0]);
r = await tool(key, 'list_organizations', { search: orgName });
ok('organization found, with counts', r.structuredContent?.total === 1 && r.structuredContent.organizations[0].projects === 1 && r.structuredContent.organizations[0].members === 1, text(r));
r = await tool(key, 'list_organizations', { search: '.*' });
ok('search is plain text, not a pattern', r.structuredContent?.total === 0);
r = await tool(key, 'get_organization', { organization: orgName });
ok('its members and projects', r.structuredContent?.members?.[0]?.email === email && r.structuredContent?.projects?.[0]?.name === project.name, text(r).slice(0, 120));
r = await tool(key, 'list_tenant_projects', { organization: orgName });
ok('its projects', r.structuredContent?.total === 1 && r.structuredContent.projects[0].publicSlug === project.publicSlug);
r = await tool(key, 'list_tenant_users', { search: email });
ok('its owner, with their organization', r.structuredContent?.users?.[0]?.organizations?.[0] === orgName && !/password|backup/i.test(JSON.stringify(r.structuredContent)));
r = await tool(key, 'get_organization', { organization: 'No such company' });
ok('an unknown one is said plainly', r.isError && /No organization called/.test(text(r)), text(r));

// Changing.
r = await tool(key, 'update_organization', { organization: orgName, plan: 'gold' });
ok('an unknown plan is refused', r.isError, text(r));
r = await tool(key, 'update_organization', { organization: orgName, isActive: 'false' });
ok('“false” as text is refused', r.isError, text(r));
r = await tool(key, 'update_organization', { organization: orgName, plan: 'pro' });
ok('plan changed', !r.isError && (await db.collection('organizations').findOne({ name: orgName })).plan === 'pro', text(r));
await new Promise(f => setTimeout(f, 300));
const logged = await db.collection('histories').findOne({ model: 'Organization' }, { sort: { createdAt: -1 } }) || await db.collection('history').findOne({ model: 'Organization' }, { sort: { createdAt: -1 } });
ok('in the History, by the key’s owner', !!logged, logged?.text || JSON.stringify((await db.listCollections().toArray()).map(c => c.name).filter(n => /hist/i.test(n))));
r = await tool(key, 'update_organization', { organization: orgName, isActive: false });
let self = await call('GET', '/tenant/api/org', null, owner);
ok('switched off: its people are signed out', !r.isError && self.status === 401, self.status);
r = await tool(key, 'update_organization', { organization: orgName, isActive: true });
self = await call('GET', '/tenant/api/org', null, owner);
ok('switched on: they’re back', !r.isError && self.status === 200, self.status);
r = await tool(key, 'update_tenant_project', { project: project.publicSlug, chatbotEnabled: true });
ok('a project’s chatbot unlocked', !r.isError && (await db.collection('tenantprojects').findOne({ _id: new ObjectId(project._id) })).chatbotEnabled === true, text(r));
r = await tool(key, 'update_tenant_project', { project: project.publicSlug, publicSlug: 'taken-over', organization: 'x' });
ok('only the fields the panel edits', r.isError && /Nothing to change/.test(text(r)), text(r));
r = await tool(key, 'update_tenant_user', { user: email, name: `Gale Renamed ${stamp}` });
ok('a user renamed', !r.isError && (await db.collection('tenantusers').findOne({ email })).name === `Gale Renamed ${stamp}`);

// The waitlist: approving emails the link once.
const waiting = `wait${stamp}@example.com`;
await db.collection('waitlist').insertOne({ email: waiting, name: 'Wai', status: 'waiting', createdAt: new Date(), updatedAt: new Date() });
r = await tool(key, 'list_waitlist', { status: 'waiting', search: waiting });
ok('waitlist entry listed', r.structuredContent?.total === 1 && /^1 waitlist entry\./.test(text(r)), text(r));
r = await tool(key, 'update_waitlist_entry', { email: waiting, status: 'approved' });
const entry = await db.collection('waitlist').findOne({ email: waiting });
ok('approved and emailed', !r.isError && entry.status === 'approved' && !!entry.linkSentAt, text(r));
r = await tool(key, 'update_waitlist_entry', { email: waiting, status: 'approved' });
ok('not emailed twice by accident', r.isError && /already approved/.test(text(r)), text(r));
r = await tool(key, 'update_waitlist_entry', { email: waiting, status: 'declined' });
ok('declined', !r.isError && (await db.collection('waitlist').findOne({ email: waiting })).status === 'declined', text(r));

// Support, on someone else's ticket.
const asker = new ObjectId();
await db.collection('admins').insertOne({ _id: asker, name: 'Asker', email: `asker${stamp}@example.com`, username: `asker${stamp}`, isActive: true });
const code = `T-${stamp}`;
await db.collection('supporttickets').insertOne({ code, name: 'Can’t export', description: 'The export stops.', category: 'bug', priority: 'high', status: 'open', addedBy: asker, replies: [], replyCount: 0, createdAt: new Date(), updatedAt: new Date() });
r = await tool(key, 'list_support_tickets', { search: code });
ok('ticket listed', r.structuredContent?.tickets?.[0]?.from?.name === 'Asker', text(r));
r = await tool(key, 'reply_support_ticket', { ticket: code, message: 'Fixed in today’s release.', status: 'resolved' });
const ticket = await db.collection('supporttickets').findOne({ code });
ok('answered as support and resolved', !r.isError && ticket.replies.length === 1 && ticket.replies[0].staff === true && ticket.status === 'resolved', text(r));
r = await tool(key, 'get_support_ticket', { ticket: code });
ok('the whole conversation', /The export stops/.test(text(r)) && /Fixed in today/.test(text(r)));

// An admin whose role allows less: the tool checks each page's own permission.
const role = new ObjectId();
await db.collection('adminroles').insertOne({ _id: role, name: `LIMITED ${stamp}`, permissions: ['view-builder', 'view-waitlist'], isActive: true });
const { createHash } = await import('crypto');
const limited = `emk_limited${stamp}`;
await db.collection('admins').updateOne({ _id: asker }, { $set: { role } });
await db.collection('apikeys').insertOne({ name: 'Limited', prefix: limited.slice(0, 10), hash: createHash('sha256').update(limited).digest('hex'), scopes: ['read', 'data', 'manage'], createdBy: asker, createdAt: new Date(), updatedAt: new Date() });
r = await tool(limited, 'list_organizations');
ok('no view-organizations: refused', r.isError && /view-organizations/.test(text(r)), text(r));
r = await tool(limited, 'update_tenant_project', { project: project.publicSlug, isActive: false });
ok('no edit-tenant-projects: refused', r.isError && (await db.collection('tenantprojects').findOne({ _id: new ObjectId(project._id) })).isActive !== false, text(r));
r = await tool(limited, 'update_waitlist_entry', { email: waiting, status: 'waiting' });
ok('no edit-waitlist: refused', r.isError);
r = await tool(limited, 'reply_support_ticket', { ticket: code, message: 'hi' });
ok('no edit-support-tickets: refused', r.isError);
r = await tool(limited, 'platform_overview');
ok('overview keeps to what they may view', !r.isError && r.structuredContent.waitlist && !r.structuredContent.organizations, text(r));

// Tenants never reach any of it.
const mine = (await call('POST', `/tenant/api/p/${project._id}/builder/api-keys`, { name: 'Mine', scopes: ['read', 'build', 'data', 'manage'] }, owner)).body;
ok('a project key can’t be given manage', !!mine?.secret && !mine.doc.scopes.includes('manage'), JSON.stringify(mine?.doc?.scopes));
await db.collection('apikeys').updateOne({ _id: new ObjectId(mine.doc._id) }, { $addToSet: { scopes: 'manage' } });
list = await names(mine.secret, '/tenant/mcp');
ok('…and isn’t offered the platform’s tools even with it', list.includes('build_feature') && ![...READS, ...CHANGES].some(n => list.includes(n)));
r = await tool(mine.secret, 'list_organizations', {}, '/tenant/mcp');
ok('…nor can it call them', r.isError && /Unknown tool/.test(text(r)), text(r));
r = await rpc('/mcp', mine.secret, 'tools/list', {});
ok('a project key is refused on /mcp', r.status === 401, r.status);
r = await rpc('/tenant/mcp', key, 'tools/list', {});
ok('the super admin’s key is refused on /tenant/mcp', r.status === 401, r.status);

// Revoking, and the sidebar.
r = await call('DELETE', `/admin/api/builder/api-keys/${full.doc._id}`, null, admin);
ok('revoked: refused at once', r.status === 200 && (await rpc('/mcp', key, 'tools/list', {})).status === 401);
r = await call('GET', '/admin/api/sidebar/crm/server', null, admin);
ok('Connect AI in the sidebar, under Settings', (Array.isArray(r.body) ? r.body : r.body?.doc || []).length > 0 && /connect-ai/.test(JSON.stringify(r.body)), JSON.stringify(r.body).slice(0, 200));

await client.close();
done();
