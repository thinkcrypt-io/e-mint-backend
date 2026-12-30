import crypto from 'crypto';
import { orgBusiness } from './business.function.js';
import { listCountries, countryByCode, providersFor } from './countries.function.js';
import { hadesCountryCode } from './hadesCountries.function.js';
import mongoose from 'mongoose';
import Organization from '../models/tenancy/organization.model.js';
import OrganizationMember from '../models/tenancy/organizationMember.model.js';
import OrganizationRole from '../models/tenancy/organizationRole.model.js';
import TenantProject from '../models/tenancy/tenantProject.model.js';
import TenantUser from '../models/tenancy/tenantUser.model.js';
import { memberPermissions, normalizePermissions, projectPermissions, projectRoleOf, seedOrgRoles } from './tenantPermissions.function.js';
import { currentScope } from './tenantScope.function.js';
import { nextAddressChange, spaceUrl } from './spaces.function.js';

/**
 * Shared tenancy helpers (docs/multi-tenancy WO-05/06/07): making an
 * organization, choosing which organization a sign-in opens, and what the
 * tenant panel's `auth/self` returns.
 */

export class TenancyError extends Error {
	status: number;
	code?: string;
	constructor(status: number, message: string, code?: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

/** Wraps a controller: JSON out, TenancyError → its status, anything else → 500. */
export const handle =
	(fn: (req: any, res: any) => Promise<any>) =>
	async (req: any, res: any) => {
		try {
			const out = await fn(req, res);
			// 200 unless the handler chose another (201 for a created record).
			if (!res.headersSent) res.json(out);
		} catch (e: any) {
			const status = e?.status || (e?.name === 'ValidationError' ? 400 : 500);
			if (status === 500) console.error('tenancy:', e);
			if (!res.headersSent)
				res.status(status).json({ message: status === 500 ? 'Something went wrong' : e?.message, ...(e?.code && { code: e.code }), ...(status !== 500 && e?.extra) });
		}
	};

export const slugify = (value: string) =>
	String(value || '')
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40) || 'org';

/**
 * The admin app's top-level pages (admin/src/app). The tenant panel's
 * addresses inside a project start with its publicSlug (/<publicSlug>/<page>,
 * D18), so a publicSlug is never one of these. Add a new page folder here.
 */
export const PANEL_PAGES = new Set([
	'adminroles', 'admins', 'analytics', 'auth', 'authors', 'bills', 'blogs', 'brands', 'builder', 'categories',
	'clickevents', 'clients', 'collections', 'components', 'contents', 'customer-ledger', 'customers', 'damages',
	'dashboard-builder', 'dashboard', 'deliveries', 'doc', 'doc-extraction', 'docs', 'documents', 'emails', 'employees', 'expenses',
	'features', 'fgroups', 'groups', 'heroku-doc', 'herokus', 'images', 'invoices-old', 'invoices', 'issues',
	'jobapplications', 'jobposts', 'leads', 'leaves', 'maintenances', 'marketing', 'meetings', 'model-builder', 'modelattributes',
	'not-found', 'notifications', 'npmlibraries', 'offers', 'orders', 'org', 'packages', 'passkey', 'payments',
	'permissions', 'plannedfeatures', 'plannedmodels', 'plannedpages', 'plannedprojects', 'portfolios', 'print',
	'preview', 'project-people', 'project-settings', 'automations', 'email-accounts', 'pdf-templates', 'privacy-policy', 'products', 'projects', 'props', 'public-api', 'purchased-themes', 'qr', 'report-issue', 'repos',
	'resources', 'roles', 'sellers', 'servicecat', 'services', 'sessions', 'settings', 'shops', 'sidebar-builder',
	'sidebarcategories', 'sidebaritems', 'solutions', 'subscriptions', 'suppliers', 'support-tickets', 'support',
	'system-status', 'email-check', 't', 'tcclients', 'teams', 'techstacks', 'templates', 'terms', 'test', 'themes', 'user-docs',
	'user-feedback-success', 'user-feedback', 'users', 'vercel-doc', 'vercels', 'view', 'views', 'api', 'web-extraction', 'webhooks', 'widgets',
]);

/** `base`, or `base-2`, `base-3`… — the first `exists` says is free. */
export const uniqueSlug = async (base: string, exists: (slug: string) => Promise<any>) => {
	const root = slugify(base);
	for (let n = 1; n < 1000; n++) {
		const slug = n === 1 ? root : `${root}-${n}`;
		if (!(await exists(slug))) return slug;
	}
	return `${root}-${crypto.randomBytes(3).toString('hex')}`;
};

/** A new organization with its three system roles and `owner` as its owner. */
export const createOrganization = async ({ name, owner, onboarding, country }: { name: string; owner: any; onboarding?: any; country?: string }) => {
	const slug = await uniqueSlug(name, s => Organization.exists({ slug: s }));
	const organization: any = await Organization.create({
		name: String(name).trim().slice(0, 120),
		slug,
		owner: owner._id,
		...(country && { country }),
		onboarding: { ...(onboarding || {}), ...(onboarding && { completedAt: new Date() }) },
	});
	try {
		const roles = await seedOrgRoles(organization._id);
		await OrganizationMember.create({ organization: organization._id, user: owner._id, role: roles.owner._id });
		return organization;
	} catch (e) {
		// Half an organization helps no one.
		await Promise.all([
			Organization.deleteOne({ _id: organization._id }),
			OrganizationRole.deleteMany({ organization: organization._id }),
			OrganizationMember.deleteMany({ organization: organization._id }),
		]).catch(() => undefined);
		throw e;
	}
};

/**
 * The organization a fresh sign-in opens: the one last used, if the user is
 * still an active member of it and it's active; else the first such. Null
 * when they belong to none.
 */
export const pickOrganization = async (user: any): Promise<string | null> => {
	const memberships: any[] = await OrganizationMember.find({ user: user._id, status: 'active' })
		.populate('organization', 'isActive')
		.sort({ joinedAt: 1 })
		.lean();
	const usable = memberships.filter(m => m.organization && m.organization.isActive !== false);
	const last = user.lastOrganization && usable.find(m => String(m.organization._id) === String(user.lastOrganization));
	const chosen = last || usable[0];
	return chosen ? String(chosen.organization._id) : null;
};

export const publicUser = (u: any) => ({
	_id: String(u._id),
	name: u.name,
	email: u.email,
	emailVerified: !!u.emailVerified,
	phone: u.phone || '',
	image: u.image || '',
	twoFactorEnabled: !!u.twoFactorEnabled,
	modalLayout: u.modalLayout || 'modal',
	theme: u.theme || null,
	preferences: u.preferences || {},
	/** A template preview's session (docs/templates T-04): the panel shows its banner. */
	...(u.system === true && { preview: true }),
	createdAt: u.createdAt,
});

export const publicOrganization = (o: any) =>
	o && {
		_id: String(o._id),
		name: o.name,
		slug: o.slug,
		logo: o.logo || '',
		/** Its business details (docs/pdf-templates D14), the sign-up answers filling the gaps. */
		business: orgBusiness(o),
		plan: o.plan || 'free',
		country: o.country || '',
		/** Offered because of the country (docs/widgets W-02). */
		paymentProviders: providersFor(o.country),
		owner: String(o.owner),
		onboarding: o.onboarding || {},
		createdAt: o.createdAt,
	};

/** A project in another organization's list (WO-47): enough to show it and open it. */
const projectRef = (p: any) => ({ _id: String(p._id), name: p.name, publicSlug: p.publicSlug, type: p.type || 'app', description: p.description || '' });

/**
 * What the tenant panel needs on every load (GET /tenant/api/auth/self): the
 * account, the organization it works in and its role there, every
 * organization it can switch to — each with the projects it opens there
 * (WO-47: the dashboard and the project menu list them by organization) — and
 * the current organization's projects, each with the permissions it has
 * there (a project's own role, WO-47).
 */
export const selfPayload = async (req: any) => {
	const memberships: any[] = await OrganizationMember.find({ user: req.user._id, status: 'active' })
		.populate('organization', 'name slug logo isActive')
		.populate('role', 'name system permissions')
		.lean();
	const usable = memberships.filter(m => m.organization && m.organization.isActive !== false);
	const organizations = await Promise.all(
		usable.map(async m => ({
			_id: String(m.organization._id),
			name: m.organization.name,
			slug: m.organization.slug,
			logo: m.organization.logo || '',
			role: m.role?.name,
			system: m.role?.system || null,
			/** Invited into its projects only (WO-47). */
			guest: !!m.guest,
			projects: (
				await TenantProject.find(
					{ organization: m.organization._id, isActive: { $ne: false }, ...projectAccessFilter(m, memberPermissions(m, m.role?.permissions || [])) },
					{ name: 1, publicSlug: 1, type: 1, description: 1 }
				)
					.sort({ createdAt: 1 })
					.lean()
			).map(projectRef),
		}))
	);
	const own: any[] = req.organization
		? await TenantProject.find({ organization: req.organization._id, isActive: { $ne: false }, ...projectAccessFilter(req.member, req.permissions) })
				.sort({ createdAt: 1 })
				.lean()
		: [];
	// The roles they were given in projects, to work out each project's permissions.
	const roleIds = (req.member?.projectRoles || []).map((r: any) => r.role);
	const roles = new Map<string, any>(
		roleIds.length ? (await OrganizationRole.find({ _id: { $in: roleIds }, organization: req.organization._id }, { permissions: 1, project: 1 }).lean()).map((r: any) => [String(r._id), r]) : []
	);
	const projects = own.map(p => {
		const roleId = projectRoleOf(req.member, p._id);
		const role = roleId && roles.get(String(roleId));
		return { ...publicProject(p), ...(role && { permissions: projectPermissions(req.member, req.permissions || [], role) }) };
	});
	return {
		...publicUser(req.user),
		kind: 'tenant',
		organization: publicOrganization(req.organization) || null,
		role: req.role ? { _id: String(req.role._id), name: req.role.name, system: req.role.system || null, permissions: req.permissions || [] } : null,
		permissions: req.permissions || [],
		organizations,
		projects,
	};
};

/** A project's comments and @mentions switches (WO-49): on unless turned off. */
export const collaborationOf = (p: any) => ({ comments: p?.collaboration?.comments !== false, mentions: p?.collaboration?.mentions !== false });

export const publicProject = (p: any) => ({
	_id: String(p._id),
	name: p.name,
	slug: p.slug,
	publicSlug: p.publicSlug,
	// Its own address, where its panel logins sign in (docs/spaces SP-01); null for an older, too-long publicSlug.
	spaceUrl: spaceUrl(p.publicSlug),
	// Its address may change once a month (docs/spaces SP-07); the old ones still lead to it.
	...(p.previousSlugs?.length && { previousSlugs: p.previousSlugs }),
	...(p.addressChangedAt && { addressChangedAt: p.addressChangedAt }),
	...(nextAddressChange(p) && { nextAddressChangeAt: nextAddressChange(p) }),
	type: p.type || 'app',
	// An SEO project (docs/seo-panel D1).
	...(p.edition && { edition: p.edition }),
	// An accounting project's books being installed (docs/accounting AC-02).
	...(p.books?.status && { books: { status: p.books.status, ...(p.books.error && { error: p.books.error }) } }),
	description: p.description || '',
	icon: p.icon || '',
	color: p.color || '',
	domains: p.domains || [],
	mediaScope: p.mediaScope || 'project',
	collaboration: collaborationOf(p),
	// The chatbot is turned on for it by the super admin (docs/chatbot D1).
	chatbotEnabled: !!p.chatbotEnabled,
	isActive: p.isActive !== false,
	...(p.preview && { preview: { expiresAt: p.preview.expiresAt, from: p.preview.from } }),
	// A website template's starter code, filled for this project (docs/templates T-10).
	...(p.template?.starter?.repoUrl && { starter: p.template.starter }),
	createdAt: p.createdAt,
});

export const isId = (v: any) => mongoose.isValidObjectId(v);

/* ------------------------------------------------------- project access */

/**
 * Whether a member opens every project of the organization (WO-22): Owner and
 * Admin always do; anyone else unless their membership lists projects.
 */
export const opensAllProjects = (member: any, permissions: string[] = []) => permissions.includes('*') || member?.allProjects !== false;

/** The projects a member can open, as a TenantProject filter to add (empty: all of them). */
export const projectAccessFilter = (member: any, permissions: string[] = []): Record<string, any> =>
	opensAllProjects(member, permissions) ? {} : { _id: { $in: member?.projects || [] } };

/** Whether a member can open this project. */
export const canOpenProject = (member: any, permissions: string[], projectId: any) =>
	opensAllProjects(member, permissions) || (member?.projects || []).some((p: any) => String(p) === String(projectId));

/**
 * Who a project's record can be shared with (per-record access, D19): the
 * organization's active members who can open the current project, as
 * { _id, name, email } — the tenant's /access-users, and the options of a
 * restricted model's Owner filter. Empty outside a project.
 */
export const projectPeople = async ({ search = '', id }: { search?: string; id?: string } = {}) => {
	const s = currentScope();
	if (!s?.organization || !s.project) return [];
	const members: any[] = await OrganizationMember.find({ organization: s.organization, status: 'active', ...(id && { user: id }) })
		.populate('role', 'permissions')
		.lean();
	const open = members.filter(m => canOpenProject(m, normalizePermissions(m.role?.permissions || []), s.project));
	const rx = search ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
	return TenantUser.find({
		_id: { $in: open.map(m => m.user) },
		isActive: { $ne: false },
		...(rx && { $or: [{ name: rx }, { email: rx }] }),
	})
		.select('name email')
		.sort({ name: 1 })
		.limit(1000)
		.lean();
};

/**
 * An organization's country from a request (docs/widgets W-02): an active
 * country's code, upper-cased — anything else is refused with a sentence.
 */
export const checkCountry = async (code: any, { hades = false }: { hades?: boolean } = {}) => {
	// Hades offers every country (docs/hades-panel HD-30), from its own list.
	if (hades) {
		const found = await hadesCountryCode(code);
		if (found) return found;
	}
	await listCountries();
	const c = countryByCode(code);
	if (!c) throw new TenancyError(400, 'Pick your country from the list — that one isn’t available yet.', 'country_unknown');
	return c.code;
};
