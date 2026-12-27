import express from 'express';
import DocExtraction from '../library/models/tenancy/docExtraction.model.js';
import WebExtraction from '../library/models/tenancy/webExtraction.model.js';
import ChatbotSettings from '../library/models/tenancy/chatbotSettings.model.js';
import { forgetKnowledge } from '../library/functions/chatbot/knowledge.js';
import type { Owner, What } from '../library/functions/extract/owner.js';
import { canWrite, forCustomer, offerFor, reserve, writerName } from '../library/functions/hadesPay/knowledgeCredits.js';
import { planRuns, walletOf } from '../library/functions/hadesPay/wallet.js';
import { hadesPricing } from '../library/functions/hadesPricing.function.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { recordProjectEvent } from '../library/functions/recordHistory.function.js';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { grants } from '../library/functions/tenantPermissions.function.js';
import { docExtractionRoutes } from '../routes-admin/docExtraction.router.js';
import { webExtractionRoutes } from '../routes-admin/webExtraction.router.js';

/**
 * /tenant/api/p/:projectId/hades/knowledge — a Hades learns from files and websites (docs/hades-panel HD-35), the way
 * the super admin's Document and Web extraction do, paid in credits.
 *
 *   GET  /            { credits, plan, ready, limits, files, websites, entries }
 *   /files/…          the routes of routes-admin/docExtraction.router.ts, over this project's files
 *   /websites/…       the routes of routes-admin/webExtraction.router.ts, over this project's websites
 *
 * Reading is free. Writing takes credits: `plan` answers with credits instead of dollars, and starting without enough
 * is a 402. Same roles as the chatbot (build or manage-projects); changes need Hades switched on.
 */
const router = express.Router({ mergeParams: true });

const LIMITS = { files: 50, websites: 10, pages: 1000 };

router.use((req: any, res, next) => {
	if (req.project?.edition !== 'hades') return res.status(404).json({ message: 'This project isn’t a Hades.' });
	if (!grants(req.permissions, ['build']) && !grants(req.permissions, ['manage-projects'])) return res.status(403).json({ message: 'Your role can’t change what Hades knows' });
	next();
});

const allow = (what: What) => [
	(req: any, res: any, next: any) =>
		what === 'view' || req.project.chatbotEnabled ? next() : res.status(403).json({ message: 'Hades isn’t switched on for this project yet.', code: 'chatbot_locked' }),
];

const own = (req: any, _res: any, next: any) => {
	const { project } = req;
	req.owner = {
		find: { scope: 'project', project: project._id },
		allow,
		project: {
			...LIMITS,
			offer: async models => {
				const { free, forSale, models: writers } = await offerFor(project, models);
				return { models: writers, model: writers[0]?.value || '', balance: free / 1000, forSale };
			},
			pay: (model, models) => reserve(project, model, models),
			writer: writerName,
			say: forCustomer,
			changed: forgetKnowledge,
			log: text => {
				ChatbotSettings.findOne({}, { _id: 1 })
					.lean()
					.then((s: any) => recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: s?._id, name: 'Hades', text }))
					.catch(() => {});
			},
		},
	} satisfies Owner;
	next();
};

const HOUR = 60 * 60 * 1000;
const posts = (path: RegExp) => (req: any) => req.method !== 'POST' || !path.test(req.path);
// Adding and reading again, and writing: each keeps the shared worker busy for a while.
const reading = rateLimit({ name: 'hades-knowledge-read', windowMs: HOUR, max: 60, skip: posts(/^\/$|\/rerun\/?$/) });
const writing = rateLimit({ name: 'hades-knowledge-write', windowMs: HOUR, max: 60, skip: posts(/\/knowledge\/?$/) });

router.use('/files', own, reading, writing, docExtractionRoutes);
router.use('/websites', own, reading, writing, webExtractionRoutes);

const add = (rows: any[]) => {
	const out = { article: 0, qa: 0, fact: 0, check: 0 };
	for (const r of rows) for (const k of Object.keys(out) as (keyof typeof out)[]) out[k] += r.knowledge?.counts?.[k] || 0;
	return out;
};

router.get(
	'/',
	handle(async (req: any) => {
		const organization = req.project.organization?._id || req.project.organization;
		const mine = { scope: 'project', project: req.project._id };
		const [offer, pricing, ready, files, sites] = await Promise.all([
			offerFor(req.project, []),
			hadesPricing(),
			canWrite(),
			DocExtraction.find(mine, { 'knowledge.counts': 1 }).lean<any[]>(),
			WebExtraction.find(mine, { 'knowledge.counts': 1 }).lean<any[]>(),
		]);
		if (!organization) throw new TenancyError(404, 'That project isn’t here any more.');
		const wallet = await walletOf(organization, 'live');
		const trial = (pricing.plans || []).find((p: any) => p.period === 'trial' && p.active !== false);
		const plan = planRuns(wallet.plan) ? wallet.plan : trial;
		return {
			credits: Math.max(0, wallet.balance) / 1000,
			/** Less than `credits` while something is being written. */
			free: offer.free / 1000,
			forSale: offer.forSale,
			plan: plan ? { name: plan.name, period: plan.period, credits: plan.includedCredits || 0 } : null,
			ready,
			limits: LIMITS,
			files: files.length,
			websites: sites.length,
			entries: add([...files, ...sites]),
		};
	})
);

export default router;
