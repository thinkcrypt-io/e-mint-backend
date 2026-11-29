import express from 'express';
import Joi from 'joi';
import multer from 'multer';
import ModelDefinition from '../library/models/builder/modelDefinition.model.js';
import ChatbotSettings, { CHATBOT_PROVIDERS } from '../library/models/tenancy/chatbotSettings.model.js';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { grants } from '../library/functions/tenantPermissions.function.js';
import { seal, last4 } from '../lib/crypto/secret.js';
import { recordProjectEvent } from '../library/functions/recordHistory.function.js';
import { CHAT_ROUTES, chatModels, chatModelsStatus, ensureChatModels } from '../library/functions/chatbot/kit.js';
import { buildKnowledge, forgetKnowledge, readableFields } from '../library/functions/chatbot/knowledge.js';
import { DOC_MAX_BYTES, DocError, documentText } from '../library/functions/chatbot/documents.js';
import { AiError, MODEL_CHOICES } from '../library/functions/chatbot/providers.js';
import { settingsOf, tryChat } from '../library/functions/chatbot/reply.js';

/**
 * /tenant/api/p/:projectId/chatbot — a project's AI chatbot (docs/chatbot). For roles with `build` or
 * `manage-projects`. Until the super admin turns the chatbot on for the project (D1), only GET answers (locked: true).
 *
 *   GET  /                    settings (the key only as its last 4), the models' state, counts, model choices
 *   PUT  /                    save settings; builds the chat models the first time (D4)
 *   GET  /sources             the project's own models and their readable fields, for "what the bot reads"
 *   GET  /knowledge           what the bot knows right now, as it reads it
 *   POST /documents           upload a document (field `file`) → a Chatbot knowledge article
 *   POST /try                 the demo chat: { messages: [{ role, text }], draft? } → { reply, leads, … } — nothing saved
 */
const router = express.Router({ mergeParams: true });

const may = (req: any) => {
	if (!grants(req.permissions, ['build']) && !grants(req.permissions, ['manage-projects'])) throw new TenancyError(403, 'Your role can’t set up the chatbot');
};
const unlocked = (req: any) => {
	may(req);
	if (!req.project.chatbotEnabled) throw new TenancyError(403, 'The chatbot isn’t turned on for this project yet.', 'chatbot_locked');
};

const SOURCE = Joi.object({
	route: Joi.string().trim().max(120).required(),
	label: Joi.string().trim().max(120).allow(''),
	fields: Joi.array().items(Joi.string().trim().max(120)).max(60),
	limit: Joi.number().integer().min(1).max(300),
});
const SETTINGS = Joi.object({
	live: Joi.boolean(),
	provider: Joi.string().valid(...CHATBOT_PROVIDERS),
	model: Joi.string().trim().max(120).pattern(/^[A-Za-z0-9._:\-/]+$/).message('That model name has characters a model name doesn’t have'),
	/** A new key; '' or missing keeps the saved one. */
	apiKey: Joi.string().trim().max(400).allow(''),
	clearKey: Joi.boolean(),
	name: Joi.string().trim().max(80).allow(''),
	greeting: Joi.string().trim().max(500).allow(''),
	instructions: Joi.string().trim().max(20000).allow(''),
	fallback: Joi.string().trim().max(1000).allow(''),
	collectLeads: Joi.boolean(),
	pauseHours: Joi.number().min(0).max(168),
	dailyLimit: Joi.number().integer().min(1).max(100000),
	sources: Joi.array().items(SOURCE).max(20),
});
const check = (schema: Joi.Schema, body: any) => {
	const { error, value } = schema.validate(body || {}, { abortEarly: true, stripUnknown: true });
	if (error) throw new TenancyError(400, error.details[0].message.replace(/"/g, ''));
	return value;
};

const view = (s: any) => {
	const { apiKey, __v, organization, project, ...rest } = s || {};
	return { ...rest, hasKey: !!s?.apiKeyLast4, apiKeyLast4: s?.apiKeyLast4 || '' };
};

/** Sources may only name the project's own models, never the chat models themselves. */
const checkSources = async (sources: any[] = []) => {
	const own = new Set(Object.values(CHAT_ROUTES) as string[]);
	const routes = sources.map(s => s.route);
	const defs: any[] = await ModelDefinition.find({ route: { $in: routes }, active: { $ne: false } }, { route: 1 }).lean();
	const have = new Set(defs.map(d => d.route));
	for (const r of routes) if (own.has(r) || !have.has(r)) throw new TenancyError(400, `“${r}” isn’t one of this project’s models.`);
};

router.get(
	'/',
	handle(async (req: any) => {
		may(req);
		const [s, models] = await Promise.all([ChatbotSettings.findOne({}).lean(), chatModelsStatus()]);
		const m = models.conversations ? await chatModels() : null;
		const counts = m
			? {
					conversations: await m.conversations.countDocuments({}),
					leads: await m.conversations.countDocuments({ status: { $in: ['lead', 'handover'] } }),
					articles: await m.knowledge.countDocuments({}),
			  }
			: null;
		return {
			locked: !req.project.chatbotEnabled,
			settings: s ? view(s) : null,
			models,
			counts,
			choices: { providers: CHATBOT_PROVIDERS, models: MODEL_CHOICES },
			routes: CHAT_ROUTES,
		};
	})
);

router.put(
	'/',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(SETTINGS, req.body);
		if (body.sources) await checkSources(body.sources);
		const { apiKey, clearKey, ...rest } = body;
		const set: any = { ...rest, updatedBy: req.user?._id };
		if (apiKey) Object.assign(set, { apiKey: seal(apiKey), apiKeyLast4: last4(apiKey) });
		else if (clearKey) Object.assign(set, { apiKey: '', apiKeyLast4: '' });
		// A provider changed without its model: that provider's first choice
		if (rest.provider && !rest.model) set.model = MODEL_CHOICES[rest.provider]?.[0]?.value || '';
		const had = await ChatbotSettings.exists({});
		const s: any = had
			? await ChatbotSettings.findOneAndUpdate({}, { $set: set }, { new: true }).lean()
			: (await ChatbotSettings.create(set)).toObject();
		const built = await ensureChatModels(req).catch((e: any) => {
			console.error('chatbot models:', e?.message, e?.problems || '');
			throw new TenancyError(500, 'The settings were saved, but the chat models couldn’t be added. Try saving again.');
		});
		forgetKnowledge();
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: s._id, name: 'Chatbot', text: apiKey ? 'changed the chatbot’s settings and API key' : 'changed the chatbot’s settings' });
		return { settings: view(s), models: await chatModelsStatus(), built: built.built };
	})
);

router.get(
	'/sources',
	handle(async (req: any) => {
		may(req);
		const own = new Set(Object.values(CHAT_ROUTES) as string[]);
		const defs: any[] = await ModelDefinition.find({ active: { $ne: false } }, { name: 1, title: 1, route: 1, fields: 1, kind: 1 }).sort({ title: 1 }).lean();
		return { doc: defs.filter(d => d.route && !own.has(d.route)).map(d => ({ route: d.route, title: d.title || d.name, fields: readableFields(d) })) };
	})
);

router.get(
	'/knowledge',
	handle(async (req: any) => {
		unlocked(req);
		const s = await settingsOf();
		const k = await buildKnowledge(req.project, s || {}, { fresh: true });
		return k;
	})
);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: DOC_MAX_BYTES, files: 1 } });
const oneFile = (req: any, res: any, next: any) =>
	upload.single('file')(req, res, (e: any) => (e ? res.status(400).json({ message: e.code === 'LIMIT_FILE_SIZE' ? 'That file is over 10 MB.' : 'The file couldn’t be uploaded.' }) : next()));

router.post(
	'/documents',
	oneFile,
	handle(async (req: any) => {
		unlocked(req);
		if (!req.file) throw new TenancyError(400, 'Choose a file to upload.');
		let doc;
		try {
			doc = await documentText(req.file);
		} catch (e: any) {
			if (e instanceof DocError) throw new TenancyError(400, e.message);
			throw e;
		}
		if (!(await chatModels())) await ensureChatModels(req);
		const m = await chatModels();
		if (!m) throw new TenancyError(500, 'The chat models couldn’t be added.');
		// A project's own knowledge model may not have the "document" topic
		const topicField = m.defs[CHAT_ROUTES.knowledge]?.fields?.find((f: any) => f.key === 'topic');
		const topic = topicField?.options?.some((o: any) => (o?.value ?? o) === 'document') ? 'document' : undefined;
		const top: any = await m.knowledge.findOne({}, { order: 1 }).sort({ order: -1 }).lean();
		const article = await m.knowledge.create({ title: doc.title, content: doc.text, active: true, order: (Number(top?.order) || 0) + 1, ...(topic && { topic }) });
		forgetKnowledge();
		return { article: { _id: String(article._id), title: doc.title }, chars: doc.chars, trimmed: doc.trimmed };
	})
);

router.post(
	'/try',
	handle(async (req: any) => {
		unlocked(req);
		const draft = req.body?.draft ? check(SETTINGS, req.body.draft) : {};
		if (draft.sources) await checkSources(draft.sources);
		delete draft.clearKey;
		const messages = Array.isArray(req.body?.messages) ? req.body.messages.filter((m: any) => m && ['user', 'assistant'].includes(m.role)) : [];
		try {
			return await tryChat(req.project, draft, messages);
		} catch (e: any) {
			if (e instanceof AiError) throw new TenancyError(e.status === 429 ? 429 : 400, e.message, 'ai_error');
			throw e;
		}
	})
);

export default router;
