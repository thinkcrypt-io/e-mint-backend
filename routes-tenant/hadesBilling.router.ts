import express from 'express';
import Joi from 'joi';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { grants } from '../library/functions/tenantPermissions.function.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { clientIp } from '../library/functions/sessions.function.js';
import { billingView, checkPurchase, openPortal, startCheckout } from '../library/functions/hadesPay/billing.js';

/**
 * /tenant/api/p/:projectId/hades/billing — a Hades customer's credits, plan and buying them (docs/hades-panel HD-24).
 * The wallet is the organization's, whichever of its Hades is open. For roles that manage the project.
 *
 *   GET  /?tz=              { gateway, credits, testCredits, use, plan, canManage, packs, plans, creditExpiryMonths, purchases }
 *                           use = how long the credits last and 30 days of what came and went, in `tz`'s days
 *   POST /checkout          { kind: 'pack', credits, priceUsd } or { kind: 'plan', slug, priceUsd } → { ref, url }.
 *                           priceUsd is what the buyer saw: another price now is a 409, never a surprise
 *   GET  /purchases/:ref    one purchase; asks the gateway while it's still pending
 *   POST /portal            → { url }, the customer's own page at the gateway (receipts, card, cancelling)
 */
const router = express.Router({ mergeParams: true });

router.use((req: any, res, next) => {
	if (req.project?.edition !== 'hades') return res.status(404).json({ message: 'This project isn’t a Hades.' });
	if (!grants(req.permissions, ['manage-projects', 'manage-organization'])) return res.status(403).json({ message: 'Your role can’t see billing' });
	next();
});

const organizationOf = (req: any) => req.project.organization?._id || req.project.organization;

const WANT = Joi.alternatives().try(
	Joi.object({ kind: Joi.valid('pack').required(), credits: Joi.number().integer().min(1).required(), priceUsd: Joi.number().min(0).required() }),
	Joi.object({ kind: Joi.valid('plan').required(), slug: Joi.string().trim().max(60).required(), priceUsd: Joi.number().min(0).required() })
);

router.get(
	'/',
	handle(async (req: any) => billingView(organizationOf(req), String(req.query?.tz || '').slice(0, 60)))
);

router.post(
	'/checkout',
	rateLimit({ name: 'hades-checkout', windowMs: 10 * 60 * 1000, max: 20 }),
	handle(async (req: any) => {
		const { error, value } = WANT.validate(req.body || {}, { stripUnknown: true });
		if (error) throw new TenancyError(400, 'Pick a credit pack or a plan.');
		return startCheckout({ project: req.project, user: req.user, ip: clientIp(req), want: value });
	})
);

router.get(
	'/purchases/:ref',
	rateLimit({ name: 'hades-purchase', windowMs: 60 * 1000, max: 60 }),
	handle(async (req: any) => ({ purchase: await checkPurchase(organizationOf(req), req.params.ref) }))
);

router.post(
	'/portal',
	rateLimit({ name: 'hades-portal', windowMs: 10 * 60 * 1000, max: 20 }),
	handle(async (req: any) => openPortal(req.project))
);

export default router;
