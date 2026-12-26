import express, { Response } from 'express';
import Joi from 'joi';
import { adminPermissions, adminProtect } from '../middleware/index.js';
import { hadesAiView } from '../library/functions/chatbot/hadesAi.js';
import { creditsFor, hadesPricing, saveHadesPlans, saveHadesTokens } from '../library/functions/hadesPricing.function.js';

/**
 * The super admin's Hades pricing pages (docs/hades-panel CREDITS.md): Plans & fees (`hades-plans`) and Token pricing
 * (`hades-token-pricing`). Both read the same document.
 */

const router = express.Router();

const money = Joi.number().min(0).max(10_000_000);
const PLAN = Joi.object({
	slug: Joi.string().trim().lowercase().max(60).pattern(/^[a-z0-9-]+$/).required().messages({ 'string.pattern.base': 'A plan’s short name uses only letters, numbers and dashes' }),
	name: Joi.string().trim().max(80).required(),
	tagline: Joi.string().trim().max(160).allow(''),
	period: Joi.string().valid('trial', 'once', 'month', 'year').required(),
	priceUsd: money,
	priceBdt: money,
	trialDays: Joi.number().integer().min(0).max(365),
	agents: Joi.number().integer().min(0).max(10_000),
	websites: Joi.number().integer().min(0).max(10_000),
	seats: Joi.number().integer().min(0).max(10_000),
	includedCredits: Joi.number().integer().min(0).max(100_000_000),
	features: Joi.array().items(Joi.string().trim().max(160)).max(30),
	active: Joi.boolean(),
});
const PACK = Joi.object({ credits: Joi.number().integer().min(1).max(100_000_000).required(), priceUsd: money, priceBdt: money, active: Joi.boolean() });

const PLANS = Joi.object({
	plans: Joi.array().items(PLAN).max(20).unique('slug').required().messages({ 'array.unique': 'Two plans have the same short name' }),
	packs: Joi.array().items(PACK).max(20).required(),
	creditExpiryMonths: Joi.number().integer().min(0).max(120).required(),
});

const perM = Joi.number().min(0).max(10_000);
const RATES = { input: perM, cacheWrite5m: perM, cacheWrite1h: perM, cacheRead: perM, output: perM };
const MODEL = Joi.object({
	model: Joi.string().trim().max(120).pattern(/^[A-Za-z0-9._:\-/]+$/).required().messages({ 'string.pattern.base': 'A model name has only letters, numbers and . _ : - /' }),
	label: Joi.string().trim().max(80).allow(''),
	provider: Joi.string().valid('anthropic', 'openai', 'gemini', 'runpod'),
	...RATES,
	longAbove: Joi.number().integer().min(0).max(100_000_000),
	long: Joi.object(RATES),
});

const TOKENS = Joi.object({
	vatRate: Joi.number().min(0).max(1).required(),
	overheadRate: Joi.number().min(0).max(5).required(),
	gatewayRate: Joi.number().min(0).max(0.5).required(),
	markup: Joi.number().min(1).max(20).required(),
	creditUsd: Joi.number().min(0.0001).max(100).required(),
	creditBdt: Joi.number().min(0).max(10_000).required(),
	models: Joi.array().items(MODEL).max(60).unique('model').required().messages({ 'array.unique': 'A model is in the list twice' }),
});

/** A refusal the page shows as it is. */
class Refused extends Error {}

/** The model Hades AI answers with keeps its price: without one it couldn't charge, so it would stop. */
const keepAnsweringModel = async (models: any[]) => {
	const { provider, ais } = await hadesAiView();
	const name = (ais as any)[provider]?.model;
	if (!name || creditsFor({}, name, { ...(await hadesPricing()), models }).priced) return;
	if (creditsFor({}, name, await hadesPricing()).priced) throw new Refused(`Hades AI answers with “${name}”, so it needs a price. Pick another model on Hades AI before removing it.`);
};

const handle = (schema: Joi.ObjectSchema | null, fn: (req: any) => Promise<any>) => async (req: any, res: Response) => {
	try {
		if (schema) {
			const { error, value } = schema.validate(req.body || {}, { stripUnknown: true });
			if (error) return res.status(400).json({ message: error.details[0].message.replace(/"/g, '') });
			req.body = value;
		}
		return res.status(200).json(await fn(req));
	} catch (e: any) {
		if (e instanceof Refused) return res.status(400).json({ message: e.message });
		console.error('hades pricing:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
};

/** Either page may read it: Token pricing shows the packs’ credits, Plans & fees shows the credit’s price. */
router.get('/', adminProtect, adminPermissions(['view-hades-plans', 'view-hades-token-pricing']), handle(null, async () => hadesPricing()));

router.put(
	'/plans',
	adminProtect,
	adminPermissions(['edit-hades-plans']),
	handle(PLANS, async req => saveHadesPlans({ ...req.body, by: req.user?._id }))
);

router.put(
	'/tokens',
	adminProtect,
	adminPermissions(['edit-hades-token-pricing']),
	handle(TOKENS, async req => {
		await keepAnsweringModel(req.body.models);
		return saveHadesTokens({ ...req.body, by: req.user?._id });
	})
);

export default router;
