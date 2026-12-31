import express from 'express';
import { seoPanelGuard, seoSidebar, isSeoProject } from '../library/functions/seoPanel.function.js';
import { accountingPanelGuard, accountingNav, isAccountingProject } from '../library/functions/accountingPanel.function.js';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { tenantProtect } from '../middleware/tenant/protect.tenant.middleware.js';
import { grants, projectPermissions, projectRoleOf, tenantPermissions } from '../library/functions/tenantPermissions.function.js';
import OrganizationRole from '../library/models/tenancy/organizationRole.model.js';
import peopleRouter from './people.router.js';
import { runInScope } from '../library/functions/tenantScope.function.js';
import { canOpenProject, publicProject, isId, projectPeople } from '../library/functions/tenancy.function.js';
import { bySlug } from '../library/functions/spaces.function.js';
import { ensureProjectKey } from '../library/functions/projectKey.function.js';
import { makeBuilderRouter } from '../library/controllers/builder/_index.js';
import { makeDashboardRouter } from '../library/controllers/dashboard/_index.js';
import { makePdfTemplatesRouter } from '../library/controllers/pdfTemplates/_index.js';
import { buildSidebar } from '../library/controllers/config/getAdminSidebar.controller.js';
import { marketingNav, tenantContent, tenantLead, tenantNav } from '../library/functions/tenantNav.function.js';
import ModelDefinition from '../library/models/builder/modelDefinition.model.js';
import contentRouter from './content.router.js';
import { dynamicModelsDispatcher } from '../library/functions/dynamicModels.function.js';
import { ensureSeoModel } from '../library/siteBuilder/kit.js';
import defineRoutes from '../routes-admin/common/router.js';
import SidebarCategory from '../library/models/sidebarcategories/model.js';
import SidebarItem from '../library/models/sidebaritems/model.js';
import {
	sidebarCategorySettings,
	sidebarCategoryConfig,
	sidebarItemSettings,
	sidebarItemConfig,
	adminFileSettings,
	adminFileConfig,
} from '../library/models/_index.js';
import AdminFile from '../library/models/admin-file/model.js';
import ProjectCustomer from '../library/models/tenancy/projectCustomer.model.js';
import analyticsRouter from './analytics.router.js';
import siteRouter from './site.router.js';
import seoSetupRouter from './seoSetup.router.js';
import historyRouter from './history.router.js';
import commentsRouter from './comments.router.js';
import automationsRouter from './automations.router.js';
import apiBuilderRouter from './apiBuilder.router.js';
import webhooksRouter, { overviewRouter } from './webhooks.router.js';
import widgetsRouter from './widgets.router.js';
import marketingRouter from './marketing.router.js';
import { MarketingSettings } from '../library/models/tenancy/marketing.model.js';
import paymentsRouter from './payments.router.js';
import commerceRouter from './commerce.router.js';
import chatbotRouter from './chatbot.router.js';
import hadesProjectRouter from './hadesProject.router.js';
import { booksSetupRouter } from '../library/functions/accounting/install.js';
import { accountingDashboardRouter } from '../library/functions/accounting/dashboard.js';
import { accountStatementRouter } from '../library/functions/accounting/statement.js';
import { quotationPdfRouter } from '../library/functions/accounting/quotationPdf.js';
import { accountingReportsRouter } from '../library/functions/accounting/reports.js';
import CommerceSettings from '../library/models/tenancy/commerceSettings.model.js';
import { commerceGuard } from '../library/functions/commerce/locks.js';
import mailAccountsRouter from './mailAccounts.router.js';
import panelAdminsRouter from './panelAdmins.router.js';
import panelRolesRouter from './panelRoles.router.js';
import reportsRouter from './reports.router.js';
import mailDesignsRouter from './mailDesigns.router.js';
import templatesRouter from './templates.router.js';
import siteBuilderRouter from './siteBuilder.router.js';
import siteContentsRouter from './siteContents.router.js';
import projectCustomerSettings, { projectCustomerConfig } from '../library/models/tenancy/projectCustomer.settings.js';
import { uploadRoute, mediaRoute } from '../routes-admin/index.js';
import deleteMedia from '../routes-admin/file/deleteMedia.controller.js';
import { customQuery } from '../middleware/index.js';
import { tenantNavSearch } from '../library/controllers/search/navSearch.controller.js';

/**
 * /tenant/api/p/:projectId — everything inside one project (docs/multi-tenancy WO-09).
 *
 * Signed in (tenantProtect), the project must belong to the token's
 * organization and be one the member can open (WO-22), and the rest of the request runs in the project's scope
 * (tenantScope): every builder collection query only sees this project's
 * documents and every insert carries its ids. The paths mirror the admin
 * API's, so the admin app's library components work unchanged:
 *
 *   /comments                     comments and @mentions on a record (WO-49)   view-<route>
 *   /project-key                  the project key for the public API (docs/api-builder D14)   any member
 *   /search?q=                    the navbar search: records of pages with search on (WO-54)   view-<route>
 *   /automations                  the project's automations (docs/automations)   build
 *   /people                       who opens the project; invite people into it (WO-47)   invite-to-projects / manage-members
 *   /builder/*                    models, features, route builder, MCP keys    build / manage-api-keys
 *   /sidebar/:platform/:type      the project's sidebar, filtered by role
 *   /sidebarcategories, /sidebaritems   the sidebar builder's CRUD            build
 *   /dashboard                    the dashboard builder                       read; build to change
 *   /pdf-templates                PDF templates (docs/pdf-templates)          read; build to change
 *   /upload, /media, /files       uploads and the media manager over the project's own files —
 *                                 or the organization's shared library (mediaScope, WO-23)
 *                                 (the admin routers, with dual guards — middleware/tenant/dual)
 *   /webhooks, /api-overview      outgoing webhooks; an API project's dashboard (docs/templates T-09)   build; read
 *   /api-builder                  the public API's endpoints and server keys (docs/api-builder)   build
 *   /commerce                     an e-commerce project's store (docs/ecommerce)   any member reads; manage-projects changes
 *   /panel-admins, /panel-users   the project's panel logins (docs/panel-users; docs/commerce-panel)   manage-projects / invite-to-projects, or a panel super admin
 *   /panel-roles                  what panel users may do (docs/panel-users PU-01)                     the same
 *   /saved-reports                reports: Build makes them, viewers run and download them (docs/panel-users RP-01)
 *   /marketing                    the Marketing widget (docs/marketing/EMAIL_SMS.md)   marketing:view|write|send
 *   /widgets, /templates          site widgets (docs/widgets); start from a published template (T-14)   build
 *   /site-builder                 a website's builder pages, design, publish (docs/site-builder)   read; build to change
 *   /<route>                      the project's built models                  view-/create-/edit-/delete-<route>
 */
const router = express.Router({ mergeParams: true });

router.use(tenantProtect);

// The project, in this organization, active — by id, or by its publicSlug
// (the tenant panel's addresses are /<publicSlug>/<page>, D18).
router.use(async (req: any, res: any, next: any) => {
	try {
		const id = String(req.params.projectId || '');
		const which = isId(id) ? { _id: id } : /^[a-z0-9][a-z0-9-]*$/.test(id) ? bySlug(id) : null; // an old address too (docs/spaces SP-07)
		const project: any = which ? await TenantProject.findOne({ ...which, organization: req.organization._id }).lean() : null;
		if (!project || !canOpenProject(req.member, req.permissions, project._id)) return res.status(404).json({ message: 'Project not found' });
		if (project.isActive === false && req.method !== 'GET')
			return res.status(400).json({ message: 'This project is archived — restore it to make changes.' });
		req.project = project;
		// Their role in this project, if they were invited to it (WO-47).
		const roleId = projectRoleOf(req.member, project._id);
		if (roleId) {
			const role: any = await OrganizationRole.findOne({ _id: roleId, organization: req.organization._id }).lean();
			req.permissions = projectPermissions(req.member, req.permissions, role);
		}
		runInScope({ organization: req.organization._id, project: project._id }, () => next());
	} catch (e) {
		next(e);
	}
});

// An SEO project's logins (docs/seo-panel): only the SEO panel's paths, and only setup until the site is live.
router.use(seoPanelGuard);
// An accounting project's logins (docs/accounting D7): the books, never the project owner's builder tools.
router.use(accountingPanelGuard);

router.get('/', (req: any, res: any) => res.status(200).json(publicProject(req.project)));

// The project key — it names the project on the public API (docs/api-builder D14). Anyone in the project
// reads it (the widget and analytics snippets carry it); Build makes a new one (api-builder POST /project-key).
router.get('/project-key', async (req: any, res: any, next: any) => {
	try {
		res.status(200).json({ apiKey: await ensureProjectKey(req.project) });
	} catch (e) {
		next(e);
	}
});

// Who works in the project, and inviting people into it (WO-47).
// A commerce panel's store login (docs/commerce-panel) doesn't see the organization's people.
const notPanel = (req: any, res: any, next: any) => (req.panelAdmin ? res.status(403).json({ message: 'Not allowed' }) : next());
router.use('/people', notPanel, peopleRouter);

const build = [tenantPermissions(['build'])];

router.use(
	'/builder',
	makeBuilderRouter({
		view: build,
		edit: build,
		keys: [tenantPermissions(['manage-api-keys'])],
		tenant: true,
	})
);

router.use('/dashboard', makeDashboardRouter({ read: [], edit: build }));
// PDF templates (docs/pdf-templates): anyone in the project reads them; building changes them.
router.use('/pdf-templates', makePdfTemplatesRouter({ read: [], edit: [tenantPermissions(['build', 'manage-pdf'])] }));

// The project's own sections, then the tenant panel's fixed ones (tenantNav).
// Only 'server' — the other types are the admin panel's built-in navigation.
router.get('/sidebar/:platform/:type', async (req: any, res: any) => {
	if (req.params.type !== 'server') return res.status(404).json({ message: 'Not found' });
	try {
		// The SEO panel's own fixed sidebar: Setup until the site is live (docs/seo-panel D4).
		if (req.panelAdmin && isSeoProject(req.project)) return res.status(200).json(await seoSidebar(req.permissions || []));
		// The accounting panel's DiziCashier-shaped sidebar (docs/accounting D9).
		if (req.panelAdmin && isAccountingProject(req.project)) return res.status(200).json(accountingNav(req.permissions || []));
		const items = await buildSidebar(req.permissions || [], (permissions, key) => grants(permissions, [key]));
		// The tenant panel serves project tables under /t/<route> (admin panel.ts pagePath).
		const project = items.map(i => (i.href === '/' ? i : { ...i, href: `/t${i.href}` }));
		// An API project leads with its API, straight after the dashboard (T-09).
		const [home, ...own] = project;
		const store = req.project.type === 'ecommerce' ? await CommerceSettings.findOne({}, { status: 1, features: 1 }).lean() : null;
		const lead = tenantLead(req.permissions || [], req.project.type, store as any);
		const hasContent = req.project.type === 'website' || !!(await ModelDefinition.exists({ route: 'web-contents', active: { $ne: false } })) || !!(await ModelDefinition.exists({ active: { $ne: false }, $or: [{ draftAndPublish: true }, { kind: 'single' }] }));
		// Only once the Marketing widget is set up and on (docs/marketing/EMAIL_SMS.md E1).
		const on: any = !req.panelAdmin && (await MarketingSettings.findOne({ status: 'on' }, { channels: 1 }).lean());
		const marketing = on ? marketingNav(req.permissions || [], !!on.channels?.email) : [];
		return res.status(200).json([home, ...lead, ...tenantContent(hasContent), ...own, ...marketing, ...tenantNav(req.permissions || [], { inProject: true, projectType: req.project.type, guest: !!req.member?.guest, panel: !!req.panelAdmin })]);
	} catch (e: any) {
		console.error('tenant sidebar:', e?.message);
		return res.status(500).json({ message: 'Something went wrong' });
	}
});

// The sidebar builder: building is what edits the project's sidebar.
const auth = { protect: (_req: any, _res: any, next: any) => next(), hasPermission: () => tenantPermissions(['build']) };
router.use(
	'/sidebarcategories',
	defineRoutes({ Model: SidebarCategory, settings: sidebarCategorySettings, permission: 'sidebarcategories', frontendConfig: sidebarCategoryConfig, auth })
);
router.use(
	'/sidebaritems',
	defineRoutes({ Model: SidebarItem, settings: sidebarItemSettings, permission: 'sidebaritems', frontendConfig: sidebarItemConfig, auth })
);

// Files: the same routers as the super admin's, confined to the project's
// files by the scope (File and Folder are tenantScoped). Creating File records
// directly isn't needed — uploads make them.
// A project on the organization's shared library (mediaScope 'organization',
// WO-23) works on the files with no project: `{ organization, project: null }`.
const mediaLibrary = (req: any, _res: any, next: any) =>
	req.project.mediaScope === 'organization' ? runInScope({ organization: req.organization._id }, () => next()) : next();

router.use('/upload', mediaLibrary, uploadRoute);
router.use('/media', mediaLibrary, mediaRoute);
router.post('/files', (_req: any, res: any) => res.status(405).json({ message: 'Upload files instead' }));
router.use(
	'/files',
	mediaLibrary,
	defineRoutes({
		Model: AdminFile,
		settings: adminFileSettings,
		permission: 'files',
		route: 'files',
		frontendConfig: adminFileConfig,
		injectMiddleware: { getAll: [customQuery({ query: { trashedAt: null } })] },
		replaceController: { delete: deleteMedia(AdminFile) },
		auth: { protect: (_req: any, _res: any, next: any) => next(), hasPermission: tenantPermissions },
	})
);

// The project's customers — people signed up through its public API or login
// widget (routes-public). Created by signing up, never here.
router.post('/customers', (_req: any, res: any) => res.status(405).json({ message: 'Customers sign up through your site' }));
router.use(
	'/customers',
	defineRoutes({
		Model: ProjectCustomer,
		settings: projectCustomerSettings,
		permission: 'customers',
		route: 'customers',
		frontendConfig: projectCustomerConfig,
		// Accounts the project's own customer model holds are listed there, not here (docs/widgets W-24).
		injectMiddleware: { getAll: [customQuery({ query: { holder: { $ne: 'model' } } })] },
		// Customers are records like any other (WO-21): view-/edit-/delete-customers.
		auth: { protect: (_req: any, _res: any, next: any) => next(), hasPermission: tenantPermissions },
	})
);

// The site builder (docs/site-builder): pages, design, publish, releases.
router.use('/site-builder', siteBuilderRouter);
// The website's contents, typed and by page (docs/cms D1, CMS-06).
router.use('/site-contents', siteContentsRouter);
// The content manager's home (docs/cms CMS-07).
router.use('/content', contentRouter);
// A website project's analytics (events from /public/track.js).
router.use('/analytics', analyticsRouter);
// Mint SEO's setup wizard (docs/seo-panel SP-05).
router.use('/seo-setup', seoSetupRouter);
// …and its setup: tags, code, SEO, redirects, headers, domains (WO-34).
router.use('/', siteRouter);
// What happened in the project: records, models, the public API, the site setup (WO-36).
router.use('/history', historyRouter);
// Comments and @mentions on a record (WO-49).
router.use('/comments', commentsRouter);
// The navbar search's records: pages with search on, through their own list rules (WO-54).
router.get('/search', tenantNavSearch);
// When a record is created, changed or deleted: notify, email, webhook, update, create (docs/automations).
router.use('/automations', automationsRouter);
// Outgoing webhooks, and what an API project's dashboard shows (docs/templates T-09).
router.use('/webhooks', webhooksRouter);
// Site widgets (docs/widgets W-03): any project with a public API.
router.use('/widgets', widgetsRouter);
// The Marketing widget: SMS campaigns, contacts, groups (docs/marketing/EMAIL_SMS.md). Tenant panel only until ES-20.
router.use('/marketing', notPanel, marketingRouter);
// Payments (docs/widgets W-06): merchant accounts and what checkout took.
router.use('/payments', paymentsRouter);
// An e-commerce project's store: settings, setup, POS, orders, returns (docs/ecommerce).
router.use('/commerce', commerceRouter);
// The project's AI chatbot (docs/chatbot): settings, knowledge, demo chat — locked until the super admin turns it on.
router.use('/chatbot', notPanel, chatbotRouter);
// The Hades panel's own calls: setup state, step 1's business and reading its website (docs/hades-panel D5, HD-04).
router.use('/hades', notPanel, hadesProjectRouter);
// An accounting project's books: whether they're set up, and trying again (docs/accounting AC-02).
router.use('/accounting/books', booksSetupRouter());
// Its dashboard: DiziCashier's cards and charts, and each login's choice of them (docs/accounting AC-06).
router.use('/accounting/dashboard', accountingDashboardRouter());
// One account's journal lines with the running balance (docs/accounting AC-12).
router.use('/accounting/statement', accountStatementRouter());
// A quotation as a PDF, with or without prices (docs/accounting AC-08).
router.use('/accounting/quotations', quotationPdfRouter());
// Its reports: DiziCashier's report dashboard and each report's filters → Generate → table (docs/accounting AC-16).
router.use('/accounting/reports', accountingReportsRouter());
// Its email accounts — SMTP, test, default (docs/messaging M-14).
router.use('/mail-accounts', mailAccountsRouter);
// Its store logins for the commerce panel (docs/commerce-panel CP-01).
router.use('/panel-admins', panelAdminsRouter);
// Every project's panel users and their roles (docs/panel-users), and its reports (RP-01).
router.use('/panel-users', panelAdminsRouter);
router.use('/panel-roles', panelRolesRouter);
router.use('/saved-reports', reportsRouter);
// How its emails look — plain or designed, header, colours, footer (docs/messaging M-03a).
router.use('/mail-designs', mailDesignsRouter);

router.use('/templates', templatesRouter);
router.use('/api-overview', overviewRouter);
// The public API as endpoints: generate, rules, fields, server keys (docs/api-builder).
router.use('/api-builder', apiBuilderRouter);

// Who a restricted model's records can be shared with (per-record access, D19):
// the organization's members who can open this project. Shaped like a list
// endpoint, as the record pickers read it — the tenant's /access-users.
router.get('/access-users', notPanel, async (req: any, res: any) => {
	try {
		const doc = await projectPeople({ search: String(req.query.search || '').trim().slice(0, 100) });
		return res.status(200).json({ doc, totalDocs: doc.length, docsInPage: doc.length, totalPages: 1, page: 1 });
	} catch (e: any) {
		return res.status(500).json({ message: e.message });
	}
});
router.get('/access-users/:id', notPanel, async (req: any, res: any) => {
	try {
		const [doc] = isId(req.params.id) ? await projectPeople({ id: req.params.id }) : [];
		return doc ? res.status(200).json(doc) : res.status(404).json({ message: 'Not found' });
	} catch (e: any) {
		return res.status(500).json({ message: e.message });
	}
});

// A website's SEO page (SB-32): a project made before the SEO editor gets it
// the first time the page is asked for — not only when its site opens in the
// builder — so the form it answers with is already the editor. Once per project
// per server; parallel first requests wait on the same upgrade.
const seoUpgrades = new Map<string, Promise<void>>();
router.use((req: any, res: any, next: any) => {
	if (!['website', 'ecommerce'].includes(req.project?.type) || !/^\/seo(\/|$)/.test(req.path)) return next();
	const key = String(req.project._id);
	if (!seoUpgrades.has(key))
		seoUpgrades.set(
			key,
			ensureSeoModel(req).catch((e: any) => {
				seoUpgrades.delete(key);
				console.error('seo model:', e?.message);
			})
		);
	seoUpgrades.get(key)!.then(() => next(), next);
});

// A store's models (docs/ecommerce EC5): plain saves never write its stock and money.
router.use(commerceGuard);
// The project's built models, last: anything not answered above.
router.use(dynamicModelsDispatcher);

export default router;
