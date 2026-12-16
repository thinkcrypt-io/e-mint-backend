import mongoose from 'mongoose';
import TenantUser from '../models/tenancy/tenantUser.model.js';
import Organization from '../models/tenancy/organization.model.js';
import TenantProject from '../models/tenancy/tenantProject.model.js';
import ChatbotSettings from '../models/tenancy/chatbotSettings.model.js';
import HadesCountry from '../models/tenancy/hadesCountry.model.js';
import { TenantSession } from '../models/sessions/tenantSession.model.js';
import { setupSummary } from './hades.function.js';
import { runUnscoped } from './tenantScope.function.js';

/**
 * The super admin's "Hades sign-ups" (docs/hades-panel HD-30): everyone who signed up on Hades, plus owners of an
 * organization that added a Hades from Mint — each with their business, country, Hades and how far its setup got.
 */

/** Who is on the list, as user ids. */
export const hadesSignupIds = async (): Promise<string[]> => {
	const [marked, projects]: any[] = await Promise.all([
		TenantUser.find({ product: 'hades', system: { $ne: true } }, { _id: 1 }).lean(),
		TenantProject.find({ edition: 'hades', preview: { $exists: false } }, { organization: 1 }).lean(),
	]);
	const owned: any[] = projects.length
		? await Organization.find({ _id: { $in: projects.map((p: any) => p.organization) }, system: { $ne: true } }, { owner: 1 }).lean()
		: [];
	return [...new Set([...marked.map((u: any) => String(u._id)), ...owned.map(o => String(o.owner))])];
};

/** Narrows a list (and its numbers) to the sign-ups; the search box's and filters' own conditions stay. */
export const onlyHadesSignups = async (req: any, res: any, next: any) => {
	try {
		const ids = (await hadesSignupIds()).map(id => new mongoose.Types.ObjectId(id));
		req.queryHelper = { ...(req.queryHelper || {}), _id: { $in: ids } };
		next();
	} catch (e: any) {
		res.status(500).json({ message: e.message });
	}
};

/** One record of this list: anyone else is not found here. */
export const oneHadesSignup = async (req: any, res: any, next: any) => {
	try {
		if (!(await hadesSignupIds()).includes(String(req.params.id))) return res.status(404).json({ message: 'Document Not Found' });
		next();
	} catch (e: any) {
		res.status(500).json({ message: e.message });
	}
};

const words = (v?: string) => (v ? v.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()) : '');

/** The rows: the accounts, filled in from their organization, project, setup and sessions. */
const rows = async (users: any[]) => {
	if (!users.length) return [];
	const ids = users.map(u => u._id);
	const orgs: any[] = await Organization.find({ owner: { $in: ids }, system: { $ne: true } })
		.sort({ createdAt: 1 })
		.lean();
	const projects: any[] = orgs.length
		? await TenantProject.find({ organization: { $in: orgs.map(o => o._id) }, edition: 'hades', preview: { $exists: false } }, { name: 1, organization: 1 })
				.sort({ createdAt: 1 })
				.lean()
		: [];
	const settings: any[] = projects.length
		? await runUnscoped(() => ChatbotSettings.find({ project: { $in: projects.map(p => p._id) } }, { project: 1, live: 1, hades: 1 }).lean())
		: [];
	const [countries, seen]: any[] = await Promise.all([
		HadesCountry.find({ code: { $in: orgs.map(o => o.country).filter(Boolean) } }).lean(),
		TenantSession.aggregate([{ $match: { admin: { $in: ids } } }, { $group: { _id: '$admin', at: { $max: '$lastActiveAt' } } }]),
	]);
	const countryOf = new Map(countries.map((c: any) => [c.code, c]));
	const settingsOf = new Map(settings.map(s => [String(s.project), s]));
	const seenOf = new Map(seen.map((s: any) => [String(s._id), s.at]));

	return users.map(u => {
		const own = orgs.filter(o => String(o.owner) === String(u._id));
		const theirs = projects.filter(p => own.some(o => String(o._id) === String(p.organization)));
		const project = theirs[0];
		const org = own.find(o => String(o._id) === String(project?.organization)) || own[0];
		const bot: any = project ? settingsOf.get(String(project._id)) : null;
		const country: any = countryOf.get(org?.country);
		const setup = bot?.hades?.setup ? setupSummary(bot.hades.setup) : null;
		return {
			_id: u._id,
			name: u.name,
			email: u.email,
			phone: u.phone || '',
			organization: org?.name || '',
			country: country ? `${country.flag} ${country.name}` : org?.country || '',
			dialCode: country?.dialCode || '',
			project: project ? (theirs.length > 1 ? `${project.name} +${theirs.length - 1}` : project.name) : '',
			setup: !project ? 'No Hades yet' : !setup || (!setup.done && !setup.complete) ? 'Not started' : setup.complete ? 'Done' : `${setup.done} of ${setup.of}`,
			live: !!bot?.live,
			website: bot?.hades?.business?.website || org?.onboarding?.website || '',
			about: bot?.hades?.business?.about || '',
			industry: words(org?.onboarding?.industry),
			heardFrom: words(org?.onboarding?.heardFrom),
			signedUpOn: u.product === 'hades' ? 'Hades' : 'Mint',
			emailVerified: !!u.emailVerified,
			isActive: u.isActive !== false,
			lastActiveAt: seenOf.get(String(u._id)) || null,
			createdAt: u.createdAt,
		};
	});
};

/** GET / — answers as any table list does (getAllDocuments). */
export const listHadesSignups = async (req: any, res: any) => {
	try {
		const { sort, limit = 10, skip = 0 } = req.meta;
		const query = req.queryHelper || {};
		const users = await TenantUser.find(query).sort(sort).limit(limit).skip(skip).lean();
		const count = await TenantUser.countDocuments(query);
		req.meta.docsInPage = users.length;
		req.meta.totalDocs = count;
		req.meta.totalPages = Math.ceil(count / limit);
		res.status(200).json({ ...req.meta, doc: await rows(users) });
	} catch (e: any) {
		console.error(e.message);
		res.status(500).json({ message: e.message });
	}
};

/** GET /:id — one sign-up, filled in the same way. */
export const getHadesSignup = async (req: any, res: any) => {
	try {
		const user = mongoose.isValidObjectId(req.params.id) ? await TenantUser.findById(req.params.id).lean() : null;
		if (!user) return res.status(404).json({ message: 'Document Not Found' });
		res.status(200).json((await rows([user]))[0]);
	} catch (e: any) {
		console.error(e.message);
		res.status(500).json({ message: e.message });
	}
};
