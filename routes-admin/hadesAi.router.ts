import express, { Response } from 'express';
import Joi from 'joi';
import { adminPermissions, adminProtect } from '../middleware/index.js';
import { HADES_AIS, hadesAiConfig, hadesAiView, saveHadesAi } from '../library/functions/chatbot/hadesAi.js';
import { AiError, ask, MODEL_CHOICES } from '../library/functions/chatbot/providers.js';
import { creditsFor, hadesPricing } from '../library/functions/hadesPricing.function.js';

/**
 * The super admin's Hades AI screen (docs/hades-panel HD-31): which AI Hades agents answer with (Anthropic, OpenAI,
 * Gemini or the RunPod model), and Thinkcrypt's key and model for each.
 */

const router = express.Router();

const KEYED = ['anthropic', 'openai', 'gemini'];
const BODY = Joi.object({
	/** The AI that answers. */
	provider: Joi.string().valid(...HADES_AIS),
	/** Whose key / model the rest of the body changes (or the Test button tries). */
	ai: Joi.string().valid(...KEYED),
	model: Joi.string().trim().max(120).pattern(/^[A-Za-z0-9._:\-/]+$/).message('That model name has characters a model name doesn’t have'),
	/** A new key; '' or missing keeps the saved one. */
	apiKey: Joi.string().trim().max(400).allow(''),
	clearKey: Joi.boolean(),
	/** Replies a day per agent on Hades AI, the most an owner can set for theirs. */
	dailyCap: Joi.number().integer().min(1).max(1000000),
});

/** Anthropic's models to pick from; OpenAI's and Google's are typed. */
const view = async (v?: any) => ({ ...(v || (await hadesAiView())), models: { anthropic: MODEL_CHOICES.anthropic } });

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

/** Hades AI is paid in credits (HD-23), so it can't be put on a model Token pricing has no price for. */
const checkPriced = async ({ provider, ai, model }: any) => {
	const now = await hadesAiView();
	const next: any = provider || now.provider;
	const changesModel = !!model && ai === next;
	if (next === 'runpod' || (next === now.provider && !changesModel)) return;
	const name = changesModel ? model : (now.ais as any)[next].model;
	if (!creditsFor({}, name, await hadesPricing()).priced) throw new AiError(400, `“${name}” has no price on Token pricing, so its replies can’t be charged in credits. Add it there first.`);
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
	handle(async req => {
		await checkPriced(req.body);
		return view(await saveHadesAi({ ...req.body, by: req.user?._id }));
	})
);

/** One short question to `ai` with the typed key and model (its saved ones where nothing is typed). Saves nothing. */
router.post(
	'/test',
	adminProtect,
	adminPermissions(['edit-hades-ai']),
	handle(async req => {
		const ai = req.body.ai || 'anthropic';
		const saved = await hadesAiConfig(ai);
		const apiKey = req.body.apiKey || saved.apiKey;
		const model = req.body.model || saved.model;
		if (!apiKey) throw new AiError(400, 'Paste the key first.');
		const started = Date.now();
		await ask({
			provider: ai,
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
