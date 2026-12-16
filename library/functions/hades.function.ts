import ChatbotSettings from '../models/tenancy/chatbotSettings.model.js';
import TenantProject from '../models/tenancy/tenantProject.model.js';
import OrganizationMember from '../models/tenancy/organizationMember.model.js';
import { MODEL_CHOICES } from './chatbot/providers.js';
import { esc } from './mail.function.js';
import { projectHooks } from './projectHooks.function.js';
import { runInScope, runUnscoped } from './tenantScope.function.js';
import { projectAccessFilter } from './tenancy.function.js';
import { memberPermissions } from './tenantPermissions.function.js';

/**
 * Hades, the AI employee (docs/hades-panel). A Hades project is a tenant project with `edition: 'hades'` (type
 * `app`): its chatbot is switched on from the start (no super admin unlock, D2) and it starts on Hades's own AI, so
 * nothing has to be pasted before it can answer. Its customer panel is mint-hades at HADES_FRONTEND_URL.
 */

export const hadesUrl = () => String(process.env.HADES_FRONTEND_URL || 'https://hades.mintapp.dev').replace(/\/+$/, '');

/** What a Hades project is made with, on top of its name: the panel and sign-up both use it. */
export const HADES_PROJECT = { type: 'app', edition: 'hades' } as const;

/** Set on a project made as a Hades (createProject's `extra`). */
export const hadesExtra = (edition?: string) => (edition === 'hades' ? { chatbotEnabled: true } : {});

/** Hades's settings before anything is chosen: named Hades, on the built-in AI, not live. */
export const hadesDefaults = () => ({ name: 'Hades', provider: 'runpod', model: MODEL_CHOICES.runpod?.[0]?.value || '', live: false });

/**
 * Hades's first settings (projectHooks.created): named Hades, on the built-in AI (runpod, no key), not live. The chat
 * models are built by the first save, as for any chatbot. A problem is logged — the project still opens.
 */
const seedHades = async (_req: any, project: any) => {
	if (project.edition !== 'hades') return;
	try {
		await runInScope({ organization: project.organization, project: project._id }, async () => {
			if (await ChatbotSettings.exists({})) return;
			await ChatbotSettings.create(hadesDefaults());
		});
	} catch (e: any) {
		console.error('hades settings:', e?.message);
	}
};
projectHooks.onCreated(seedHades);

const STEPS = ['business', 'agent', 'knowledge', 'skills', 'power', 'test', 'install'];
export const setupSummary = (setup: any) => {
	const done = STEPS.filter(k => setup?.done?.[k]);
	return { step: setup?.step || 1, done: done.length, of: STEPS.length, complete: done.length === STEPS.length || !!setup?.liveAt };
};

/** GET /tenant/api/hades/me — the account's Hades projects, in every organization it can open them in. */
export const hadesProjects = async (user: any) => {
	const memberships: any[] = await OrganizationMember.find({ user: user._id, status: 'active' })
		.populate('organization', 'name slug isActive')
		.populate('role', 'permissions')
		.lean();
	const out: any[] = [];
	for (const m of memberships) {
		if (!m.organization || m.organization.isActive === false) continue;
		const projects: any[] = await TenantProject.find(
			{
				organization: m.organization._id,
				edition: 'hades',
				isActive: { $ne: false },
				...projectAccessFilter(m, memberPermissions(m, m.role?.permissions || [])),
			},
			{ name: 1, publicSlug: 1, organization: 1, createdAt: 1 }
		)
			.sort({ createdAt: 1 })
			.lean();
		const settings: any[] = projects.length
			? await runUnscoped(() => ChatbotSettings.find({ project: { $in: projects.map(p => p._id) } }, { project: 1, live: 1, 'hades.setup': 1 }).lean())
			: [];
		const of = new Map(settings.map(s => [String(s.project), s]));
		for (const p of projects)
			out.push({
				_id: String(p._id),
				name: p.name,
				publicSlug: p.publicSlug,
				organization: { _id: String(m.organization._id), name: m.organization.name },
				live: !!of.get(String(p._id))?.live,
				// How far the setup got (HD-04): the steps done, and the one to open
				setup: setupSummary(of.get(String(p._id))?.hades?.setup),
				createdAt: p.createdAt,
			});
	}
	return out;
};

/** The welcome email of a Hades sign-up: one button, to the setup. */
export const hadesWelcomeMail = ({ name, business, setupUrl }: { name: string; business: string; setupUrl: string }) => {
	const first = String(name || '').trim().split(/\s+/)[0] || 'there';
	const subject = `Your Hades is ready to set up, ${first}`;
	const text = [
		`Hi ${first},`,
		'',
		`Hades is ready to start working for ${business}.`,
		'',
		'Setting him up takes about ten minutes: tell him about the business, point him at your website, try him out, then put him on your site, Messenger, Instagram or WhatsApp.',
		'',
		`Set up Hades: ${setupUrl}`,
		'',
		'— Hades, by Thinkcrypt',
	].join('\n');
	const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f3ee;font-family:'Inter Tight','Helvetica Neue',Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fbfaf6;border:1px solid #d6d5cc;">
<tr><td style="background:#0d0d0c;padding:28px 36px;">
<span style="font-size:17px;font-weight:700;letter-spacing:-0.02em;color:#f4f3ee;">Hades</span>
<p style="margin:22px 0 0;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#ff4a1c;font-family:Menlo,Consolas,monospace;">Your AI employee</p>
<h1 style="margin:8px 0 0;font-size:28px;line-height:1.1;font-weight:700;letter-spacing:-0.03em;color:#f4f3ee;">Ready to start for ${esc(business)}</h1>
</td></tr>
<tr><td style="padding:32px 36px 28px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#0d0d0c;">Hi ${esc(first)},</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.65;color:#5e5e59;">Setting Hades up takes about ten minutes: tell him about the business, point him at your website, try him out, then put him on your site, Messenger, Instagram or WhatsApp.</p>
<p style="margin:0;"><a href="${esc(setupUrl)}" style="display:inline-block;padding:14px 28px;background:#0d0d0c;color:#f4f3ee;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;text-decoration:none;font-family:Menlo,Consolas,monospace;">Set up Hades</a></p>
</td></tr>
</table>
<p style="margin:16px 0 0;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#5e5e59;font-family:Menlo,Consolas,monospace;">Hades · by Thinkcrypt</p>
</td></tr></table></body></html>`;
	return { subject, text, html };
};
