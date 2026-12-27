import { Request } from 'express';
import mongoose from 'mongoose';
import { Admin } from '../../../imports.js';
import { listModelFields, scopedModel } from '../../functions/routeRegistry.function.js';
import { isAccessRestricted } from '../../functions/recordAccess.function.js';
import { ApiKey } from '../../models/builder/_index.js';
import SidebarCategory from '../../models/sidebarcategories/model.js';
import { syncDynamicModels } from '../../functions/dynamicModels.function.js';
import { BuildError } from '../builder/models.controller.js';
import { hashKey } from '../builder/features.controller.js';
import { buildFeature, modelCatalog, planFeature, planProblems, FeaturePlan, Step } from '../builder/features.service.js';
import { FEATURE_SCHEMA, catalogText, planFromAi, platformGuide } from '../builder/features.schema.js';
import { effectiveConfig, effectiveSettings, generatedFilters, shownFilters, publishConfigPatch, routeModel, routePermission } from '../builder/builder.controller.js';
import { PROTECTED_ROUTES } from '../builder/validate.js';
import { runInScope, TenantScope } from '../../functions/tenantScope.function.js';
import DashboardConfig from '../../models/builder/dashboardConfig.model.js';
import { normalizeWidget } from '../dashboard/dashboard.controller.js';
import { refIds, refNaming } from './records.helpers.js';
import { WEBSITE_INSTRUCTIONS, WEBSITE_TOOLS, setPublicApi } from './website.tools.js';
import { SITE_BUILDER_INSTRUCTIONS, SITE_BUILDER_TOOLS, SITE_PROMPTS } from './siteBuilder.tools.js';
import { PDF_TEMPLATE_TOOLS } from './pdfTemplates.tools.js';
import { API_ENDPOINT_INSTRUCTIONS, API_ENDPOINT_TOOLS } from './apiEndpoints.tools.js';
import { AUTOMATION_INSTRUCTIONS, AUTOMATION_TOOLS } from './automations.tools.js';
import { EMAIL_DESIGN_INSTRUCTIONS, EMAIL_DESIGN_TOOLS } from './emailDesigns.tools.js';
import { COMPONENT_TOOLS } from './components.tools.js';
import { ROW_MENU_HELP, rowMenuOf, rowMenuText } from './rowMenu.js';
import { FILTERS_HELP, filtersText, filtersView, pageFiltersOf } from './pageFilters.js';
import { createMcpRouter } from './transport.js';
import { CONTENT_INSTRUCTIONS, CONTENT_TOOLS } from './content.tools.js';
import { STORE_INSTRUCTIONS, STORE_TOOLS } from './store.tools.js';
import { SEARCH_INSTRUCTIONS, SEARCH_TOOLS } from './search.tools.js';
import { REPORT_INSTRUCTIONS, REPORT_TOOLS } from './reports.tools.js';
import { PLATFORM_INSTRUCTIONS, PLATFORM_TOOLS } from './platform.tools.js';

/**
 * /mcp — the Model Context Protocol endpoint an admin's own AI connects to
 * (Claude Desktop, claude.ai, ChatGPT, Claude Code, Cursor…), so it can plan
 * a whole feature with the user and build it here: the models, their links,
 * the pages and the sidebar, through the same checks and build as the admin's
 * feature wizard (builder/features.service.ts).
 *
 * The protocol itself (Streamable HTTP, stateless JSON-RPC) is transport.ts,
 * shared with the Templates MCP.
 *
 * The super admin's AI also gets the platform's own tools here — organizations,
 * tenant users and projects, the waitlist, support tickets (platform.tools.ts,
 * docs/multi-tenancy WO-64).
 *
 * Auth is an API key (Settings → Connect AI in the admin), acting as the admin
 * who made it and never beyond their role:
 *   - `Authorization: Bearer emk_…` for clients that send headers, or
 *   - the key in the path, `/mcp/emk_…`, for connectors that only take a URL
 *     (claude.ai and ChatGPT without OAuth). This router is mounted before
 *     the request logger, so the key doesn't land in the logs.
 */

const SERVER_INFO = { name: 'e-mint', title: 'e-mint admin builder', version: '1.0.0' };

const adminUrl = (path = '') => `${(process.env.ADMIN_FRONTEND_URL || process.env.ADMIN_URL || '').replace(/\/$/, '')}${path}`;

const INSTRUCTIONS = `This server builds features in the user's e-mint admin panel: data models, the links between them, and their pages (table, filters, form, detail page with tabs, sidebar entry).

How to work with the user:
1. Call describe_platform once, then list_models to see what already exists. Reuse existing models — link to them rather than recreating them.
2. Draft the whole feature as a plan and check it with plan_feature (it writes nothing).
3. Walk the user through the plan ONE STEP AT A TIME. For each step say what you suggest and why (its rationale). For a new model show its fields as a short table (label, kind, required, links). For an existing model show ONLY what changes: the fields added or changed, and the tabs added to its page. Ask them to confirm or change it before moving to the next step. Apply their edits and re-check with plan_feature.
4. After the last step, show a short summary — the models, how they link, where they go in the sidebar — and ask for the go-ahead.
5. Only then call build_feature with the confirmed plan. Share the page links it returns.
To copy a field of a picked record into this one (an order's customer phone and email), put an autofill on that field in plan_feature / build_feature — it is a setting, not a field kind, so the field keeps its own kind (text, email, number, date, yes/no, choice or a link): "fillFrom: { from: <link field key>, formula: <field of the linked model> }". Add "readonly: true" to lock it (the server sets it and it follows the source record's later changes; without it the field is filled on pick and can be typed over), and "when: [{ field, op, value }]" with "match" ("all" / "any") to autofill only while conditions hold — a condition's field is a field of this record, or "@.field" for the picked record's; a read-only one is cleared and stays locked when they do not. Use update_page for later changes to a page's columns, row menu (the ⋯ buttons on each row, e.g. Download invoice / Download receipt shown by status), form or detail layout, the form in pages (formSteps — a stepper like Basic info → Pricing → Inventory → Review for long forms; each section's "step" names its page and "side" puts it in the right-hand column), its user guidelines (plain-words rules for the people using it), or to turn its Bulk upload on. For the home page's dashboard — numbers, charts and recent records from the models — read it with get_dashboard, propose the widgets, and save with update_dashboard after the user agrees. With the key's "data" scope, query_records reads a page's records (read-only) for questions and analysis. For printed documents of a page's records (invoices, bills, receipts), read describe_pdf_templates, then get_pdf_fields and use_pdf_starter or save_pdf_template; reusable wording (terms and conditions) goes in save_pdf_text. Never build without the user's go-ahead.`;

/* ---------------------------------------------------------------- auth */

/**
 * Who a request acts as. `page`/`link` make the links tools hand back (the
 * admin panel's, or the tenant panel's); `allows` is the permission rule (the
 * admin role's, or the organization role's); `scope` runs the request inside a
 * tenant project (docs/multi-tenancy WO-10).
 */
type Caller = {
	user: any;
	permissions: string[];
	key: any;
	page: (route: string) => string;
	link: (path: string) => string;
	allows: (permission: string) => boolean;
	/** The builder permission, for the read and build scopes. */
	builder: (scope: 'read' | 'build') => boolean;
	scope?: TenantScope;
	/** The tenant project the key belongs to (none on the admin MCP). */
	project?: any;
	/** A commerce panel store login (docs/commerce-panel CP-07): only PANEL_TOOLS, each checking the store's records itself. */
	panel?: boolean;
};

const authenticate = async (req: Request): Promise<Caller | { error: string }> => {
	const header = String(req.headers.authorization || '');
	const secret = (req.params as any).key || (header.startsWith('Bearer ') ? header.slice(7).trim() : '');
	if (!secret || !secret.startsWith('emk_')) return { error: 'An e-mint API key is required (Settings → Connect AI)' };
	const key: any = await ApiKey.findOne({ hash: hashKey(secret) });
	if (!key || key.revokedAt) return { error: 'This API key was revoked or doesn’t exist' };
	if (key.expiresAt && key.expiresAt < new Date()) return { error: 'This API key has expired' };
	const user: any = await Admin.findById(key.createdBy).select('-password').populate('role');
	if (!user || user.isActive === false || user.isDeleted === true) return { error: 'The admin who made this key no longer has access' };
	if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000)
		await ApiKey.updateOne({ _id: key._id }, { $set: { lastUsedAt: new Date() } });
	const permissions: string[] = user.role?.permissions || [];
	const has = (p: string) => permissions.includes('*') || permissions.includes(p);
	return {
		user,
		permissions,
		key,
		page: route => adminUrl(`/${route}`),
		link: path => adminUrl(path),
		allows: has,
		builder: scope => (scope === 'read' ? has('view-builder') || has('edit-builder') : has('edit-builder')),
	};
};

const can = (c: Caller, scope: Scope, tool?: ToolDef) => {
	if (!c.key.scopes?.includes(scope)) return `This key doesn't have the “${scope}” scope`;
	// Records: each page's own view permission, checked by the tool.
	if (scope === 'data') return null;
	// The platform's tools: the page's own edit permission, checked by the tool (WO-64).
	if (scope === 'manage') return null;
	// Publishing entries: the person's Publish right on the model, checked by the tool (CMS-14).
	if (scope === 'publish' && tool?.ownRight) return null;
	// Publishing a site: the key's owner needs Build in the project (the tool checks it is a website).
	if (scope === 'publish') return c.builder('build') ? null : `${c.user.name || 'The key’s owner'} can’t change the site`;
	if (!c.builder(scope)) return `${c.user.name || 'The key’s owner'} doesn't have the builder permission`;
	return null;
};

/* --------------------------------------------------------------- tools */

type Scope = 'read' | 'build' | 'data' | 'publish' | 'manage';

type ToolDef = {
	name: string;
	title: string;
	description: string;
	scope: Scope;
	/** Only offered inside a tenant project, a website project, or a store (e-commerce project) — or, `admin`, on the super admin's /mcp alone. */
	only?: 'project' | 'website' | 'ecommerce' | 'site' | 'admin';
	/** A publish-scope tool that checks the person's own right itself (publish_entry: Publish on the model), not Build. */
	ownRight?: boolean;
	inputSchema: any;
	annotations: Record<string, boolean>;
	run: (req: any, args: any, caller: Caller) => Promise<{ text: string; data?: any; isError?: boolean }>;
};

const kindLine = (f: any) =>
	`| ${f.label || f.key} | \`${f.key}\` | ${f.kind}${f.ref ? ` → ${f.ref}` : ''}${f.options?.length ? ` (${f.options.map((o: any) => o.value).join(', ')})` : ''}${f.formula ? ` = ${f.formula}` : ''}${f.fillFrom?.from ? ` ← ${f.fillFrom.from} › ${f.fillFrom.formula}` : ''} | ${f.required ? 'yes' : ''} |`;

/** A plan as Markdown the AI can show step by step. */
const planText = (plan: FeaturePlan) => {
	const out: string[] = [`# ${plan.title || 'Feature'}`, plan.summary || ''];
	for (const s of plan.steps as Step[]) {
		out.push('', `## Step ${s.index + 1}: ${s.action === 'create' ? `new model ${s.title} (${s.name}, /${s.route})` : `change ${s.title} (${s.model})`}`);
		if (s.rationale) out.push(`Why: ${s.rationale}`);
		if (s.action === 'create') {
			out.push('', '| Field | Key | Kind | Required |', '|---|---|---|---|', ...s.fields.map(kindLine));
		} else {
			if (s.addFields.length) out.push('', 'Fields added:', '| Field | Key | Kind | Required |', '|---|---|---|---|', ...s.addFields.map(kindLine));
			if (s.changeFields.length)
				out.push('', 'Fields changed:', ...s.changeFields.map((f: any) => `- ${f.label || f.key} (\`${f.key}\`) — was ${JSON.stringify({ label: f.before?.label, required: !!f.before?.required, options: f.before?.options?.map((o: any) => o.value) })}`));
			if (!s.built && s.synthesized) out.push('(Defined in code — its fields stay as they are.)');
		}
		const tabs = s.tabs.filter(t => t.enabled);
		if (tabs.length) out.push('', `Tabs on its page: ${tabs.map(t => `“${t.title}” (${t.from}.${t.field})`).join(', ')}`);
		if (s.problems.length) out.push('', 'Problems:', ...s.problems.map(p => `- ${p}`));
	}
	if (plan.relations.length) out.push('', '## Links', ...plan.relations.map(r => `- ${r.from}.${r.field} → ${r.to}${r.many ? ' (many)' : ''}`));
	if (plan.problems.length) out.push('', '## Problems', ...plan.problems.map(p => `- ${p}`));
	out.push('', plan.ok ? 'The plan is valid. Walk the user through it step by step before building.' : 'Fix the problems and check again.');
	return out.join('\n');
};

/**
 * Form in pages (docs/multi-page-forms): update_page's `form` sections may name a page (`step`, a page key) and the
 * side column (`side`); `formSteps` sets the pages. Same checks as the builder (validate.ts formStepsSchema).
 */
const STEP_KEY = /^[A-Za-z0-9_-]{1,40}$/;
const PAGE_FORM_SCHEMA = (() => {
	const form = structuredClone((FEATURE_SCHEMA as any).properties.steps.items.properties.form);
	form.description = `${form.description || ''} With the form in pages (formSteps), a section's \`step\` is the key of the page it's on (none: the last page) and \`side: true\` puts it in the narrow column on the right (status, pictures). A section sent without \`step\` / \`side\` keeps the ones its title had.`.trim();
	form.items.properties = { ...form.items.properties, step: { type: 'string', description: 'The page key (formSteps) this section is on' }, side: { type: 'boolean', description: 'In the side column' } };
	return form;
})();

/** update_page's `formSteps`, tidied: false (off, the layout kept) or { review, steps } with keys made where missing; a string is a problem. */
const formStepsOf = (input: any): false | { enabled: true; review: boolean; reviewOn?: string; steps: { key: string; title: string; description?: string }[] } | string => {
	if (input === false) return false;
	if (!input || typeof input !== 'object' || !Array.isArray(input.steps)) return 'formSteps is false, or { review?, steps: [{ key?, title, description? }] }.';
	if (!input.steps.length) return 'formSteps needs at least one page (or false to turn the pages off).';
	if (input.steps.length > 12) return 'A form can have at most 12 pages.';
	const used = new Set<string>(input.steps.map((p: any) => p?.key).filter((k: any) => typeof k === 'string' && k));
	let n = 0;
	const steps: { key: string; title: string; description?: string }[] = [];
	for (const p of input.steps) {
		const title = String(p?.title || '').trim().slice(0, 60);
		if (!title) return 'Every page needs a title.';
		let key = typeof p?.key === 'string' && p.key ? p.key : '';
		if (key && !STEP_KEY.test(key)) return `Page key “${key}” can only have letters, numbers, - and _ (up to 40).`;
		if (!key) {
			do key = `s${++n}`;
			while (used.has(key));
			used.add(key);
		}
		if (steps.some(x => x.key === key)) return `Two pages have the key “${key}”.`;
		const description = String(p?.description || '').trim().slice(0, 200);
		steps.push({ key, title, ...(description && { description }) });
	}
	const on = typeof input.reviewOn === 'string' && input.reviewOn ? input.reviewOn : '';
	if (on && (input.review !== true || steps.findIndex(x => x.key === on) < 1)) return `reviewOn needs review: true and the key of a page after the first (got “${on}”).`;
	return { enabled: true, review: input.review === true, ...(on && { reviewOn: on }), steps };
};

/** The form's pages in words, for get_model. */
const formPagesText = (config: any): string => {
	const fs = config?.formSteps;
	const form: any[] = Array.isArray(config?.form) ? config.form : [];
	const on = fs?.enabled && Array.isArray(fs.steps) && fs.steps.length;
	const sections = (keyOf: (s: any) => string | undefined) =>
		form.map(s => `${s.sectionTitle || 'Untitled'}${keyOf(s) ? ` (${keyOf(s)})` : ''}${s.side ? ' [side column]' : ''}`).join(', ') || '—';
	if (!on) return `Form sections: ${sections(() => undefined)}\nForm pages: off — one page${fs?.steps?.length ? ` (${fs.steps.length} pages set up but switched off)` : ''}`;
	const last = fs.steps[fs.steps.length - 1].key;
	const pageOf = (s: any) => (fs.steps.some((p: any) => p.key === s.step) ? s.step : last);
	return [
		`Form pages: on${fs.review ? `, with a Review page${fs.reviewOn ? ` on [${fs.reviewOn}]` : ''}` : ''}${config?.route?.button?.path === undefined ? ' — but the add form opens as a pop-up, so they are not used until it opens as a page' : ''}`,
		...fs.steps.map((p: any, i: number) => `${i + 1}. ${p.title} [${p.key}]${p.description ? ` — ${p.description}` : ''}: ${form.filter(s => pageOf(s) === p.key).map(s => `${s.sectionTitle || 'Untitled'}${s.side ? ' [side column]' : ''}`).join(', ') || '(empty — skipped)'}`),
	].join('\n');
};

/** update_page's `guidelines`, tidied: up to 50, each a title (and words under it); none → removed. */
const guidelinesOf = (v: any): { title?: string; items: { title: string; text?: string }[] } | null => {
	if (!v || typeof v !== 'object') return null;
	const items = (Array.isArray(v.items) ? v.items : [])
		.map((i: any) => ({
			title: String(i?.title ?? '').trim().slice(0, 200),
			...(String(i?.text ?? '').trim() && { text: String(i.text).trim().slice(0, 2000) }),
		}))
		.filter((i: any) => i.title)
		.slice(0, 50);
	if (!items.length) return null;
	const title = String(v.title ?? '').trim().slice(0, 60);
	return { ...(title && { title }), items };
};

/**
 * update_page's `bulkUpload`, tidied: false (off), true (on), or the options
 * the importer reads (importRows.controller.ts `uploadOptions`). Field keys
 * go through `known`, which collects the unknown ones. A string is a problem.
 */
const bulkUploadOf = (v: any, known: (k: any) => boolean): any => {
	if (v === false || v === null) return false;
	if (v === true) return true;
	if (typeof v !== 'object' || Array.isArray(v)) return 'bulkUpload must be true, false or an options object';
	const out: any = {};
	if (v.title) out.title = String(v.title).slice(0, 60);
	if (v.maxRows !== undefined) {
		const n = Number(v.maxRows);
		if (!Number.isInteger(n) || n < 1 || n > 50000) return 'bulkUpload.maxRows must be a whole number from 1 to 50000';
		out.maxRows = n;
	}
	if (v.columns !== undefined) {
		if (typeof v.columns !== 'object' || Array.isArray(v.columns)) return 'bulkUpload.columns must map a file’s column names to field keys';
		const entries = Object.entries(v.columns).filter(([h, k]) => String(h).trim() && known(k));
		if (entries.length) out.columns = Object.fromEntries(entries.map(([h, k]) => [String(h).trim(), k]));
	}
	if (v.missing !== undefined) {
		const codes = (Array.isArray(v.missing) ? v.missing : [v.missing]).map((c: any) => String(c).trim()).filter(Boolean);
		if (codes.length) out.missing = [...new Set(codes)].slice(0, 20);
	}
	if (v.missingFlag) {
		if (!out.missing) return 'bulkUpload.missingFlag needs missing codes to react to';
		if (known(v.missingFlag)) out.missingFlag = v.missingFlag;
	}
	if (v.matchOn !== undefined) {
		const list = (Array.isArray(v.matchOn) ? v.matchOn : []).filter(known);
		if (list.length) out.matchOn = [...new Set(list)];
	}
	return Object.keys(out).length ? out : true;
};

/* -------------------------------------------------------- query_records */

const MAX_RECORDS = 500;
const OPS: Record<string, string> = { gt: '$gt', gte: '$gte', lt: '$lt', lte: '$lte', ne: '$ne', in: '$in', nin: '$nin' };

/**
 * Reads the records of one page for the user's AI: the same records the
 * key's owner may see in the admin table (view-<route>; archived rows hidden),
 * never secret-named or hidden fields, linked records shown by their names.
 * Pages with per-record access (owner / private / shared) are refused for now.
 */
const queryRecords = async (req: any, args: any, caller: Caller) => {
	const route = String(args?.route || '').trim();
	const Model: mongoose.Model<any> | null = route ? routeModel(req.app, route) : null;
	const permission = route ? routePermission(req.app, route) : null;
	if (!Model || !permission) return { text: `No table page at /${route}. Call list_models for routes.`, isError: true };
	if (PROTECTED_ROUTES.has(route)) return { text: `/${route} controls access — its records can't be read here.`, isError: true };
	if (!caller.allows(`view-${permission}`))
		return { text: `${caller.user.name || 'The key’s owner'} can't view /${route} (needs view-${permission}).`, isError: true };
	if (isAccessRestricted(Model)) return { text: `/${route} has per-record access (owner, private, shared) — its records can't be read over MCP yet.`, isError: true };

	const settings = await effectiveSettings(req.app, route);
	const excluded = new Set((settings?.fields || []).filter((f: any) => f.exclude).map((f: any) => f.key));
	const fields = listModelFields(Model).filter(f => !f.key.includes('.') && !excluded.has(f.key) && f.key !== '__v');
	const byKey = new Map(fields.map(f => [f.key, f]));
	for (const k of ['createdAt', 'updatedAt']) if (Model.schema.path(k) && !byKey.has(k)) byKey.set(k, { key: k, instance: 'Date' } as any);

	/* The filter: field → value, list of values, or { gte, lte, ne, in… }. */
	const query: any = { archivedAt: null };
	const unknown: string[] = [];
	for (const [key, raw] of Object.entries<any>(args?.filter && typeof args.filter === 'object' ? args.filter : {})) {
		const f: any = byKey.get(key);
		if (!f) {
			unknown.push(key);
			continue;
		}
		// A definition names its link targets plainly ('Client'); in a project that's its own model, never the platform's.
		const Ref = f.ref ? scopedModel(f.ref) : null;
		const values = async (v: any) => (Ref ? refIds(Ref, [].concat(v), await refNaming(f.ref, Ref)) : [].concat(v));
		if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
			const cond: any = {};
			for (const [op, v] of Object.entries<any>(raw)) {
				if (!OPS[op]) return { text: `Unknown operator “${op}” on ${key} — use ${Object.keys(OPS).join(', ')}`, isError: true };
				cond[OPS[op]] = op === 'in' || op === 'nin' ? await values(v) : Ref ? (await values(v))[0] ?? null : v;
			}
			query[key] = cond;
		} else if (Array.isArray(raw)) query[key] = { $in: await values(raw) };
		else query[key] = Ref ? { $in: await values(raw) } : raw;
	}

	const want = Array.isArray(args?.fields) ? args.fields.filter((k: any) => byKey.has(k)) : [...byKey.keys()];
	const limit = Math.min(Math.max(parseInt(args?.limit, 10) || 100, 1), MAX_RECORDS);
	const page = Math.max(parseInt(args?.page, 10) || 1, 1);
	const sortKey = String(args?.sort || '-createdAt');
	const sort = byKey.has(sortKey.replace(/^-/, '')) ? { [sortKey.replace(/^-/, '')]: sortKey.startsWith('-') ? -1 : 1 } : { createdAt: -1 };

	let find = Model.find(query).select(want.join(' ')).sort(sort as any).skip((page - 1) * limit).limit(limit);
	for (const k of want) {
		const f: any = byKey.get(k);
		const Ref = f?.ref ? scopedModel(f.ref) : null;
		if (Ref) find = find.populate({ path: k, select: (await refNaming(f.ref, Ref)).join(' ') || '_id' });
	}
	let rows: any[];
	let total: number;
	try {
		[rows, total] = await Promise.all([find.lean(), Model.countDocuments(query)]);
	} catch (e: any) {
		return { text: `A filter doesn’t fit its field: ${e.message}`, isError: true };
	}
	const pages = Math.ceil(total / limit) || 1;
	const head = `/${route}: ${total.toLocaleString()} record${total === 1 ? '' : 's'} match${page < pages ? ` — page ${page} of ${pages}, ${rows.length} shown (ask for page ${page + 1})` : `, ${rows.length} on this page`}.`;
	const notes = unknown.length ? `\nIgnored filters (not fields of this page): ${unknown.join(', ')}` : '';
	return { text: `${head}${notes}\n${JSON.stringify(rows)}`, data: { route, total, page, pages, limit, records: rows } };
};

/** build_feature's plan: a project's new model can have its public API switched on as it's built (WO-33). */
const STEP: any = FEATURE_SCHEMA.properties.steps.items;
const BUILD_SCHEMA = {
	...FEATURE_SCHEMA,
	properties: {
		...FEATURE_SCHEMA.properties,
		steps: {
			...FEATURE_SCHEMA.properties.steps,
			items: {
				...STEP,
				properties: {
					...STEP.properties,
					publicApi: {
						type: 'object',
						description:
							'create, in a project only: switch the model’s public API on as it’s built — e.g. {"enabled": true, "actions": ["list", "get"]} for a list a website shows. auth "customer" for signed-in customers only.',
						properties: {
							enabled: { type: 'boolean' },
							actions: { type: 'array', items: { type: 'string', enum: ['list', 'get', 'create', 'update', 'delete'] } },
							auth: { type: 'string', enum: ['none', 'customer'] },
							ownerOnly: { type: 'boolean' },
							readOnlyFields: { type: 'array', items: { type: 'string' }, description: 'Field keys the public API never writes (e.g. an order’s status)' },
						},
					},
				},
			},
		},
	},
};

const TOOLS: ToolDef[] = [
	{
		name: 'describe_platform',
		title: 'How building works here',
		description: 'The field kinds, naming rules and conventions for designing models in this admin. Read once before planning.',
		scope: 'read',
		inputSchema: { type: 'object', properties: {} },
		annotations: { readOnlyHint: true, openWorldHint: false },
		run: async () => ({ text: `${platformGuide()}\n\nPlan shape: see the plan_feature tool's input schema.` }),
	},
	{
		name: 'list_models',
		title: 'List models',
		description: 'Every model in the admin — its name, page title, route, whether it was built in the model builder (fields can be added) or defined in code (fixed), and its fields.',
		scope: 'read',
		inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Only models whose name or title contains this' } } },
		annotations: { readOnlyHint: true, openWorldHint: false },
		run: async (req, args) => {
			const q = String(args?.search || '').toLowerCase();
			const catalog = (await modelCatalog(req.app)).filter(c => !q || c.name.toLowerCase().includes(q) || c.title.toLowerCase().includes(q));
			return { text: catalogText(catalog) || 'No models match.', data: { models: catalog.map(({ fields, ...c }) => ({ ...c, fields: fields.length })) } };
		},
	},
	{
		name: 'get_model',
		title: 'Get a model',
		description: 'One model in detail: its fields, its page (table columns, filters, form sections and pages, detail tabs) and the models that link to it.',
		scope: 'read',
		inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
		annotations: { readOnlyHint: true, openWorldHint: false },
		run: async (req, args, caller) => {
			const name = String(args?.name || '').toLowerCase();
			const catalog = await modelCatalog(req.app);
			const m = catalog.find(c => c.name.toLowerCase() === name || c.title.toLowerCase() === name || c.route === name);
			if (!m) return { text: `No model named “${args?.name}”. Call list_models to see them.`, isError: true };
			const config = await effectiveConfig(req.app, m.route);
			const filters = shownFilters(req.app, m.route, config);
			const linkedBy = catalog.flatMap(c => c.fields.filter((f: any) => f.ref === m.name).map((f: any) => `${c.name}.${f.key}`));
			const data = {
				...m,
				page: {
					url: caller.page(m.route),
					table: config?.table || [],
					filters: filtersView(filters),
					tabs: (config?.viewTabs || []).map((t: any) => ({ title: t.title, related: t.related, field: t.foreignField || t.localField, ...(t.via?.route && { via: t.via.route }) })),
					linkedRelationships: config?.linkedRelationships || [],
					rowMenu: config?.route?.menu || [],
					form: config?.form || [],
					formSteps: config?.formSteps || null,
				},
				linkedBy,
			};
			return {
				text: [
					`${m.name} — “${m.title}”, /${m.route}, ${m.built ? 'built in the model builder' : 'defined in code'}`,
					'| Field | Key | Kind | Required |',
					'|---|---|---|---|',
					...m.fields.map(kindLine),
					`Table columns: ${(data.page.table || []).join(', ') || '—'}`,
					`Filters: ${filtersText(filters) || '—'}`,
					`Tabs: ${data.page.tabs.map((t: any) => t.title).join(', ') || '—'}`,
					`Row menu (⋯ on each row): ${rowMenuText(data.page.rowMenu) || '—'}`,
					formPagesText(config),
					`Linked from: ${linkedBy.join(', ') || '—'}`,
					`Linked Relationships (rules on save): ${
						(data.page.linkedRelationships || [])
							.map((r: any) => `${r.name || r.id} → via ${r.target?.via}${r.block ? ' (refuses)' : `: ${(r.set || []).map((a: any) => a.field).join(', ')}`}`)
							.join('; ') || '—'
					}`,
				].join('\n'),
				data,
			};
		},
	},
	{
		name: 'list_sidebar_categories',
		title: 'List sidebar categories',
		description: 'The sidebar categories new pages can go in.',
		scope: 'read',
		inputSchema: { type: 'object', properties: {} },
		annotations: { readOnlyHint: true, openWorldHint: false },
		run: async () => {
			const cats: any[] = await SidebarCategory.find({}, { name: 1, description: 1 }).sort({ priority: 1, name: 1 }).lean();
			return { text: cats.map(c => `- ${c.name}`).join('\n') + '\n- new (a category named after the feature)', data: { categories: cats } };
		},
	},
	{
		name: 'query_records',
		title: 'Read records',
		description:
			'Reads the records of one table page, as its admin table would show them to the key’s owner (archived rows hidden, secret fields never included). Linked records come back with their names. Filter by field: a value, a list of values, or operators {gte, lte, gt, lt, ne, in, nin}; a linked field can be filtered by the linked record’s name or code (e.g. {"industry": "Mining"}). Up to 500 records per page — ask for the next page for more. Read-only; needs the key’s “data” scope.',
		scope: 'data',
		inputSchema: {
			type: 'object',
			required: ['route'],
			properties: {
				route: { type: 'string', description: 'The page’s route, e.g. "surveyfigures" (list_models shows them)' },
				filter: { type: 'object', description: 'Field key → value, [values] or {gte, lte, gt, lt, ne, in, nin}' },
				fields: { type: 'array', items: { type: 'string' }, description: 'Only these fields (default: all readable ones)' },
				sort: { type: 'string', description: 'A field key, "-" first for descending, e.g. "-year"' },
				limit: { type: 'integer', minimum: 1, maximum: MAX_RECORDS },
				page: { type: 'integer', minimum: 1 },
			},
		},
		annotations: { readOnlyHint: true, openWorldHint: false },
		run: queryRecords,
	},
	{
		name: 'plan_feature',
		title: 'Check a feature plan',
		description:
			'Checks a feature plan — new models, changes to existing ones, links and tabs — exactly as the build will, without writing anything. Returns each step as it would be built, and any problems to fix. Walk the user through the steps one at a time before building.',
		scope: 'read',
		inputSchema: { type: 'object', required: ['feature'], properties: { feature: FEATURE_SCHEMA } },
		annotations: { readOnlyHint: true, openWorldHint: false },
		run: async (req, args) => {
			const plan = await planFeature(req, planFromAi(args?.feature));
			return { text: planText(plan), data: { ok: plan.ok, problems: planProblems(plan), plan }, isError: !plan.ok };
		},
	},
	{
		name: 'build_feature',
		title: 'Build a feature',
		description:
			'Builds a confirmed feature plan in the admin: creates the models, adds the fields to existing ones, adds the tabs and sidebar entries. All or nothing. Only call it after the user has confirmed every step.',
		scope: 'build',
		inputSchema: { type: 'object', required: ['feature'], properties: { feature: BUILD_SCHEMA } },
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		run: async (req, args, caller) => {
			try {
				const r = await buildFeature(req, planFromAi(args?.feature), { source: 'mcp', apiKey: caller.key });
				// Public APIs asked for on new models — a project's only. Created models come back in step order.
				const creates = (Array.isArray(args?.feature?.steps) ? args.feature.steps : []).filter((s: any) => s?.action !== 'update');
				const apis: string[] = [];
				for (let i = 0; i < creates.length; i++) {
					if (!creates[i]?.publicApi || !r.created[i]) continue;
					if (!caller.scope) {
						r.warnings.push(`${r.created[i].title}: the public API is for project models only`);
						continue;
					}
					const set = await setPublicApi(req, r.created[i].name, creates[i].publicApi);
					if (set.error) r.warnings.push(`${r.created[i].title}'s public API: ${set.error}`);
					else apis.push(`- Public API on: ${r.created[i].title} (${set.value.actions.join(', ')}) — /${r.created[i].route}`);
				}
				const lines = [
					`Built “${r.feature.title}”.`,
					...r.created.map(c => `- New: ${c.title} — ${caller.page(c.route)} (model: ${caller.link(`/model-builder/${c.id}`)})`),
					...r.updated.map(u => `- Changed: ${u.title} — added ${u.added.join(', ') || 'nothing'}${u.changed.length ? `; changed ${u.changed.join(', ')}` : ''}`),
					...r.tabs.map(t => `- Tab “${t.title}” on the ${t.page} page`),
					...apis,
					...r.warnings.map(w => `- Note: ${w}`),
				];
				return { text: lines.join('\n'), data: { ...r, feature: { id: String(r.feature._id), title: r.feature.title } } };
			} catch (e: any) {
				if (e instanceof BuildError) return { text: [e.message, ...(e.problems || []).map(p => `- ${p}`)].join('\n'), isError: true };
				throw e;
			}
		},
	},
	{
		name: 'update_page',
		title: 'Change a page layout',
		description:
			'Changes an existing page: its table columns, the filters above the table, the row menu (the ⋯ buttons on each row — Download PDF, Mark as paid, Add payment…, each shown only on the rows that match), create/edit form sections, the form in pages (a stepper: Basic info → Pricing → … with an optional Review page), detail-page sections, add-button title, user guidelines, Bulk upload (on/off and its options), or its Linked Relationships (rules that update the records it picks on save). Published straight away (a version is kept in the route builder). Field keys must be the model’s.',
		scope: 'build',
		inputSchema: {
			type: 'object',
			required: ['route'],
			properties: {
				route: { type: 'string', description: 'The page’s route, e.g. "leaverequests"' },
				table: { type: 'array', items: { type: 'string' }, description: 'Column keys, in order' },
				filters: {
					description: FILTERS_HELP,
					type: 'array',
					maxItems: 40,
					items: {
						anyOf: [
							{ type: 'string' },
							{
								type: 'object',
								required: ['field'],
								properties: { field: { type: 'string' }, type: { type: 'string', enum: ['has-value'] }, label: { type: 'string' }, title: { type: 'string' } },
							},
						],
					},
				},
				rowMenu: {
					description: `The table's row menu — the ⋯ buttons on each row. Replaces the whole menu, in order: read it first with get_model (page.rowMenu) and send back what should stay. Each item: { type, title, showIf?: [{field, op: is|not|in|gt|gte|lt|lte|contains|empty|filled, value}], showMatch?: "all"|"any" (default all) — the item shows only on rows that match, ...its parameters }. Types: ${ROW_MENU_HELP}. download-pdf's template is a template id or exact name from list_pdf_templates. A paid bill gets a receipt and an unpaid one an invoice: {type:"download-pdf", title:"Download receipt", template:"<receipt id>", showIf:[{field:"status", op:"is", value:"paid"}]} and {type:"download-pdf", title:"Download invoice", template:"<invoice id>", showIf:[{field:"status", op:"not", value:"paid"}]}.`,
					type: 'array',
					maxItems: 30,
					items: {
						type: 'object',
						required: ['type', 'title'],
						properties: {
							type: { type: 'string' },
							title: { type: 'string' },
							showIf: { type: 'array', items: { type: 'object', required: ['field', 'op'], properties: { field: { type: 'string' }, op: { type: 'string' }, value: {} } } },
							showMatch: { type: 'string', enum: ['all', 'any'] },
							template: { type: 'string' },
							key: { type: 'string' },
							value: {},
							keyType: { type: 'string', enum: ['string', 'number', 'data-menu'] },
							dataPath: { type: 'string' },
							href: { type: 'string' },
							path: { type: 'string' },
							body: { type: 'object' },
							route: { type: 'string' },
							presets: { type: 'array', items: { type: 'object', required: ['field'], properties: { field: { type: 'string' }, from: { type: 'string' }, value: {}, lock: { type: 'boolean' } } } },
							fields: { type: 'array', items: { type: 'string' } },
							prompt: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' }, btnText: { type: 'string' } } },
						},
					},
				},
				form: PAGE_FORM_SCHEMA,
				formSteps: {
					description:
						'The add/edit form in pages: a stepper across the top, one page of sections at a time, Next checks the page’s required fields, saved once at the end. false turns it off (the pages stay set up). Otherwise replaces the pages, in order: { review: true adds a summary of everything filled in — its own last page, or at the top of the page reviewOn names (e.g. a last page "Review & finalize": the summary, then the status), steps: [{ key?, title, description? }] } — up to 12; a key is made when missing (s1, s2…). Put sections on pages with form[].step (read get_model first: a section on no page shows on the last one). Turning pages on also makes the add form open as its own page (pages are not used in a pop-up), and Edit then opens an edit page.',
					anyOf: [
						{ type: 'boolean', enum: [false] },
						{
							type: 'object',
							required: ['steps'],
							properties: {
								review: { type: 'boolean' },
								reviewOn: { type: 'string' },
								steps: {
									type: 'array',
									maxItems: 12,
									items: { type: 'object', required: ['title'], properties: { key: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' } } },
								},
							},
						},
					],
				},
				view: (FEATURE_SCHEMA as any).properties.steps.items.properties.view,
				buttonTitle: { type: 'string' },
				guidelines: {
					description:
						'The page’s user guidelines — rules in plain words for the people using it ("A void invoice can’t be reversed"), read from the table’s ⋯ menu and the add/edit forms. Words only: they don’t enforce anything. false removes them; otherwise `items` replaces the list, `title` names it (default "User guidelines").',
					anyOf: [
						{ type: 'boolean', enum: [false] },
						{
							type: 'object',
							properties: {
								title: { type: 'string' },
								items: {
									type: 'array',
									items: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, text: { type: 'string' } } },
								},
							},
						},
					],
				},
				linkedRelationships: {
					description:
						'Linked Relationships: rules that run when a record of this page is saved and change the record it picks — "when a payment is added or edited, if markPaid is true, set its invoice’s status to paid and its paymentDate to the payment’s paymentDate". Replaces the page’s rules (false removes them all). Each rule: `id` (stable, short), `name`, `on` (create/update/delete; default create+update), `when` + `match` (conditions on this record: {field, op: is|not|in|gt|gte|lt|lte|contains|empty|filled, value}), `target.via` (a reference field of this page), `target.when` (conditions on the picked record; a condition’s value can be {ref: "this.<field>"} to compare with this record’s field — balance lt {ref: "this.amount"}), then either `set` — [{field, value} | {field, from: thisRecordField, or a field of a record it picks: "plan.price"} | {field, inc: number|thisRecordNumberField} | {field, dec: number|thisRecordNumberField} | {field, formula: "target.x + this.y" — this.<link>.<field> reads through a link, and a date field takes a date formula: "add(latest(target.expiresAt, today()), this.plan.length, this.plan.unit)"} | {field, clear: true}] on fields that can be edited on the linked page; inc/dec take `min` (the field never goes below it — the save is refused, checked again in the write so two saves at once can’t both spend it) and `message` — or `block: {message}` to refuse the save. A transfer between two accounts is two rules on the transfer page: via fromAccount {field: "balance", dec: "amount", min: 0, message: "Not enough balance"} and via toAccount {field: "balance", inc: "amount"}. `undo`: revert (default) | keep | block — what happens when the rule stops holding. `asSystem`: run even if the person can’t edit the linked page. `fromApi`: also for public-API saves. Every save is checked first and all or nothing; the publish is refused with the problems if a field or link doesn’t fit.',
					anyOf: [
						{ type: 'boolean', enum: [false] },
						{
							type: 'array',
							maxItems: 50,
							items: {
								type: 'object',
								required: ['id', 'target'],
								properties: {
									id: { type: 'string' },
									name: { type: 'string' },
									enabled: { type: 'boolean' },
									on: { type: 'array', items: { type: 'string', enum: ['create', 'update', 'delete'] } },
									when: { type: 'array', items: { type: 'object', required: ['field', 'op'], properties: { field: { type: 'string' }, op: { type: 'string' }, value: {} } } },
									match: { type: 'string', enum: ['all', 'any'] },
									target: {
										type: 'object',
										required: ['via'],
										properties: {
											via: { type: 'string' },
											when: { type: 'array', items: { type: 'object', required: ['field', 'op'], properties: { field: { type: 'string' }, op: { type: 'string' }, value: {} } } },
											match: { type: 'string', enum: ['all', 'any'] },
										},
									},
									set: {
										type: 'array',
										items: {
											type: 'object',
											required: ['field'],
											properties: { field: { type: 'string' }, value: {}, from: { type: 'string' }, formula: { type: 'string' }, inc: { anyOf: [{ type: 'number' }, { type: 'string' }] }, dec: { anyOf: [{ type: 'number' }, { type: 'string' }] }, min: { type: 'number' }, message: { type: 'string' }, clear: { type: 'boolean' } },
										},
									},
									block: { type: 'object', required: ['message'], properties: { message: { type: 'string' } } },
									undo: { type: 'string', enum: ['revert', 'keep', 'block'] },
									require: { type: 'array', items: { type: 'string' } },
									asSystem: { type: 'boolean' },
									fromApi: { type: 'boolean' },
								},
							},
						},
					],
				},
				bulkUpload: {
					description:
						'The table’s Bulk upload (Excel, CSV or JSON files, every row checked, all or nothing): false to turn it off, true to turn it on, or options — `columns` maps a file’s column names to field keys ({"rme_size_grp": "sizeBand"}); `missing` lists cell values read as empty in number, date and yes/no columns (["C", ".."]); `missingFlag` is a yes/no field ticked on rows that had one; `matchOn` lists fields that together identify a record, so a row matching an existing record (or another row) is refused; `maxRows` (up to 50000, default 2000); `title` names the menu item.',
					anyOf: [
						{ type: 'boolean' },
						{
							type: 'object',
							properties: {
								title: { type: 'string' },
								maxRows: { type: 'integer', minimum: 1, maximum: 50000 },
								columns: { type: 'object', additionalProperties: { type: 'string' } },
								missing: { type: 'array', items: { type: 'string' } },
								missingFlag: { type: 'string' },
								matchOn: { type: 'array', items: { type: 'string' } },
							},
						},
					],
				},
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: async (req, args, caller) => {
			const route = String(args?.route || '').trim();
			if (!route || !routeModel(req.app, route)) return { text: `No page at /${route}. Call list_models for routes.`, isError: true };
			if (PROTECTED_ROUTES.has(route)) return { text: `/${route} controls access and can't be changed here.`, isError: true };
			const settings = await effectiveSettings(req.app, route);
			const keys = new Set<string>([...(settings?.fields || []).map((f: any) => f.key), 'createdAt']);
			const bad: string[] = [];
			const known = (k: any) => (typeof k === 'string' && keys.has(k) ? true : (bad.push(String(k)), false));
			let upload: any;
			if (args?.bulkUpload !== undefined) {
				upload = bulkUploadOf(args.bulkUpload, known);
				if (typeof upload === 'string') return { text: upload, isError: true };
			}
			let menu: any[] | undefined;
			if (args?.rowMenu !== undefined) {
				const current = (await effectiveConfig(req.app, route))?.route?.menu || [];
				const richKeys = new Set<string>((settings?.fields || []).filter((f: any) => ['editor', 'basic-editor'].includes(f?.schema?.type)).map((f: any) => f.key));
				const r = await rowMenuOf(args.rowMenu, { route, known, isRoute: r => !!routeModel(req.app, r) && !PROTECTED_ROUTES.has(r), current, rich: k => richKeys.has(k) });
				if (r.problems) return { text: ['The row menu wasn’t saved:', ...r.problems.map(p => `- ${p}`)].join('\n'), isError: true };
				menu = r.items;
			}
			let filters: any[] | undefined;
			if (args?.filters !== undefined) {
				const model = (await modelCatalog(req.app)).find(c => c.route === route);
				const r = pageFiltersOf(args.filters, { fields: model?.fields || [], current: shownFilters(req.app, route, await effectiveConfig(req.app, route)), generated: generatedFilters(req.app, route) });
				if (r.problems) return { text: ['The filters weren’t saved:', ...r.problems.map(p => `- ${p}`)].join('\n'), isError: true };
				filters = r.items;
			}
			// Form in pages: the pages, and every section's page checked against them before anything is saved.
			let steps: Exclude<ReturnType<typeof formStepsOf>, string> | undefined;
			if (args?.formSteps !== undefined) {
				const tidied = formStepsOf(args.formSteps);
				if (typeof tidied === 'string') return { text: tidied, isError: true };
				steps = tidied;
			}
			const live = await effectiveConfig(req.app, route);
			const before: any[] = Array.isArray(live?.form) ? live.form : [];
			const placed = (s: any) => {
				const was = before.find(b => b?.sectionTitle === String(s?.sectionTitle || ''));
				const step = s?.step !== undefined ? String(s.step || '') : was?.step;
				const side = s?.side !== undefined ? s.side === true : was?.side === true;
				return { ...(step && { step }), ...(side && { side: true }) };
			};
			if (Array.isArray(args?.form) || steps) {
				const pageKeys = new Set<string>(((steps === undefined ? live?.formSteps?.steps : steps ? steps.steps : live?.formSteps?.steps) || []).map((p: any) => p?.key));
				const sections: any[] = Array.isArray(args?.form) ? args.form.map((s: any) => ({ sectionTitle: s?.sectionTitle, ...placed(s) })) : before;
				const lost = sections.filter(s => s?.step && !pageKeys.has(s.step)).map(s => `“${s.sectionTitle || 'Untitled'}” is on page “${s.step}”`);
				if (lost.length && (steps || live?.formSteps?.enabled))
					return { text: `The form wasn’t saved — no such page: ${lost.join('; ')}. Pages: ${[...pageKeys].join(', ') || 'none'}.`, isError: true };
			}
			let noGuidelines = false;
			try {
				await publishConfigPatch(
					req,
					route,
					data => {
						const next = { ...data };
						if (Array.isArray(args.table)) next.table = [...new Set(args.table.filter(known))];
						if (Array.isArray(args.form))
							next.form = args.form
								.map((s: any) => ({
									sectionTitle: String(s?.sectionTitle || ''),
									...(s?.description && { description: String(s.description) }),
									...placed(s),
									fields: (Array.isArray(s?.fields) ? s.fields : [])
										.map((row: any) => (Array.isArray(row) ? row.filter(known) : known(row) ? row : null))
										.filter((row: any) => row && (!Array.isArray(row) || row.length)),
								}))
								.filter((s: any) => s.fields.length);
						if (Array.isArray(args.view))
							next.view = args.view
								.map((s: any) => ({
									title: String(s?.title || ''),
									columns: [1, 2, 3].includes(s?.columns) ? s.columns : 2,
									fields: (Array.isArray(s?.fields) ? s.fields : []).filter(known),
								}))
								.filter((s: any) => s.fields.length);
						if (args.buttonTitle) next.route = { ...(next.route || {}), button: { ...(next.route?.button || {}), title: String(args.buttonTitle).slice(0, 60) } };
						// Only a page with a table header: guidelines alone would give it one, untitled.
						if (args?.guidelines !== undefined && next.route) {
							const { guidelines, ...rest } = next.route;
							const g = guidelinesOf(args.guidelines);
							next.route = g ? { ...rest, guidelines: g } : rest;
						} else if (args?.guidelines) noGuidelines = true;
						if (upload !== undefined) {
							const { bulkUpload, ...rest } = next.route || {};
							next.route = upload ? { ...rest, bulkUpload: upload } : rest;
						}
						if (filters) Object.assign(next, { filters, ownFilters: true });
						if (menu) next.route = { ...(next.route || {}), menu };
						if (steps === false) {
							if (next.formSteps) next.formSteps = { ...next.formSteps, enabled: false };
						} else if (steps) {
							next.formSteps = steps;
							// Pages are only used when the add form opens as its own page (D2).
							const { isModal: _modal, ...button } = next.route?.button || { title: 'Add' };
							next.route = { ...(next.route || {}), button: { ...button, path: button.path || `/${route}/create` } };
						}
						// Checked like a builder publish (configDraftSchema + linkedCheck): a field or link that doesn't fit refuses it.
						if (args?.linkedRelationships === false || (Array.isArray(args?.linkedRelationships) && !args.linkedRelationships.length)) delete next.linkedRelationships;
						else if (Array.isArray(args?.linkedRelationships)) next.linkedRelationships = args.linkedRelationships;
						return next;
					},
					'Changed by an AI client over MCP'
				);
			} catch (e: any) {
				return { text: e?.message || 'Could not change the page', isError: true };
			}
			return {
				text: `Updated /${route}: ${caller.page(route)}${filters ? `\nFilters: ${filtersText(filters) || 'none'}` : ''}${menu ? `\nRow menu: ${rowMenuText(menu) || 'empty'}` : ''}${
					steps ? `\nForm in ${steps.steps.length} pages: ${steps.steps.map(p => `${p.title} [${p.key}]`).join(' → ')}${steps.review ? ' → Review' : ''}` : steps === false ? '\nForm pages: off' : ''
				}${bad.length ? `\nSkipped unknown keys: ${[...new Set(bad)].join(', ')}` : ''}${
					noGuidelines ? '\nGuidelines not saved: this page has no table header to show them from.' : ''
				}`,
			};
		},
	},
	{
		name: 'get_dashboard',
		title: 'Read the dashboard',
		description: 'The home page’s widgets as saved in the dashboard builder (none saved: the default dashboard). Read it before update_dashboard.',
		scope: 'read',
		inputSchema: { type: 'object', properties: {} },
		annotations: { readOnlyHint: true, openWorldHint: false },
		run: async () => {
			const doc: any = await DashboardConfig.findOne({ key: 'default' }).lean();
			const widgets = doc?.widgets || [];
			return {
				text: widgets.length
					? `${widgets.length} widget(s):\n${JSON.stringify(widgets, null, 1)}`
					: 'No dashboard saved yet — update_dashboard makes one.',
				data: { widgets, saved: !!doc },
			};
		},
	},
	{
		name: 'update_dashboard',
		title: 'Change the dashboard',
		description:
			'Saves the home page’s widgets (the dashboard builder). Each widget reads one model (`route`, from list_models) under the viewer’s own permissions: "stat" a single number (count, or sum/avg of a number `field`, over a `range`, optionally compared with the period before); "chart" over time (group "time", `interval`) or broken down by a field (group "field", `by`: an options or linked field); "recent" the latest records with up to 6 `columns`. `mode` "replace" (default) saves exactly `widgets` — call get_dashboard first to keep what’s there — "append" adds them after the current ones. Show the user the plan first.',
		scope: 'build',
		inputSchema: {
			type: 'object',
			required: ['widgets'],
			properties: {
				mode: { type: 'string', enum: ['replace', 'append'] },
				widgets: {
					type: 'array',
					maxItems: 40,
					items: {
						type: 'object',
						required: ['type', 'route'],
						properties: {
							type: { type: 'string', enum: ['stat', 'chart', 'recent'] },
							route: { type: 'string', description: 'The model’s route' },
							title: { type: 'string' },
							size: { type: 'string', enum: ['sm', 'md', 'lg', 'xl', 'full'], description: 'Width: sm a quarter … full the whole row' },
							metric: { type: 'string', enum: ['count', 'sum', 'avg'] },
							field: { type: 'string', description: 'The number field for sum/avg' },
							range: { type: 'string', enum: ['all', 'today', '7d', '30d', '90d', 'month', '12m', 'year'] },
							dateField: { type: 'string', description: 'The date the range applies to (default createdAt)' },
							compare: { type: 'boolean', description: 'stat: show the change from the period before' },
							prefix: { type: 'string', description: 'e.g. "$"' },
							suffix: { type: 'string' },
							group: { type: 'string', enum: ['time', 'field'] },
							chart: { type: 'string', enum: ['bar', 'line', 'donut'] },
							interval: { type: 'string', enum: ['day', 'week', 'month'] },
							by: { type: 'string', description: 'chart by field: the field to break down by' },
							limit: { type: 'integer', description: 'chart by field: bars (2–12); recent: rows (1–20)' },
							columns: { type: 'array', items: { type: 'string' }, description: 'recent: field keys to show' },
							sort: { type: 'string', description: 'recent: e.g. "-createdAt"' },
							filters: {
								type: 'array',
								items: {
									type: 'object',
									required: ['field', 'value'],
									properties: { field: { type: 'string' }, op: { type: 'string', enum: ['eq', 'ne', 'in'] }, value: {} },
								},
							},
						},
					},
				},
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: async (req, args, caller) => {
			const incoming = Array.isArray(args?.widgets) ? args.widgets : null;
			if (!incoming) return { text: 'Send the widgets as a list.', isError: true };
			const current: any = await DashboardConfig.findOne({ key: 'default' }).lean();
			const list = args?.mode === 'append' ? [...(current?.widgets || []), ...incoming] : incoming;
			if (list.length > 40) return { text: 'A dashboard holds up to 40 widgets.', isError: true };

			const problems: string[] = [];
			const widgets: any[] = [];
			const fieldsOf = new Map<string, Set<string>>();
			for (let i = 0; i < list.length; i++) {
				const { widget, error } = normalizeWidget(list[i], i);
				if (error) {
					problems.push(error);
					continue;
				}
				// The model and the fields it names must be this panel's — the builder's form only offers those.
				if (!fieldsOf.has(widget.route)) {
					if (!routeModel(req.app, widget.route)) {
						problems.push(`Widget ${i + 1}: no model at /${widget.route} — call list_models for routes`);
						continue;
					}
					const settings = await effectiveSettings(req.app, widget.route);
					fieldsOf.set(widget.route, new Set([...(settings?.fields || []).map((f: any) => f.key), '_id', 'code', 'createdAt', 'updatedAt']));
				}
				const keys = fieldsOf.get(widget.route)!;
				const named = [widget.field, widget.by, widget.dateField, ...(widget.columns || []), ...(widget.filters || []).map((f: any) => f.field)]
					.concat(widget.sort ? [String(widget.sort).replace(/^-/, '')] : [])
					.filter(Boolean);
				const unknown = [...new Set(named.filter((k: string) => !keys.has(k.split('.')[0])))];
				if (unknown.length) problems.push(`Widget ${i + 1} (/${widget.route}): unknown field ${unknown.join(', ')}`);
				else widgets.push(widget);
			}
			if (problems.length) return { text: `Nothing saved:\n- ${problems.join('\n- ')}`, isError: true };

			const seen = new Set<string>();
			widgets.forEach((w, i) => {
				if (seen.has(w.id)) w.id = `${w.id}-${i}`;
				seen.add(w.id);
			});
			await DashboardConfig.findOneAndUpdate({ key: 'default' }, { $set: { widgets, updatedBy: caller.user._id } }, { upsert: true });
			return { text: `Saved the dashboard: ${widgets.length} widget(s). ${caller.link('/')}`, data: { widgets } };
		},
	},
	...WEBSITE_TOOLS,
	...SITE_BUILDER_TOOLS,
	...PDF_TEMPLATE_TOOLS,
	...API_ENDPOINT_TOOLS,
	...AUTOMATION_TOOLS,
	...EMAIL_DESIGN_TOOLS,
	...COMPONENT_TOOLS,
	...CONTENT_TOOLS,
	...STORE_TOOLS,
	...SEARCH_TOOLS,
	...REPORT_TOOLS,
	...PLATFORM_TOOLS,
];

/**
 * What a commerce panel store login's AI may use (docs/commerce-panel CP-07): the store's records — read, add,
 * stock, deliveries, buyer checks, search insights, media — and the list of its models to know their routes.
 * Nothing that builds or changes models, pages, automations, endpoints, email designs or the site. Every one
 * checks the record route's own permission against the store admin's fixed keys.
 */
export const PANEL_TOOLS = new Set([
	'list_models',
	'query_records',
	'create_records',
	'upload_media',
	'get_entry',
	'publish_entry',
	'store_stock',
	'set_stock',
	'sync_variants',
	'list_deliveries',
	'send_to_courier',
	'refresh_delivery',
	'check_buyer',
	'search_insights',
	'try_search',
	'save_search_suggestion',
	'enrich_products',
	// Reports and, for a super admin, the project's panel roles and users (docs/panel-users RP-04, PU-05).
	'list_reports',
	'run_report',
	'list_panel_access',
	'save_panel_role',
	'save_panel_user',
]);

/** A panel user of any other project (docs/panel-users PU-05): its records, its reports and — a super admin — its panel users. */
const APP_PANEL_INSTRUCTIONS = `This server works on the user's records in their organization's panel: the tables (models) their role can open, and its reports. It can't build or change models, pages, automations or settings — say so if asked, and point to the project's developers.
Call list_models first to see the tables (their routes and fields), then query_records to read them, list_reports / run_report for reports. Before adding or changing anything (create_records), show the user what you will write and wait for their go-ahead.`;

const PANEL_INSTRUCTIONS = `This server runs the user's store in MINT Commerce: its orders, products, stock, customers, deliveries and media. It can't build or change models, pages, automations or settings — say so if asked, and point to the store's owner.
Call list_models first to see the store's tables (their routes and fields), then query_records to read them. Before adding or changing anything (create_records, set_stock, send_to_courier, publish_entry), show the user what you will write and wait for their go-ahead.`;

/** Whether a tool is offered to this caller: some only make sense in a project, a website project or a store. */
const available = (t: ToolDef, caller: Caller) =>
	(!caller.panel || PANEL_TOOLS.has(t.name)) &&
	(!t.only || (t.only === 'admin' ? !caller.project && !caller.scope : t.only === 'project' ? !!caller.project : t.only === 'site' ? ['website', 'ecommerce'].includes(caller.project?.type as string) : caller.project?.type === t.only));

/* ------------------------------------------------------------ JSON-RPC */

type Authenticate = (req: Request) => Promise<Caller | { error: string }>;

/** The MCP endpoint over one way of authenticating: the admins' (/mcp) or tenant projects' (/tenant/mcp). */
export const makeMcpRouter = (authenticateWith: Authenticate) =>
	createMcpRouter<Caller>({
		info: SERVER_INFO,
		instructions: caller =>
			caller.panel
				? (caller.project?.type === 'ecommerce' ? PANEL_INSTRUCTIONS + STORE_INSTRUCTIONS + SEARCH_INSTRUCTIONS : APP_PANEL_INSTRUCTIONS) + REPORT_INSTRUCTIONS
				: (caller.project?.type === 'website' ? INSTRUCTIONS + SITE_BUILDER_INSTRUCTIONS + WEBSITE_INSTRUCTIONS : INSTRUCTIONS) + (caller.project ? API_ENDPOINT_INSTRUCTIONS + AUTOMATION_INSTRUCTIONS + EMAIL_DESIGN_INSTRUCTIONS + CONTENT_INSTRUCTIONS + REPORT_INSTRUCTIONS : PLATFORM_INSTRUCTIONS) +
			(caller.project?.type === 'ecommerce' ? STORE_INSTRUCTIONS + SEARCH_INSTRUCTIONS : ''),
		// Website projects: "Build my site" and "Add a list" in the AI client's prompt menu (SB-12).
		prompts: caller => (caller.project?.type === 'website' ? SITE_PROMPTS(caller.project) : []),
		tools: caller => TOOLS.filter(t => available(t, caller)),
		listed: (tool, caller) => caller.panel || !!caller.key.scopes?.includes((tool as ToolDef).scope),
		// A store login's tools each check the record route against its fixed keys (PANEL_TOOLS).
		denied: (tool, caller) => (caller.panel ? (PANEL_TOOLS.has(tool.name) ? null : 'A panel login can’t use this tool') : can(caller, (tool as ToolDef).scope, tool as ToolDef)),
		authenticate: authenticateWith,
		// The builder resolves models against the admin API's routes, which it reads off the app.
		prepare: (req, caller) => {
			req.user = caller.user;
			req.permissions = caller.permissions;
		},
		// A tenant key works inside its project only: every query the tools make is scoped.
		around: (caller, fn) => (caller.scope ? runInScope(caller.scope, fn) : fn()),
		beforeCall: async req => {
			await syncDynamicModels({ app: req.app });
		},
		logLine: (tool, caller, out) => `MCP ${tool.name} by key ${caller.key.prefix}… (${caller.user.email || caller.user._id})${out.isError ? ' — refused' : ''}`,
	});

export type { Caller, ToolDef };
export { hashKey };

export default makeMcpRouter(authenticate);
