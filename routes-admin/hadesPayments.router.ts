import express, { Response } from 'express';
import Joi from 'joi';
import { adminPermissions, adminProtect } from '../middleware/index.js';
import { apiOrigin } from '../library/controllers/mcp/website.tools.js';
import { recentPurchases } from '../library/functions/hadesPay/billing.js';
import { chooseGateway, connectAccount, forgetAccount, paymentsView } from '../library/functions/hadesPay/settings.js';
import { GATEWAYS, GatewayError, MODES, isGateway, isMode } from '../library/functions/hadesPay/types.js';

/**
 * The super admin's Hades → Payments page (docs/hades-panel HD-24): Polar or Paddle, sandbox or live, their keys, and
 * the last payments.
 *
 *   GET    /                      the settings; keys only as their last four characters
 *   PUT    /                      { gateway?, polar?: { mode }, paddle?: { mode } }
 *   PUT    /:gateway/:mode        { apiKey?, webhookSecret?, clientToken? } saves and connects; nothing typed = check again
 *   DELETE /:gateway/:mode        forgets that account's keys
 *   GET    /purchases             the last 50
 */

const router = express.Router();

const mode = Joi.object({ mode: Joi.string().valid(...MODES).required() });
const CHOICE = Joi.object({ gateway: Joi.string().valid('none', ...GATEWAYS), polar: mode, paddle: mode });
const secret = Joi.string().trim().max(400).allow('');
const KEYS = Joi.object({ apiKey: secret, webhookSecret: secret, clientToken: secret });

const handle = (schema: Joi.ObjectSchema | null, fn: (req: any) => Promise<any>) => async (req: any, res: Response) => {
	try {
		if (schema) {
			const { error, value } = schema.validate(req.body || {}, { stripUnknown: true });
			if (error) return res.status(400).json({ message: error.details[0].message.replace(/"/g, '') });
			req.body = value;
		}
		return res.status(200).json(await fn(req));
	} catch (e: any) {
		// Theirs is a 400 here: a 401 from Polar must not look like the super admin's own session ending.
		if (e instanceof GatewayError) return res.status(e.status === 0 || e.status >= 500 ? 502 : 400).json({ message: e.message });
		console.error('hades payments:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
};

const known = (req: any, res: any, next: any) => (isGateway(req.params.gateway) && isMode(req.params.mode) ? next() : res.status(404).json({ message: 'Not found' }));

router.get('/', adminProtect, adminPermissions(['view-hades-payments']), handle(null, async req => paymentsView(apiOrigin(req))));

router.get('/purchases', adminProtect, adminPermissions(['view-hades-payments']), handle(null, async () => ({ purchases: await recentPurchases() })));

router.put(
	'/',
	adminProtect,
	adminPermissions(['edit-hades-payments']),
	handle(CHOICE, async req => {
		await chooseGateway({ ...req.body, by: req.user?._id });
		return paymentsView(apiOrigin(req));
	})
);

router.put(
	'/:gateway/:mode',
	adminProtect,
	adminPermissions(['edit-hades-payments']),
	known,
	handle(KEYS, async req => {
		await connectAccount(req.params.gateway, req.params.mode, req.body, { origin: apiOrigin(req), by: req.user?._id });
		return paymentsView(apiOrigin(req));
	})
);

router.delete(
	'/:gateway/:mode',
	adminProtect,
	adminPermissions(['edit-hades-payments']),
	known,
	handle(null, async req => {
		await forgetAccount(req.params.gateway, req.params.mode, req.user?._id);
		return paymentsView(apiOrigin(req));
	})
);

export default router;
