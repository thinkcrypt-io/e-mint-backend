import express from 'express';
import Joi from 'joi';
import TenantProject, { MEDIA_SCOPES, PROJECT_EDITIONS, PROJECT_TYPES } from '../../library/models/tenancy/tenantProject.model.js';
import OrganizationMember from '../../library/models/tenancy/organizationMember.model.js';
import OrganizationInvitation from '../../library/models/tenancy/organizationInvitation.model.js';
import ModelDefinition from '../../library/models/builder/modelDefinition.model.js';
import TenantUser from '../../library/models/tenancy/tenantUser.model.js';
import ProjectTemplate from '../../library/models/templates/projectTemplate.model.js';
import { tenantProtect } from '../../middleware/tenant/protect.tenant.middleware.js';
import { grants, normalizePermissions, requestPermissionsIn, tenantPermissions } from '../../library/functions/tenantPermissions.function.js';
import { runInScope } from '../../library/functions/tenantScope.function.js';
import { TenancyError, canOpenProject, collaborationOf, handle, isId, opensAllProjects, projectAccessFilter, publicProject } from '../../library/functions/tenancy.function.js';
import { createProject, removeProjectContents } from '../../library/functions/projectLifecycle.function.js';
import { changeAddress, checkAddress } from '../../library/functions/spaces.function.js';
import { rateLimit } from '../../library/functions/rateLimit.function.js';
import { businessJoi, cleanBusiness, projectBusiness } from '../../library/functions/business.function.js';

/**
 * /tenant/api/projects — the organization's projects (docs/multi-tenancy WO-07).
 *
 *   GET    /             every active project the member can open (archived with ?archived=1)
 *   POST   /             { name, type: 'app'|'website'|'api', description, icon, color, domains, mediaScope }   create-projects
 *   GET    /:id          with its details (WO-48): who made it, how many people open it, its template, last change
 *   PUT    /:id          name, description, icon, color, domains, mediaScope, isActive, business, collaboration         manage-projects
 *   DELETE /:id          refused while it has models; ?force=1 (owner) deletes everything in it
 *   PUT    /:id/address { address } — a new address (docs/spaces SP-07), once a month          manage-projects
 *   PUT    /:id/pin      pin it to the top of your own board (WO-57); DELETE unpins
 *
 * Only the projects the member can open (WO-22): Owner and Admin open every
 * one; others every one unless their membership lists projects. Another
 * project answers 404, as if it didn't exist.
 *
 * A new project gets an empty "Pages" sidebar section and an empty dashboard,
 * written inside its own scope (tenantScope) — so they carry its ids.
 */

const router = express.Router();
router.use(tenantProtect);

const check = (schema: Joi.Schema, body: any) => {
	const { error, value } = schema.validate(body || {}, { abortEarly: true, stripUnknown: true });
	if (error) throw new TenancyError(400, error.details[0].message.replace(/"/g, ''));
	return value;
};

const domain = Joi.string()
	.trim()
	.lowercase()
	.max(253)
	.pattern(/^(localhost(:\d+)?|([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?)$/)
	.messages({ 'string.pattern.base': 'A domain looks like example.com' });

const fields = {
	name: Joi.string().trim().min(1).max(80),
	description: Joi.string().trim().max(500).allow(''),
	icon: Joi.string().trim().max(40).allow(''),
	color: Joi.string().trim().max(30).allow(''),
	domains: Joi.array().items(domain).max(20),
	/** Whose media library it uses (WO-23): its own, or the organization's shared one. */
	mediaScope: Joi.string().valid(...MEDIA_SCOPES),
	/** Its business details (docs/pdf-templates D14): name, logo, address, phone, email, website, taxId. */
	business: businessJoi(),
	/** Comments on records, and @mentions in them (WO-49). */
	collaboration: Joi.object({ comments: Joi.boolean(), mentions: Joi.boolean() }),
};

/** One project with its business details (the organization's until it has its own). */
const withBusiness = (project: any, org: any) => ({ ...publicProject(project), business: projectBusiness(project, org) });

/** Projects in this organization, that this member can open. */
const loadProject = async (req: any) => {
	if (!isId(req.params.id)) throw new TenancyError(404, 'Project not found');
	const project: any = await TenantProject.findOne({ _id: req.params.id, organization: req.organization._id });
	if (!project || !canOpenProject(req.member, req.permissions, project._id)) throw new TenancyError(404, 'Project not found');
	return project;
};

router.get(
	'/',
	handle(async req => {
		const filter: any = { organization: req.organization._id, ...projectAccessFilter(req.member, req.permissions) };
		if (req.query.archived !== '1') filter.isActive = { $ne: false };
		const docs: any[] = await TenantProject.find(filter).sort({ createdAt: 1 }).lean();
		const counts = await Promise.all(
			docs.map(p => runInScope({ organization: req.organization._id, project: p._id }, () => ModelDefinition.countDocuments({})))
		);
		// This member's own pins (WO-57): when each was pinned, for the Pinned row (latest first).
		const pins = new Map<string, Date>((req.member.pinnedProjects || []).map((x: any) => [String(x.project), x.pinnedAt]));
		return {
			doc: docs.map((p, i) => ({
				...publicProject(p),
				logo: p.business?.logo || '',
				models: counts[i],
				...(pins.has(String(p._id)) && { pinnedAt: pins.get(String(p._id)) }),
			})),
		};
	})
);

router.post(
	'/',
	tenantPermissions(['create-projects']),
	handle(async req => {
		const body = check(
			Joi.object({
				...fields,
				name: fields.name.required().messages({ 'any.required': 'Name the project' }),
				type: Joi.string().valid(...PROJECT_TYPES).default('app'),
				// Its address and subdomain (docs/spaces SP-01): checked in createProject, 409 address_taken when taken.
				address: Joi.string().trim().lowercase().max(63),
				// An SEO project (docs/seo-panel D1) is a website project; a Hades (docs/hades-panel) is an app project.
				edition: Joi.string().valid(...PROJECT_EDITIONS),
			}),
			req.body
		);
		if (body.edition === 'seo' && body.type !== 'website') throw new TenancyError(400, 'Only a website project can be an SEO project');
		if (body.edition === 'hades' && body.type !== 'app') throw new TenancyError(400, 'A Hades is an app project');
		const active = await TenantProject.countDocuments({ organization: req.organization._id, isActive: { $ne: false } });
		if (active >= 100) throw new TenancyError(400, 'This organization has 100 projects — archive one first.');
		const project: any = await createProject(req, req.organization._id, body, { createdBy: req.user._id });
		// A member limited to some projects can open the ones they start (WO-22).
		if (!opensAllProjects(req.member, req.permissions))
			await OrganizationMember.updateOne({ _id: req.member._id }, { $addToSet: { projects: project._id } });
		return publicProject(project);
	})
);

/**
 * Is this address free? (docs/spaces SP-01) — New project asks as it's typed.
 * GET /address?value=thinkcrypt-website[&project=<id>] → { address, available, reason?, suggestion?, url? }
 */
const addressLimit = rateLimit({ name: 'project-address', windowMs: 60 * 1000, max: 120 });
router.get(
	'/address',
	addressLimit,
	handle(async req => {
		// Changing a project's address (SP-07): ?project=<id> — its own addresses, today's and old ones, count as free.
		let except: any;
		if (req.query.project) {
			req.params.id = String(req.query.project);
			except = (await loadProject(req))._id;
		}
		return checkAddress(String(req.query.value || '').slice(0, 100), except);
	})
);

router.get(
	'/:id',
	handle(async req => {
		const project = await loadProject(req);
		const [models, creator, members, template]: any = await Promise.all([
			runInScope({ organization: req.organization._id, project: project._id }, () => ModelDefinition.countDocuments({})),
			project.createdBy ? TenantUser.findById(project.createdBy, { name: 1 }).lean() : null,
			OrganizationMember.find({ organization: req.organization._id, status: 'active' }).populate('role', 'permissions').lean(),
			project.template?.key ? ProjectTemplate.findOne({ key: project.template.key }, { name: 1 }).lean() : null,
		]);
		const people = members.filter((m: any) => canOpenProject(m, normalizePermissions(m.role?.permissions || []), project._id)).length;
		return {
			...withBusiness(project, req.organization),
			models,
			people,
			createdBy: creator ? { _id: String(creator._id), name: creator.name } : null,
			updatedAt: project.updatedAt,
			organizationName: req.organization.name,
			// The template it was built from (docs/templates T-03).
			...(project.template?.key && { fromTemplate: { name: template?.name || project.template.key, version: project.template.version, appliedAt: project.template.appliedAt } }),
		};
	})
);

router.put(
	'/:id',
	handle(async req => {
		const project = await loadProject(req);
		// Their role in the project counts — Full access there may change it (WO-50).
		if (!grants(await requestPermissionsIn(req, project._id), ['manage-projects']))
			throw new TenancyError(403, 'Forbidden: your role in this project doesn’t allow this');
		const { business, collaboration, ...body } = check(Joi.object({ ...fields, isActive: Joi.boolean() }), req.body);
		Object.assign(project, body);
		// A switch left out keeps its value.
		if (collaboration) project.collaboration = { ...collaborationOf(project), ...collaboration };
		// The details are saved whole — from now on the project's own.
		if (business) project.business = cleanBusiness({ ...projectBusiness(project, req.organization), ...business });
		await project.save();
		return withBusiness(project, req.organization);
	})
);

/**
 * A new address (docs/spaces SP-07): its tenant panel addresses (/<address>/…) and its own <address>.mintapp.dev
 * move. Old links keep leading to it. Once every 30 days: 400 address_change_too_soon { nextChangeAt };
 * 409 address_taken { suggestion }.
 */
router.put(
	'/:id/address',
	addressLimit,
	handle(async req => {
		const project = await loadProject(req);
		if (!grants(await requestPermissionsIn(req, project._id), ['manage-projects']))
			throw new TenancyError(403, 'Forbidden: your role in this project doesn’t allow this');
		if (project.isActive === false) throw new TenancyError(400, 'This project is archived — restore it to change its address.');
		const { address } = check(Joi.object({ address: Joi.string().trim().lowercase().max(100).required().messages({ 'any.required': 'Type the new address' }) }), req.body);
		// An AddressError carries its status, code and extras (nextChangeAt, suggestion) to the answer.
		await changeAddress(project, address);
		return withBusiness(project, req.organization);
	})
);

/** Pin a project to the top of this member's board (WO-57) — anyone who can open it; a pin again moves it first. */
router.put(
	'/:id/pin',
	handle(async req => {
		const project = await loadProject(req);
		const pinnedAt = new Date();
		await OrganizationMember.updateOne({ _id: req.member._id }, { $pull: { pinnedProjects: { project: project._id } } });
		await OrganizationMember.updateOne({ _id: req.member._id }, { $push: { pinnedProjects: { project: project._id, pinnedAt } } });
		return { pinnedAt };
	})
);

router.delete(
	'/:id/pin',
	handle(async req => {
		const project = await loadProject(req);
		await OrganizationMember.updateOne({ _id: req.member._id }, { $pull: { pinnedProjects: { project: project._id } } });
		return { message: 'Unpinned' };
	})
);

router.delete(
	'/:id',
	tenantPermissions(['manage-projects']),
	handle(async req => {
		const project = await loadProject(req);
		const scope = { organization: req.organization._id, project: project._id };
		const models = await runInScope(scope, () => ModelDefinition.countDocuments({}));
		if (models && req.query.force !== '1')
			throw new TenancyError(400, `This project has ${models} model${models === 1 ? '' : 's'} and their records. Archive it, or delete it for good (owner only).`, 'has_models');
		if (models && req.role?.system !== 'owner') throw new TenancyError(403, 'Only the organization’s owner can delete a project with data');
		await removeProjectContents(req.organization._id, project._id);
		await TenantProject.deleteOne({ _id: project._id });
		// Nobody's access list or invitation names it any more (WO-22).
		await OrganizationMember.updateMany({ organization: req.organization._id }, { $pull: { projects: project._id, projectRoles: { project: project._id }, pinnedProjects: { project: project._id } } });
		await OrganizationInvitation.updateMany({ organization: req.organization._id }, { $pull: { projects: project._id } });
		// Its own invitations (WO-47) can't be accepted any more.
		await OrganizationInvitation.updateMany({ organization: req.organization._id, project: project._id, acceptedAt: null, cancelledAt: null }, { $set: { cancelledAt: new Date() } });
		return { message: 'Project deleted' };
	})
);

export default router;
