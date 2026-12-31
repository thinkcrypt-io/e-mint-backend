import { SidebarItemType } from '../controllers/config/getAdminSidebar.controller.js';
import { grants } from './tenantPermissions.function.js';
import { may } from './marketing/common.js';
import { emailReady } from './marketing/mail.js';

/**
 * The tenant panel's fixed sidebar sections (docs/multi-tenancy WO-14/15),
 * appended after the project's own sections: the media library, the
 * project's audience, building it (for roles with `build`) and the organization. Each entry only for the roles
 * that can use it. Icons are Lucide names.
 */
const section = (title: string, icon: string, items: Omit<SidebarItemType, 'path'>[]): SidebarItemType[] =>
	items.map((item, i) => ({
		...item,
		path: item.href.replace(/^\//, '').replace(/\//g, '-') || 'home',
		...(i === 0 && { startOfSection: true, sectionTitle: title, sectionIcon: icon }),
	}));

/** Drop-in pieces for the tenant's own site or app (docs/widgets): a website keeps it under Site, the rest here. */
const widgetsItem = (can: (key: string) => boolean) => [
	...(can('build') ? [{ title: 'Widgets', href: '/widgets', icon: 'blocks' }] : []),
	// The site's merchant accounts and what checkout took (docs/widgets W-06/W-07).
	...(can('manage-projects') ? [{ title: 'Payments', href: '/site-payments', icon: 'credit-card' }] : []),
];

/**
 * The public API's pages (docs/api-builder D11): its overview, endpoints, server keys and reference, the
 * customers who sign in to it, webhooks — and, outside a website, the widgets built on it.
 */
const apiItems = (can: (key: string) => boolean, withWidgets = true) => [
	...(can('build')
		? [
				{ title: 'Overview', href: '/public-api', icon: 'plug-zap' },
				{ title: 'Endpoints', href: '/public-api/endpoints', icon: 'route' },
				{ title: 'Keys', href: '/public-api/keys', icon: 'key-round' },
				{ title: 'Logs', href: '/public-api/logs', icon: 'scroll-text' },
				{ title: 'Reference', href: '/public-api/reference', icon: 'book-open' },
		  ]
		: []),
	...(can('view-customers') ? [{ title: 'Customers', href: '/t/customers', icon: 'user-round' }] : []),
	...(can('build') ? [{ title: 'Webhooks', href: '/webhooks', icon: 'send' }] : []),
	...(withWidgets ? widgetsItem(can) : []),
];

/**
 * What goes straight after the Dashboard, before the project's own sections:
 * an API project's API (docs/templates T-09, TD2) — it's what the project is.
 */
export const tenantLead = (permissions: string[], projectType?: string, store?: { status?: string; features?: string[] } | null): SidebarItemType[] => {
	const can = (key: string) => grants(permissions, [key]);
	if (projectType === 'api') return section('API', 'plug-zap', apiItems(can));
	// An e-commerce project's store (docs/ecommerce): its setup until it's built, then the till and its orders.
	if (projectType === 'ecommerce') {
		if (store?.status !== 'ready')
			return can('manage-projects') ? section('Store', 'store', [{ title: 'Set up your store', href: '/store/setup', icon: 'wand-sparkles' }]) : [];
		return [
			...section('Store', 'store', [
				...(can('records:create') ? [{ title: 'POS', href: '/store/pos', icon: 'scan-barcode' }] : []),
				...(can('records:view') ? [{ title: 'Orders', href: '/store/orders', icon: 'receipt' }] : []),
				...(can('records:view') ? [{ title: 'Website orders', href: '/store/website-orders', icon: 'globe' }] : []),
				...(can('records:view') ? [{ title: 'Returns', href: '/store/returns', icon: 'undo-2' }] : []),
				// What shoppers search for on the website, and what to fix (docs/search SI-14).
				...(can('records:view') ? [{ title: 'Search insights', href: '/store/search', icon: 'text-search' }] : []),
				...(can('records:view') ? [{ title: 'Search rules', href: '/store/search/rules', icon: 'list-ordered' }] : []),
				...(can('records:view') ? [{ title: 'Try search', href: '/store/search/try', icon: 'flask-conical' }] : []),
				...(can('records:edit') ? [{ title: 'Add stock', href: '/store/stock/add', icon: 'package-plus' }] : []),
				// Parcels sent to couriers (docs/couriers CR-07), while the store delivers.
				...(can('records:view') && store?.features?.includes('delivery') ? [{ title: 'Deliveries', href: '/store/deliveries', icon: 'package-check' }] : []),
				// Any phone's delivery record (docs/couriers CR-23).
				...(can('records:view') && store?.features?.includes('delivery') ? [{ title: 'Check a buyer', href: '/store/buyer-check', icon: 'shield-check' }] : []),
			]),
			// Each kind of setting is an item of its own (the wizard's answers, a page each).
			// A commerce panel's store admin too (docs/commerce-panel CP-06): couriers are in Delivery settings.
			...(can('manage-projects') || can('manage-store')
				? section('Store settings', 'settings-2', [
						{ title: 'Store settings', href: '/store/settings', icon: 'store' },
						{ title: 'Product settings', href: '/store/settings/products', icon: 'package' },
						{ title: 'Search settings', href: '/store/settings/search', icon: 'search' },
						{ title: 'Delivery settings', href: '/store/settings/delivery', icon: 'truck' },
						{ title: 'POS settings', href: '/store/settings/pos', icon: 'scan-barcode' },
						{ title: 'Printer settings', href: '/store/settings/printer', icon: 'printer' },
						{ title: 'Payment settings', href: '/store/settings/payments', icon: 'credit-card' },
				  ])
				: []),
		];
	}
	return [];
};

/**
 * The content manager (docs/cms CMS-07): straight after the Dashboard when the
 * project has content — single types, or models whose records are drafts
 * until published (a website always has its Contents).
 */
export const tenantContent = (hasContent: boolean): SidebarItemType[] =>
	hasContent ? section('Content', 'file-pen-line', [{ title: 'All content', href: '/content', icon: 'files' }]) : [];

/** The Marketing widget's section (docs/marketing/EMAIL_SMS.md): only while the project has it on, for those who may see it. */
export const marketingNav = (permissions: string[]): SidebarItemType[] => {
	if (!may(permissions, 'view')) return [];
	return section('Marketing', 'megaphone', [
		{ title: 'Dashboard', href: '/marketing', icon: 'layout-dashboard' },
		{ title: 'Campaigns', href: '/marketing/campaigns', icon: 'send' },
		{ title: 'Calendar', href: '/marketing/calendar', icon: 'calendar-days' },
		{ title: 'Contacts', href: '/marketing/contacts', icon: 'contact-round' },
		{ title: 'Groups', href: '/marketing/groups', icon: 'users-round' },
		{ title: emailReady() ? 'Templates' : 'Saved messages', href: '/marketing/templates', icon: 'message-square-text' },
		...(may(permissions, 'setup') ? [{ title: 'Settings', href: '/marketing/settings', icon: 'settings-2' }] : []),
	]);
};

export const tenantNav = (
	permissions: string[],
	{ inProject, projectType, guest, panel }: { inProject: boolean; projectType?: 'app' | 'website' | 'api' | 'ecommerce'; guest?: boolean; panel?: boolean }
): SidebarItemType[] => {
	const can = (key: string) => grants(permissions, [key]);
	// A commerce panel's store admin (docs/commerce-panel): the media library, analytics, history and the
	// store's email accounts — no building, no API pages, nothing of the organization.
	// Its site's settings (Site setup) and its own AI connection (CP-06/07).
	if (panel) {
		const api = apiItems((key: string) => (key === 'build' ? can('manage-api') : can(key)), false);
		const tools = [
			...(can('manage-pdf') ? [{ title: 'PDF templates', href: '/pdf-templates', icon: 'file-text' }] : []),
			...(can('manage-automations') ? [{ title: 'Automations', href: '/automations', icon: 'zap' }] : []),
		];
		return [
			// Reports (docs/panel-users RP-03), and a super admin's panel users and roles (PU-02).
			...(inProject && can('reports:view') ? section('Reports', 'file-chart-column', [{ title: 'Reports', href: '/reports', icon: 'file-chart-column' }]) : []),
			...(inProject && can('manage-panel-users')
				? section('Team', 'users', [
						{ title: 'Panel users', href: '/panel-users', icon: 'user-cog' },
						{ title: 'Panel roles', href: '/panel-roles', icon: 'shield-check' },
				  ])
				: []),
			...(inProject && can('view-image') ? section('Files', 'folder', [{ title: 'Media library', href: '/images', icon: 'images' }]) : []),
			...(inProject
				? section('Site', 'globe', [
						...(can('manage-site') ? [{ title: 'Site settings', href: '/site-setup', icon: 'settings-2' }] : []),
						// Only a website or a store has visitors to count.
						...(can('view-analytics') && (projectType === 'website' || projectType === 'ecommerce') ? [{ title: 'Analytics', href: '/analytics', icon: 'chart-line' }] : []),
				  ])
				: []),
			...(inProject ? section('AI', 'sparkles', [{ title: 'Connect AI', href: '/connect-ai', icon: 'plug' }]) : []),
			...(inProject && can('view-history') ? section('Activity', 'history', [{ title: 'History', href: '/activity', icon: 'history' }]) : []),
			...(inProject && can('manage-email') ? section('Email', 'mail', [{ title: 'Email accounts', href: '/email-accounts', icon: 'mail' }]) : []),
			// The public API and its pages, and the only two Build tools a panel opens (never models, pages, sidebar, dashboard).
			...(inProject && can('manage-api')
				? section('API', 'plug-zap', [...api, ...(can('manage-api') ? [{ title: 'Widgets', href: '/widgets', icon: 'blocks' }, { title: 'Payments', href: '/site-payments', icon: 'credit-card' }] : [])])
				: []),
			...(inProject && tools.length ? section('Build', 'hammer', tools) : []),
		];
	}
	// A website: its analytics; any project: the customers of its public API.
	// A website's own pages (WO-34): its setup — tags, code, SEO, redirects, domains — and its analytics.
	const site =
		inProject && projectType === 'website'
			? section('Site', 'globe', [
					// The site builder (docs/site-builder SB-05) first: it's where a site is made.
					...(can('build') ? [{ title: 'Site builder', href: '/site-builder', icon: 'paintbrush' }] : []),
					...(can('build') ? [{ title: 'Site setup', href: '/site-setup', icon: 'settings-2' }] : []),
					// How a site built in code connects: keys, analytics, SEO, per framework.
					...(can('build') ? [{ title: 'Website setup', href: '/website-setup', icon: 'code-xml' }] : []),
					...widgetsItem(can),
					...(can('view-analytics') ? [{ title: 'Analytics', href: '/analytics', icon: 'chart-line' }] : []),
			  ])
			: // A store's website is its own app: its setup (tags, code, SEO defaults, domains), how to connect it and its analytics.
			inProject && projectType === 'ecommerce'
			? section('Site', 'globe', [
					...(can('build') ? [{ title: 'Site setup', href: '/site-setup', icon: 'settings-2' }] : []),
					...(can('build') ? [{ title: 'Website setup', href: '/website-setup', icon: 'code-xml' }] : []),
					...(can('view-analytics') ? [{ title: 'Analytics', href: '/analytics', icon: 'chart-line' }] : []),
			  ])
			: [];
	// The AI chatbot (docs/chatbot): every project sees it; the page is locked until the super admin turns it on (D1).
	const chatbot = inProject && (can('build') || can('manage-projects')) ? section('AI', 'bot', [
					{ title: 'Chatbot', href: '/chatbot', icon: 'bot' },
					// The same bot on the project's Facebook Page and Instagram, through its own Meta app (Social bot page)
					{ title: 'Social bot', href: '/social-bot', icon: 'messages-square' },
			  ]) : [];
	// An API project has these at the top instead (tenantLead).
	const audience = inProject && projectType !== 'api' ? section('API', 'plug-zap', apiItems(can, projectType !== 'website')) : [];
	// Everyone who works with records uses the media library, so it isn't kept under Build.
	const files = inProject && can('view-image') ? section('Files', 'folder', [{ title: 'Media library', href: '/images', icon: 'images' }]) : [];
	const build = inProject && can('build')
		? section('Build', 'hammer', [
				{ title: 'Models', href: '/model-builder', icon: 'boxes' },
				{ title: 'Components', href: '/components', icon: 'puzzle' },
				{ title: 'Pages', href: '/builder', icon: 'layout-template' },
				{ title: 'Sidebar', href: '/sidebar-builder', icon: 'panel-left' },
				{ title: 'Dashboard', href: '/dashboard-builder', icon: 'layout-dashboard' },
				{ title: 'PDF templates', href: '/pdf-templates', icon: 'file-text' },
				// When a record is created or changed: email, webhook, update, notify (docs/automations).
				{ title: 'Automations', href: '/automations', icon: 'zap' },
				...(can('manage-api-keys') ? [{ title: 'Connect AI', href: '/model-builder/connect', icon: 'plug' }] : []),
		  ])
		: [];
	// What happened in the project, for everyone who reads its records (WO-36).
	const activity = inProject && can('view-history') ? section('Activity', 'history', [{ title: 'History', href: '/activity', icon: 'history' }]) : [];
	// The project's own settings — its details and business details (docs/pdf-templates D14) — then who works in it (WO-47).
	// Only for those who can change them (WO-50): manage-projects, invite-to-projects / manage-members.
	const project = inProject
		? section('Project', 'folder-cog', [
				...(can('manage-projects') ? [{ title: 'Settings', href: '/project-settings', icon: 'settings' }] : []),
				// The email accounts its emails go out through (docs/messaging M-14).
				...(can('manage-projects') ? [{ title: 'Email', href: '/email-accounts', icon: 'mail' }] : []),
				...(can('invite-to-projects') || can('manage-members') ? [{ title: 'Members', href: '/project-people', icon: 'users' }] : []),
				// The project's own logins: a store's for the commerce panel (docs/commerce-panel CP-01), any other's for the panel app (docs/panel-users).
				...(can('manage-projects') || can('invite-to-projects')
					? [
							{ title: projectType === 'ecommerce' ? 'Panel admins' : 'Panel users', href: projectType === 'ecommerce' ? '/panel-admins' : '/panel-users', icon: 'user-cog' },
							{ title: 'Panel roles', href: '/panel-roles', icon: 'shield-check' },
							// The look the project's panel opens in: the tenant panel opens it as a dialog, not a page.
							{ title: 'Panel theme', href: '/panel-theme', icon: 'palette' },
					  ]
					: []),
		  ])
		: [];
	// Reports on the project's records (docs/panel-users RP-03): everyone who reads records; Build makes them.
	const reports = inProject && (can('build') || can('records:view')) ? section('Reports', 'file-chart-column', [{ title: 'Reports', href: '/reports', icon: 'file-chart-column' }]) : [];
	// Inside a project the organization's own details stay out of the way: they're changed outside it.
	const org = section('Organization', 'building-2', [
		{ title: 'Projects', href: '/projects', icon: 'folder-kanban' },
		// A guest of its projects (WO-47) doesn't see the organization's people.
		...(guest ? [] : [{ title: 'Members', href: '/org/members', icon: 'users' }]),
		...(can('manage-roles') ? [{ title: 'Roles', href: '/org/roles', icon: 'shield-check' }] : []),
		...(can('manage-organization')
			? [{ title: 'Email', href: '/org/email', icon: 'mail' }, ...(inProject ? [] : [{ title: 'Settings', href: '/org/settings', icon: 'settings' }])]
			: []),
	]);
	return [...reports, ...site, ...chatbot, ...files, ...audience, ...activity, ...build, ...project, ...org];
};
