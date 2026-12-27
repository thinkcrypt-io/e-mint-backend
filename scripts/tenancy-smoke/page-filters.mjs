// A page's filters over MCP (WO-63): get_model lists them, update_page { filters } sets them — keeping the ones named by
// key, giving a field its usual filter, and "has-value" (Has email) — and the list, count and stack read it.
// Stands alone (its own account). Local scratch server only.
import { call, ok, done } from './lib.mjs';
const stamp = Date.now();
const tok = (await call('POST', '/tenant/api/auth/register', { name: 'Filters', email: `filters${stamp}@example.com`, password: 'page-filters-pass-123', organization: `Filters Co ${stamp}`, country: 'BD' })).body.token;
const pid = (await call('POST', '/tenant/api/projects', { name: 'Leads', type: 'app' }, tok)).body?._id;
const P = p => `/tenant/api/p/${pid}${p}`;
const said = r => JSON.stringify(r.body?.problems || r.body?.message || r.body).slice(0, 300);
const modelBody = {
	name: 'Lead', title: 'Leads', displayField: 'name', fields: [
		{ key: 'name', label: 'Name', kind: 'text', required: true },
		{ key: 'email', label: 'Public email', kind: 'email' },
		{ key: 'score', label: 'Score', kind: 'number' },
		{ key: 'stage', label: 'Stage', kind: 'select', options: [{ value: 'new' }, { value: 'won' }] },
		{ key: 'followUp', label: 'Follow up', kind: 'date' },
		{ key: 'labels', label: 'Labels', kind: 'tags' },
	],
};
let r = await call('POST', P('/builder/models'), modelBody, tok);
ok('Lead model', r.status === 201, r.status === 201 ? '' : said(r));
const modelId = r.body?._id || r.body?.doc?._id || r.body?.model?._id;
const route = 'leads';
const rows = [['A', 'a@example.com', 'new'], ['B', '', 'new'], ['C', undefined, 'won'], ['D', 'd@example.com', 'won']];
for (const [name, email, stage] of rows) {
	r = await call('POST', P(`/${route}`), { name, stage, ...(email !== undefined && { email }) }, tok);
	if (r.status >= 300) ok(`lead ${name}`, false, said(r));
}

const secret = (await call('POST', P('/builder/api-keys'), { name: 'filters', scopes: ['read', 'build', 'data'] }, tok)).body?.secret;
const tool = async (name, args) => {
	const x = await call('POST', '/tenant/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, `Bearer ${secret}`);
	return x.body?.result || { isError: true, content: [{ text: JSON.stringify(x.body) }] };
};
const words = t => t?.content?.[0]?.text || '';
const model = async () => (await tool('get_model', { name: 'Lead' })).structuredContent;
const chips = async () => (await call('GET', P(`/${route}/get/filters`), null, tok)).body;
const names = async q => ((await call('GET', P(`/${route}?sort=name&limit=50${q}`), null, tok)).body?.doc || []).map(d => d.name).join('');

let m = await model();
const start = m?.page?.filters || [];
ok('get_model lists the filters', start.some(f => f.key === 'stage_in'), JSON.stringify(start));
const keep = start.map(f => f.key);

let t = await tool('update_page', { route, filters: [{ field: 'email', type: 'has-value', label: 'Has email' }, ...keep] });
ok('has-value filter added', !t.isError && words(t).includes('Has email [email_exists]'), words(t));
let c = await chips();
ok('the panel gets it first, as Yes / No', c?.[0]?.field === 'email_exists' && c[0].type === 'boolean' && c[0].label === 'Has email' && c[0].title === 'Filter by has email', JSON.stringify(c?.[0]));
ok('the others are kept as they were', JSON.stringify(c.slice(1).map(f => f.field)) === JSON.stringify(keep), JSON.stringify(c.map(f => f.field)));
ok('…a choice keeps its options', c.find(f => f.field === 'stage_in')?.options?.length === 2);
ok('get_model names it has-value', (await model())?.page?.filters?.[0]?.type === 'has-value');

ok('True: only leads with an email', (await names('&email_exists=true')) === 'AD', await names('&email_exists=true'));
ok('False: empty and never set', (await names('&email_exists=false')) === 'BC', await names('&email_exists=false'));
ok('with another filter', (await names('&email_exists=true&stage_in=won')) === 'D');
ok('unfiltered: everyone', (await names('')) === 'ABCD');
const all = (await call('GET', P(`/${route}?sort=name`), null, tok)).body.doc;
r = await call('GET', P(`/${route}/get/stack/${all[0]._id}?sort=name&email_exists=true`), null, tok);
ok('Next goes to the next lead with an email', r.body?.next === all[3]._id && r.body?.prev === null, said(r));

/* ---- by key: kept, reordered, a field's usual filter */
t = await tool('update_page', { route, filters: ['stage', 'email_exists', 'score', 'followUp', 'email', 'stage_in'] });
c = await chips();
ok('keys and fields, in order, no duplicates', !t.isError && JSON.stringify(c.map(f => [f.field, f.type])) === JSON.stringify([['stage_in', 'multi-select'], ['email_exists', 'boolean'], ['score', 'range'], ['followUp', 'date'], ['email', 'text']]), words(t) + JSON.stringify(c.map(f => [f.field, f.type])));
ok('a kept filter keeps its label', c[1]?.label === 'Has email');
t = await tool('update_page', { route, filters: ['stage_in', { field: 'followUp', type: 'has-value' }, 'email_exists'] });
ok('a label is made when none is given', (await chips())[1]?.label === 'Has follow up', words(t));

/* ---- refused whole */
const before = JSON.stringify(await chips());
for (const [what, filters] of [['an unknown field', ['stage_in', 'nope']], ['has-value on a list', [{ field: 'labels', type: 'has-value' }]], ['another type', [{ field: 'email', type: 'range' }]], ['not a list', 'email']]) {
	t = await tool('update_page', { route, filters });
	ok(`refused: ${what}`, t.isError && JSON.stringify(await chips()) === before, words(t));
}
t = await tool('update_page', { route, buttonTitle: 'New lead' });
ok('another change leaves the filters alone', !t.isError && JSON.stringify(await chips()) === before, words(t));

/* ---- the page builder: a page shows all its model gives until its filters are set */
await call('POST', P('/builder/models'), { name: 'Deal', title: 'Deals', displayField: 'name', fields: [
	{ key: 'name', label: 'Name', kind: 'text', required: true },
	{ key: 'stage', label: 'Stage', kind: 'select', options: [{ value: 'new' }, { value: 'won' }] },
	{ key: 'due', label: 'Due', kind: 'date' },
	{ key: 'hot', label: 'Hot', kind: 'boolean' },
] }, tok);
const deals = async () => (await call('GET', P('/deals/get/filters'), null, tok)).body.map(f => f.field).join();
const saved = async () => { const b = (await call('GET', P('/builder/route?route=deals'), null, tok)).body; return b?.config?.data || b?.code?.config; };
const publish = async patch => {
	const d = await call('PUT', P('/builder/draft'), { route: 'deals', kind: 'config', draft: { ...(await saved()), ...patch } }, tok);
	return d.status !== 200 ? d : call('POST', P('/builder/publish'), { route: 'deals', kinds: ['config'] }, tok);
};
const allDeals = await deals();
const list = (await saved()).filters;
ok('a new page: every filter its model gives', allDeals.split(',').length === 3, allDeals);
r = await publish({ table: ['name', 'stage'] });
ok('publishing something else changes no filter', r.status === 200 && (await deals()) === allDeals, said(r));
r = await publish({ filters: [{ name: 'name', field: 'name_exists', type: 'boolean', label: 'Has name' }, ...list.filter(f => f.name === 'hot')] });
ok('filters set in the page builder show', r.status === 200 && (await deals()) === 'name_exists,hot', `${said(r)} ${await deals()}`);
r = await publish({ table: ['name'], ownFilters: undefined });
ok('…and stay after another publish', r.status === 200 && (await deals()) === 'name_exists,hot', await deals());

/* ---- the field changes, then goes */
const put = fields => call('PUT', P(`/builder/models/${modelId}`), { ...modelBody, fields }, tok);
r = await put(modelBody.fields.map(f => (f.key === 'email' ? { ...f, label: 'Email address' } : f)));
ok('renaming the field keeps the filter', r.status === 200 && (await chips()).some(f => f.field === 'email_exists' && f.label === 'Has email'), said(r));
r = await put(modelBody.fields.filter(f => f.key !== 'email'));
ok('removing the field removes it', r.status === 200 && !(await chips()).some(f => f.name === 'email'), said(r));
t = await tool('update_page', { route, filters: [] });
ok('an empty list: no filter row', !t.isError && (await chips()).length === 0, words(t));

await call('DELETE', `/tenant/api/projects/${pid}?force=1`, null, tok);
done();
