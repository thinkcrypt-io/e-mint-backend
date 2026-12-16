import express, { Response } from 'express';
import Joi from 'joi';
import { adminPermissions, adminProtect } from '../middleware/index.js';
import { hadesAiConfig, hadesAiView, saveHadesAi } from '../library/functions/chatbot/hadesAi.js';
import { AiError, ask, MODEL_CHOICES } from '../library/functions/chatbot/providers.js';

/** The super admin's Hades AI screen (docs/hades-panel HD-31): the Anthropic key and model Hades agents answer with. */

const router = express.Router();

const BODY = Joi.object({
	model: Joi.string().trim().max(120).pattern(/^[A-Za-z0-9._:\-/]+$/).message('That model name has characters a model name doesn’t have'),
	/** A new key; '' or missing keeps the saved one. */
	apiKey: Joi.string().trim().max(400).allow(''),
	clearKey: Joi.boolean(),
});

const view = async (v?: any) => ({ ...(v || (await hadesAiView())), models: MODEL_CHOICES.anthropic });

const handle = (fn: (req: any) => Promise<any>) => async (req: any, res: Response) => {
	try {
		const { error, value } = BODY.validate(req.body || {}, { stripUnknown: true });
		if (error) return res.status(400).json({ message: error.details[0].message.replace(/"/g, '') });
		req.body = value;
		return res.status(200).json(await fn(req));
	} catch (e: any) {
		// The shared messages point at the tenant's Chatbot page; here the key is on this screen.
		if (e instanceof AiError) return res.status(e.status === 429 ? 429 : 400).json({ message: e.message.replace(' Check it on the Chatbot page.', '') });
		console.error('hades ai settings:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
};

router.get(
	'/',
	adminProtect,
	adminPermissions(['view-hades-ai']),
	handle(async () => view())
);

router.put(
	'/',
	adminProtect,
	adminPermissions(['edit-hades-ai']),
	handle(async req => view(await saveHadesAi({ ...req.body, by: req.user?._id })))
);

/** One short question with the typed key and model (the saved ones where nothing is typed). Saves nothing. */
router.post(
	'/test',
	adminProtect,
	adminPermissions(['edit-hades-ai']),
	handle(async req => {
		const saved = await hadesAiConfig();
		const apiKey = req.body.apiKey || saved.apiKey;
		const model = req.body.model || saved.model;
		if (!apiKey) throw new AiError(400, 'Paste the Anthropic key first.');
		const started = Date.now();
		await ask({
			provider: 'anthropic',
			model,
			apiKey,
			system: 'You are checking that a connection works.',
			turns: [{ role: 'user', content: 'Reply with the word OK.' }],
			tools: [],
			onTool: async () => '',
			maxTokens: 200,
		});
		return { ok: true, model, ms: Date.now() - started };
	})
);

export default router;
