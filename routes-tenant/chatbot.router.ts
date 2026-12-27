import express from 'express';
import Joi from 'joi';
import multer from 'multer';
import ModelDefinition from '../library/models/builder/modelDefinition.model.js';
import ChatbotSettings, { CHATBOT_PROVIDERS } from '../library/models/tenancy/chatbotSettings.model.js';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { grants } from '../library/functions/tenantPermissions.function.js';
import { seal, last4 } from '../lib/crypto/secret.js';
import { aiOf, HADES_AI, hadesDailyCap } from '../library/functions/chatbot/hadesAi.js';
import { recordProjectEvent } from '../library/functions/recordHistory.function.js';
import { botName } from '../library/functions/chatbot/persona.js';
import { CHAT_ROUTES, chatModels, ensureViaField, chatModelsStatus, ensureChatModels } from '../library/functions/chatbot/kit.js';
import { buildKnowledge, forgetKnowledge, readableFields, recordLabel } from '../library/functions/chatbot/knowledge.js';
import { siteBase } from '../library/functions/chatbot/websites.js';
import { compiledModel, syncDynamicModels } from '../library/functions/dynamicModels.function.js';
import { DOC_MAX_BYTES, DocError, documentText } from '../library/functions/chatbot/documents.js';
import { AiError, MODEL_CHOICES } from '../library/functions/chatbot/providers.js';
import { settingsOf, tryChat } from '../library/functions/chatbot/reply.js';
import { appSecretFits, metaSettings, metaWebhookUrl, newVerifyToken, pageOfToken, subscribePage } from '../library/functions/chatbot/meta.js';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { runUnscoped } from '../library/functions/tenantScope.function.js';
import { CloudflareError } from '../library/functions/cloudflare.function.js';
import {
	checkChatCloudflare,
	chatCloudflareState,
	connectChatCloudflare,
	previewChatCloudflare,
	removeChatCloudflare,
	updateChatCloudflare,
} from '../library/functions/chatCloudflare.function.js';
import { ADAPTERS, VOICE_CAN, VoiceError, forgetVoices, isProvider, keyOf, keysView, ready, readyRoles, settingsWithKeys, speak as voiceSpeak, hear as voiceHear, testKey, voicesOf } from '../library/functions/chatbot/voice/index.js';
import { newWaVerifyToken, phoneOf, subscribeWaba, waSettings, waWebhookUrl } from '../library/functions/chatbot/whatsapp.js';
import { connectInfo, connectNumber, disconnectWa, finishSignup, listWa, mintWaReady, updateWa, waPendingView } from '../library/functions/chatbot/whatsappConnect.js';
import { WhatsAppConnection } from '../library/models/tenancy/whatsappConnection.model.js';
import { countChats } from '../library/functions/chatbot/socialChats.js';
import { connectPages, connectUrl, disconnectPage, listConnections, mintMetaReady, pendingView, updateConnection } from '../library/functions/chatbot/socialConnect.js';

/**
 * /tenant/api/p/:projectId/chatbot — a project's AI chatbot (docs/chatbot). For roles with `build` or
 * `manage-projects`. Until the super admin turns the chatbot on for the project (D1), only GET answers (locked: true).
 *
 *   GET  /                    settings (the key only as its last 4), the models' state, counts, model choices
 *   PUT  /                    save settings; builds the chat models the first time (D4)
 *   GET  /sources             the project's own models and their readable fields, for "what the bot reads"
 *   GET  /sources/:route/records?search=&ids=   a model's records as { _id, label }, to pick which ones the bot reads
 *   GET  /knowledge           what the bot knows right now, as it reads it
 *   POST /documents           upload a document (field `file`) → a Chatbot knowledge article
 *   POST /try                 the demo chat: { messages: [{ role, text }], draft? } → { reply, leads, … } — nothing saved
 *   PUT  /meta                the social bot's Meta app: { appId, appSecret?, pageToken?, messenger, instagram } →
 *                             checks the Page token with Meta and subscribes the Page to the app's webhook
 *   POST /meta/verify-token   a new verify token for Meta's webhook check
 *
 * The voice agent (docs/voice):
 *   PUT    /voice                   { on?, hear?, speak?, dailyMinutes? } — on is refused until a provider is ready
 *   POST   /voice/keys/:provider    { key, region? } — tested with the provider first; only a working key is saved,
 *                                   and the first one picks itself for what it can do and turns voice on
 *   DELETE /voice/keys/:provider    forget a key (roles using it go back to none)
 *   GET    /voice/voices/:provider  the provider's voices (cached 10 minutes)
 *   POST   /voice/preview           { text? } → audio: a sample in the picked voice (also the demo chat speaking)
 *   POST   /voice/hear              raw WAV (16 kHz mono) → { text } for the demo chat's microphone
 *
 * Mint's own Meta app, "Mint Social" (docs/social-connect MB-02/03):
 *   GET    /meta/connect-url        the Facebook sign-in address (signed state: this project and person, 15 minutes)
 *   GET    /meta/pending/:id        after signing in: the person's Pages to pick from (where each is connected now)
 *   GET    /meta/pages              the project's connected Pages
 *   POST   /meta/pages              { pending, pages: [pageId], move? } — connect the picked Pages (409 meta_taken
 *                                   when one is in another project and move isn't set)
 *   PATCH  /meta/pages/:pageId      { messenger?, instagram? }
 *   GET    /meta/pages/:pageId/chats   { chats, older, unsure, shared, canDelete } — what Disconnect could delete
 *   DELETE /meta/pages/:pageId      unsubscribe the Page and forget it; ?chats=delete also deletes its saved chats
 *                                   for good (needs delete on Chat conversations)
 *
 * WhatsApp (docs/social-connect/WHATSAPP.md):
 *   PUT    /whatsapp                 own app: { appId?, appSecret?, token?, phoneNumberId?, wabaId?, on?, clear? } —
 *                                    each checked with Meta; the WABA subscribed to the app
 *   POST   /whatsapp/verify-token    a new verify token for the own app's webhook
 *   GET    /whatsapp/connect         Mint's app: what the Embedded Signup pop-up needs (ready, appId, configId)
 *   POST   /whatsapp/signup          { code, wabaId?, phoneNumberId? } → the numbers to pick (pending, 15 minutes)
 *   GET    /whatsapp/pending/:id     those numbers again (where each is connected now)
 *   GET    /whatsapp/numbers         the project's connected numbers
 *   POST   /whatsapp/numbers         { pending, phoneNumberId, pin, move? } — subscribe, register, save (409 wa_taken)
 *   PATCH  /whatsapp/numbers/:id     { on }
 *   GET    /whatsapp/numbers/:id/chats   as for a Page
 *   DELETE /whatsapp/numbers/:id     forget the number; ?chats=delete as for a Page
 *
 * Connect Cloudflare for the chat (CB-13, chatCloudflare.function.ts): Mint installs its mint-chat Worker into the
 * owner's own Cloudflare account with their token — the Worker's code is never served publicly.
 *   GET  /cloudflare                 the token link, the project's domains, the Worker if Mint installed one
 *   POST /cloudflare/preview         { token, address? } → zone, account, routes, `taken` (another Worker), `edge`
 *   POST /cloudflare/connect         { token, address?, replace? } → installs it and adds the routes (409 when taken)
 *   POST /cloudflare/update          the Worker Mint ships now, same key
 *   POST /cloudflare/check           the routes still there, the site answering through it
 *   POST /cloudflare/remove          routes off (handed back), Worker deleted, token forgotten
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
	mode: Joi.string().valid('all', 'only', 'except'),
	records: Joi.array().items(Joi.string().hex().length(24)).max(300),
});
const SETTINGS = Joi.object({
	live: Joi.boolean(),
	provider: Joi.string().valid(...CHATBOT_PROVIDERS),
	model: Joi.string().trim().max(120).pattern(/^[A-Za-z0-9._:\-/]+$/).allow('').message('That model name has characters a model name doesn’t have'),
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
	websites: Joi.array().items(Joi.string().trim().max(300)).max(10),
	bubble: Joi.object({
		show: Joi.boolean(),
		color: Joi.string().trim().pattern(/^#[0-9a-fA-F]{6}$/).message('The colour is a hex like #1a73e8'),
		position: Joi.string().valid('right', 'left'),
		label: Joi.string().trim().max(40).allow(''),
		openAfter: Joi.number().integer().min(0).max(600),
		icon: Joi.string().valid('', 'hades', 'bubble', 'round', 'dots', 'sparkle', 'headset', 'smile', 'help'),
		font: Joi.string().valid('', 'system', 'serif', 'rounded', 'mono'),
		radius: Joi.string().valid('square', 'slight', 'rounded', 'pill'),
	}),
});
const check = (schema: Joi.Schema, body: any) => {
	const { error, value } = schema.validate(body || {}, { abortEarly: true, stripUnknown: true });
	if (error) throw new TenancyError(400, error.details[0].message.replace(/"/g, ''));
	return value;
};

const view = (s: any) => {
	const { apiKey, metaAppSecret, metaPageToken, cloudflare, __v, organization, project, ...rest } = s || {};
	return { ...rest, hasKey: !!s?.apiKeyLast4, apiKeyLast4: s?.apiKeyLast4 || '' };
};

/** The settings as the panel reads them: Hades AI's model is the platform's business, not the project's. */
const settingsView = (req: any, s: any) => {
	const provider = aiOf(req.project, s.provider);
	return view({ ...s, provider, ...(provider === HADES_AI && { model: '' }) });
};

/** Hades AI is paid for by the platform: only a Hades project may pick it. */
const checkAi = (req: any, provider?: string) => {
	if (provider === HADES_AI && req.project?.edition !== 'hades') throw new TenancyError(400, 'That AI is for Hades only.');
};

/** The Voice tab's state: the switch, the pickers, each provider's key status (never the key), and what's ready. */
const voiceView = (s: any) => ({
	...(s?.voice || { on: false, hear: { provider: '', model: '', language: 'auto' }, speak: { provider: '', model: '', voice: '', voiceName: '' }, dailyMinutes: 60 }),
	keys: keysView(s),
	can: VOICE_CAN,
	ready: ready(s),
	roles: readyRoles(s),
});

/** The social bot's state for the Social bot tab: where Meta calls, what it must send, what's set. Never the secrets. */
const socialView = (req: any, s: any) => ({
	webhookUrl: metaWebhookUrl(String(req.project._id)),
	verifyToken: s?.metaVerifyToken || '',
	appId: s?.metaAppId || '',
	hasAppSecret: !!s?.metaAppSecretLast4,
	appSecretLast4: s?.metaAppSecretLast4 || '',
	hasPageToken: !!s?.metaPageTokenLast4,
	pageTokenLast4: s?.metaPageTokenLast4 || '',
	pageId: s?.metaPageId || '',
	pageName: s?.metaPageName || '',
	messenger: s?.metaMessenger !== false,
	instagram: s?.metaInstagram !== false,
	lastEventAt: s?.metaLastEventAt || null,
	lastError: s?.metaLastError || '',
	lastErrorAt: s?.metaLastErrorAt || null,
});

/** The own-app WhatsApp state for the WhatsApp tab. Never the secrets. */
const waOwnView = (req: any, s: any) => ({
	webhookUrl: waWebhookUrl(String(req.project._id)),
	verifyToken: s?.waVerifyToken || '',
	appId: s?.waAppId || '',
	hasAppSecret: !!s?.waAppSecretLast4,
	appSecretLast4: s?.waAppSecretLast4 || '',
	hasToken: !!s?.waTokenLast4,
	tokenLast4: s?.waTokenLast4 || '',
	phoneNumberId: s?.waPhoneNumberId || '',
	wabaId: s?.waWabaId || '',
	number: s?.waNumber || '',
	name: s?.waName || '',
	on: s?.waOn !== false,
	lastEventAt: s?.waLastEventAt || null,
	lastError: s?.waLastError || '',
	lastErrorAt: s?.waLastErrorAt || null,
});

const WA_OWN = Joi.object({
	appId: Joi.string().trim().max(40).pattern(/^\d*$/).message('The App ID is digits only').allow(''),
	appSecret: Joi.string().trim().max(200).allow(''),
	token: Joi.string().trim().max(1000).allow(''),
	phoneNumberId: Joi.string().trim().max(40).pattern(/^\d*$/).message('The Phone number ID is digits only').allow(''),
	wabaId: Joi.string().trim().max(40).pattern(/^\d*$/).message('The WhatsApp Business account ID is digits only').allow(''),
	on: Joi.boolean(),
	clear: Joi.boolean(),
});

const META = Joi.object({
	appId: Joi.string().trim().max(40).pattern(/^\d*$/).message('The App ID is digits only').allow(''),
	/** A new secret / token; '' or missing keeps the saved one. */
	appSecret: Joi.string().trim().max(200).allow(''),
	pageToken: Joi.string().trim().max(1000).allow(''),
	clearPageToken: Joi.boolean(),
	messenger: Joi.boolean(),
	instagram: Joi.boolean(),
});

/** Sources may only name the project's own models, never the chat models themselves. */
const checkSources = async (sources: any[] = []) => {
	const own = new Set(Object.values(CHAT_ROUTES) as string[]);
	const routes = sources.map(s => s.route);
	const defs: any[] = await ModelDefinition.find({ route: { $in: routes }, active: { $ne: false } }, { route: 1 }).lean();
	const have = new Set(defs.map(d => d.route));
	for (const r of routes) if (own.has(r) || !have.has(r)) throw new TenancyError(400, `“${r}” isn’t one of this project’s models.`);
};

/** Websites as their home address ("https://www.example.com"), each once. */
const checkWebsites = (list: string[]) => {
	const out: string[] = [];
	for (const raw of list) {
		if (!raw.trim()) continue;
		const base = siteBase(raw);
		if (!base) throw new TenancyError(400, `“${raw}” isn’t a website address.`);
		if (/^https?:\/\/(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/i.test(base)) throw new TenancyError(400, 'The bot can only read public websites.');
		if (!out.includes(base)) out.push(base);
	}
	return out;
};

router.get(
	'/',
	handle(async (req: any) => {
		may(req);
		let [s, models]: any[] = await Promise.all([ChatbotSettings.findOne({}).lean(), chatModelsStatus()]);
		// The verify token Meta's webhook check needs, made once
		if (s && !s.metaVerifyToken && req.project.chatbotEnabled)
			s = await ChatbotSettings.findOneAndUpdate({ _id: s._id, metaVerifyToken: { $in: ['', null] } }, { $set: { metaVerifyToken: newVerifyToken() } }, { new: true }).lean() || (await ChatbotSettings.findOne({}).lean());
		if (s && !s.waVerifyToken && req.project.chatbotEnabled)
			s = (await ChatbotSettings.findOneAndUpdate({ _id: s._id, waVerifyToken: { $in: ['', null] } }, { $set: { waVerifyToken: newWaVerifyToken() } }, { new: true }).lean()) || (await ChatbotSettings.findOne({}).lean());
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
			settings: s ? settingsView(req, s) : null,
			social: s ? socialView(req, s) : null,
			whatsapp: s ? waOwnView(req, s) : null,
			voice: voiceView(s ? await settingsWithKeys() : null),
			models,
			counts,
			choices: { providers: CHATBOT_PROVIDERS.filter(p => p !== (req.project.edition === 'hades' ? 'runpod' : HADES_AI)), models: MODEL_CHOICES },
			/** Replies a day Hades AI stops at, whatever the owner sets (HD-34); null outside Hades. */
			hadesCap: req.project.edition === 'hades' ? await hadesDailyCap() : null,
			routes: CHAT_ROUTES,
		};
	})
);

router.put(
	'/',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(SETTINGS, req.body);
		checkAi(req, body.provider);
		if (body.sources) await checkSources(body.sources);
		if (body.websites) body.websites = checkWebsites(body.websites);
		const { apiKey, clearKey, bubble, ...rest } = body;
		const set: any = { ...rest, updatedBy: req.user?._id };
		// Field by field, so a partial bubble keeps the rest
		for (const [k, v] of Object.entries(bubble || {})) set[`bubble.${k}`] = v;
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
		return { settings: settingsView(req, s), models: await chatModelsStatus(), built: built.built };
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

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.get(
	'/sources/:route/records',
	handle(async (req: any) => {
		may(req);
		if ((Object.values(CHAT_ROUTES) as string[]).includes(req.params.route)) throw new TenancyError(400, 'The chat pages can’t be read by the bot.');
		await syncDynamicModels({});
		const def: any = await ModelDefinition.findOne({ route: req.params.route, active: { $ne: false } }).lean();
		const Model = def ? compiledModel(def.name) : null;
		if (!Model) throw new TenancyError(404, 'That page doesn’t exist in this project.');
		const ids = String(req.query.ids || '')
			.split(',')
			.filter(x => /^[a-f0-9]{24}$/i.test(x))
			.slice(0, 300);
		const search = String(req.query.search || '').trim().slice(0, 100);
		const texts = (def.fields || []).filter((f: any) => ['text', 'string', 'email', 'textarea'].includes(f.kind) || f.key === def.displayField).map((f: any) => f.key);
		const query: any = ids.length ? { _id: { $in: ids } } : {};
		if (!ids.length && search && texts.length) query.$or = texts.slice(0, 8).map((k: string) => ({ [k]: { $regex: escapeRx(search), $options: 'i' } }));
		const rows: any[] = await Model.find(query).sort({ createdAt: -1 }).limit(ids.length ? 300 : 50).lean();
		return { doc: rows.map(r => ({ _id: String(r._id), label: recordLabel(def, r) })) };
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

const LANG = Joi.string().trim().pattern(/^(auto|[a-z]{2,3}(-[A-Za-z0-9]{2,8})?)$/).message('That language code isn’t one a speech service knows');
const NAME = Joi.string().trim().max(120).allow('');
const VOICE = Joi.object({
	on: Joi.boolean(),
	hear: Joi.object({ provider: Joi.string().trim().max(20).allow(''), model: NAME, language: LANG }),
	speak: Joi.object({ provider: Joi.string().trim().max(20).allow(''), model: NAME, voice: NAME, voiceName: NAME }),
	dailyMinutes: Joi.number().integer().min(1).max(1440),
});
const VOICE_KEY = Joi.object({ key: Joi.string().trim().min(8).max(600).required(), region: Joi.string().trim().max(30).allow('') });

const voiceSaved = async (req: any) => voiceView(await settingsWithKeys());
const needSettings = async () => {
	const s: any = await settingsWithKeys();
	if (!s) throw new TenancyError(400, 'Save the chatbot’s settings on the AI & key tab first.');
	return s;
};
const wording = (p: string) => ADAPTERS[p as keyof typeof ADAPTERS]?.name || p;

router.put(
	'/voice',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(VOICE, req.body);
		const cur = await needSettings();
		const next: any = JSON.parse(JSON.stringify({ voice: cur.voice || {}, voiceKeys: {} }));
		next.voiceKeys = cur.voiceKeys || {};
		const set: any = { updatedBy: req.user?._id };
		for (const role of ['hear', 'speak'] as const) {
			for (const [k, v] of Object.entries<any>(body[role] || {})) {
				if (k === 'provider' && v) {
					if (v !== 'browser' && !isProvider(v)) throw new TenancyError(400, `“${v}” isn’t a speech service Mint knows.`);
					if (!VOICE_CAN[v][role]) throw new TenancyError(400, `${wording(v)} can’t ${role === 'hear' ? 'listen to visitors' : 'speak replies'}.`);
					if (v !== 'browser' && !cur.voiceKeys?.[v]?.ok) throw new TenancyError(400, `Add a working ${wording(v)} key first.`);
				}
				set[`voice.${role}.${k}`] = v;
				next.voice[role] = { ...(next.voice[role] || {}), [k]: v };
			}
			// A new provider starts with its own default voice, not the last one's
			if (body[role]?.provider !== undefined && body[role].provider !== cur.voice?.[role]?.provider) {
				set[`voice.${role}.model`] = body[role].model ?? '';
				next.voice[role].model = body[role].model ?? '';
				if (role === 'speak') {
					set['voice.speak.voice'] = body.speak.voice ?? '';
					set['voice.speak.voiceName'] = body.speak.voiceName ?? '';
					next.voice.speak.voice = body.speak.voice ?? '';
				}
			}
		}
		if (body.dailyMinutes !== undefined) set['voice.dailyMinutes'] = body.dailyMinutes;
		if (body.on !== undefined) {
			next.voice.on = body.on;
			if (body.on && !ready(next)) throw new TenancyError(400, 'Voice can’t be turned on yet: pick a provider for hearing and for speaking, each with a working key (or the free browser voice).', 'voice_not_ready');
			set['voice.on'] = body.on;
		}
		// Changing a provider away so it's not ready any more switches voice off rather than leaving a dead mic
		else if (cur.voice?.on && !ready(next)) set['voice.on'] = false;
		await ChatbotSettings.updateOne({}, { $set: set });
		if (set['voice.on']) await ensureViaField(req);
		forgetVoices(String(req.project._id));
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: cur._id, name: 'Chatbot', text: body.on === undefined ? 'changed the voice agent’s settings' : body.on ? 'turned the voice agent on' : 'turned the voice agent off' });
		return { voice: await voiceSaved(req) };
	})
);

router.post(
	'/voice/keys/:provider',
	handle(async (req: any) => {
		unlocked(req);
		const provider = req.params.provider;
		if (!isProvider(provider)) throw new TenancyError(404, 'That isn’t a speech service Mint knows.');
		const body = check(VOICE_KEY, req.body);
		const cur = await needSettings();
		const region = provider === 'azure' ? String(body.region || '').trim().toLowerCase() : '';
		if (provider === 'azure' && !region) throw new TenancyError(400, 'Azure needs the region of the Speech resource, like eastus.');
		const problem = await testKey(provider, { key: body.key, region });
		if (problem) throw new TenancyError(400, problem, 'voice_key_refused');
		const set: any = { updatedBy: req.user?._id, [`voiceKeys.${provider}`]: { key: seal(body.key), last4: last4(body.key), region, ok: true, checkedAt: new Date(), error: '' } };
		// The first working key picks itself for what it can do, and the voice agent goes live
		const after: any = { voice: JSON.parse(JSON.stringify(cur.voice || { on: false, hear: {}, speak: {} })), voiceKeys: { ...(cur.voiceKeys || {}), [provider]: { key: 'x', ok: true } } };
		let picked = false;
		for (const role of ['hear', 'speak'] as const) {
			if (ADAPTERS[provider][role === 'hear' ? 'hears' : 'speaks'] && !after.voice[role]?.provider) {
				set[`voice.${role}.provider`] = provider;
				after.voice[role] = { ...(after.voice[role] || {}), provider };
				picked = true;
			}
		}
		if (picked && ready({ ...after, voice: { ...after.voice, on: true } })) set['voice.on'] = true;
		await ChatbotSettings.updateOne({}, { $set: set });
		if (set['voice.on']) await ensureViaField(req);
		forgetVoices(String(req.project._id));
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: cur._id, name: 'Chatbot', text: `added ${wording(provider)} key to the voice agent` });
		return { voice: await voiceSaved(req) };
	})
);

router.delete(
	'/voice/keys/:provider',
	handle(async (req: any) => {
		unlocked(req);
		const provider = req.params.provider;
		if (!isProvider(provider)) throw new TenancyError(404, 'That isn’t a speech service Mint knows.');
		const cur = await needSettings();
		if (!cur.voiceKeys?.[provider]) return { voice: await voiceSaved(req) };
		const set: any = { updatedBy: req.user?._id };
		const after: any = JSON.parse(JSON.stringify({ voice: cur.voice || {}, voiceKeys: cur.voiceKeys || {} }));
		delete after.voiceKeys[provider];
		for (const role of ['hear', 'speak'] as const)
			if (cur.voice?.[role]?.provider === provider) {
				set[`voice.${role}.provider`] = '';
				set[`voice.${role}.model`] = '';
				if (role === 'speak') Object.assign(set, { 'voice.speak.voice': '', 'voice.speak.voiceName': '' });
				after.voice[role] = { provider: '' };
			}
		if (cur.voice?.on && !ready(after)) set['voice.on'] = false;
		await ChatbotSettings.updateOne({}, { $set: set, $unset: { [`voiceKeys.${provider}`]: '' } });
		forgetVoices(String(req.project._id));
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: cur._id, name: 'Chatbot', text: `removed the ${wording(provider)} key from the voice agent` });
		return { voice: await voiceSaved(req) };
	})
);

const voiceFailure = (e: any) => (e instanceof VoiceError ? new TenancyError(e.status === 429 ? 429 : e.status === 409 ? 409 : 502, e.message) : e);

// A sample in the picked voice ({ text? }), or the demo chat speaking a reply — the owner's own key, panel login only
router.post(
	'/voice/preview',
	handle(async (req: any, res: any) => {
		unlocked(req);
		const s = await needSettings();
		const text = String(req.body?.text || '').trim().slice(0, 600) || `Hello, my name is ${botName(s)}. This is how I will sound to the visitors on your website.`;
		try {
			const out = await voiceSpeak(s, text, { cacheKey: String(req.project._id) });
			res.set({ 'Content-Type': out.mime || 'audio/mpeg', 'Cache-Control': 'no-store' });
			res.send(out.audio);
		} catch (e: any) {
			throw voiceFailure(e);
		}
	})
);

// The demo chat's microphone: a WAV (16 kHz mono) → what was heard
router.post(
	'/voice/hear',
	express.raw({ type: ['audio/wav', 'audio/x-wav', 'audio/wave', 'application/octet-stream'], limit: '2mb' }),
	handle(async (req: any) => {
		unlocked(req);
		const s = await needSettings();
		const wav: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
		if (wav.length < 1000 || wav.toString('ascii', 0, 4) !== 'RIFF') throw new TenancyError(400, 'That recording isn’t a WAV file.');
		try {
			return { text: await voiceHear(s, wav) };
		} catch (e: any) {
			throw voiceFailure(e);
		}
	})
);

router.get(
	'/voice/voices/:provider',
	handle(async (req: any) => {
		unlocked(req);
		const provider = req.params.provider;
		if (!isProvider(provider) || !ADAPTERS[provider].speaks) throw new TenancyError(404, 'That service has no voices to pick from.');
		const s = await needSettings();
		const cred = keyOf(s, provider);
		if (!cred) throw new TenancyError(400, `Add a working ${wording(provider)} key first.`);
		const language = typeof req.query.language === 'string' ? req.query.language.slice(0, 12) : '';
		try {
			return { doc: await voicesOf(provider, cred, language, String(req.project._id)) };
		} catch (e: any) {
			if (e instanceof VoiceError) throw new TenancyError(e.status === 429 ? 429 : 502, e.message);
			throw e;
		}
	})
);


router.put(
	'/meta',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(META, req.body);
		if (!(await ChatbotSettings.exists({}))) throw new TenancyError(400, 'Save the chatbot’s settings on the AI & key tab first.');
		const set: any = { updatedBy: req.user?._id };
		if (body.appId !== undefined) set.metaAppId = body.appId;
		if (body.messenger !== undefined) set.metaMessenger = body.messenger;
		if (body.instagram !== undefined) set.metaInstagram = body.instagram;
		if (body.appSecret) {
			const appId = body.appId ?? ((await ChatbotSettings.findOne({}, { metaAppId: 1 }).lean()) as any)?.metaAppId;
			if (!appId) throw new TenancyError(400, 'Add the App ID with the App secret.');
			const fits = await appSecretFits(appId, body.appSecret);
			if (!fits.ok) throw new TenancyError(400, `Meta didn’t accept that App ID and App secret together: ${fits.error}`, 'meta_secret');
			Object.assign(set, { metaAppSecret: seal(body.appSecret), metaAppSecretLast4: last4(body.appSecret) });
		}
		let subscribed: { ok: boolean; error?: string } | null = null;
		if (body.pageToken) {
			// A Page token, checked with Meta now — not when the first message comes in
			const stored: any = await metaSettings();
			const app = { id: String(body.appId ?? stored?.metaAppId ?? ''), secret: String(body.appSecret || stored?.appSecret || '') };
			const page = await pageOfToken(body.pageToken, app);
			if (!page.ok) throw new TenancyError(400, `Meta refused that Page access token: ${page.error}`, 'meta_token');
			Object.assign(set, { metaPageToken: seal(body.pageToken), metaPageTokenLast4: last4(body.pageToken), metaPageId: page.id, metaPageName: page.name, metaLastError: '' });
			// Ask Meta to send the Page's messages to the app's webhook (the step people most often miss)
			subscribed = await subscribePage(page.id, body.pageToken);
		} else if (body.clearPageToken) {
			Object.assign(set, { metaPageToken: '', metaPageTokenLast4: '', metaPageId: '', metaPageName: '' });
		}
		const s: any = await ChatbotSettings.findOneAndUpdate({}, { $set: set }, { new: true }).lean();
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: s._id, name: 'Chatbot', text: 'changed the social bot’s Meta settings' });
		return { social: socialView(req, s), subscribed };
	})
);

router.post(
	'/meta/verify-token',
	handle(async (req: any) => {
		unlocked(req);
		const s: any = await ChatbotSettings.findOneAndUpdate({}, { $set: { metaVerifyToken: newVerifyToken() } }, { new: true }).lean();
		if (!s) throw new TenancyError(400, 'Save the chatbot’s settings on the AI & key tab first.');
		return { social: socialView(req, s) };
	})
);

/* ------------------------------------------------------------ Mint's own Meta app (docs/social-connect) */

const connectReady = async (req: any) => {
	unlocked(req);
	if (!mintMetaReady()) throw new TenancyError(503, 'Connect Facebook isn’t set up on this server yet.', 'meta_not_ready');
	if (!(await ChatbotSettings.exists({}))) throw new TenancyError(400, 'Save the chatbot’s settings on the AI & key tab first.', 'chatbot_unset');
};
const who = (req: any) => ({ project: String(req.project._id), organization: String(req.project.organization), user: String(req.user?._id || '') });
const projectName = async (id: string) => {
	const p: any = await runUnscoped(() => TenantProject.findById(id, { name: 1 }).lean());
	return String(p?.name || 'another project');
};
const PICK = Joi.object({
	pending: Joi.string().hex().length(24).required(),
	pages: Joi.array().items(Joi.string().pattern(/^\d{1,40}$/)).min(1).max(50).required(),
	move: Joi.boolean(),
});
const SWITCHES = Joi.object({ messenger: Joi.boolean(), instagram: Joi.boolean() });
const pageIdOf = (req: any) => {
	const id = String(req.params.pageId || '');
	if (!/^\d{1,40}$/.test(id)) throw new TenancyError(404, 'That Page isn’t connected to this project.');
	return id;
};

router.get(
	'/meta/connect-url',
	handle(async (req: any) => {
		await connectReady(req);
		return { url: connectUrl(who(req)) };
	})
);

router.get(
	'/meta/pending/:id',
	handle(async (req: any) => {
		unlocked(req);
		const w = who(req);
		return pendingView(String(req.params.id), w.project, w.user, projectName);
	})
);

router.get(
	'/meta/pages',
	handle(async (req: any) => {
		may(req);
		return { pages: await listConnections(String(req.project._id)), ready: mintMetaReady() };
	})
);

router.post(
	'/meta/pages',
	handle(async (req: any) => {
		await connectReady(req);
		const body = check(PICK, req.body);
		const out = await connectPages({ ...who(req), ...body });
		if (out.connected.length)
			recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: req.project._id, name: 'Chatbot', text: `connected ${out.connected.map((c: any) => c.pageName || c.pageId).join(', ')} to the social bot` });
		return { ...out, pages: await listConnections(String(req.project._id)) };
	})
);

router.patch(
	'/meta/pages/:pageId',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(SWITCHES, req.body);
		return { page: await updateConnection(String(req.project._id), pageIdOf(req), body) };
	})
);

/** Deleting chats is deleting records: the role needs that too, not only `build`. */
const canDeleteChats = (req: any) => grants(req.permissions, [`delete-${CHAT_ROUTES.conversations}`]) && grants(req.permissions, [`delete-${CHAT_ROUTES.messages}`]);
const withChats = (req: any) => {
	if (req.query?.chats !== 'delete') return false;
	if (!canDeleteChats(req)) throw new TenancyError(403, 'Your role can’t delete chats. Disconnect without deleting them, or ask someone who can.', 'chats_forbidden');
	return true;
};
const andChats = (n: number) => (n ? ` and deleted its ${n} chat${n === 1 ? '' : 's'}` : '');

router.get(
	'/meta/pages/:pageId/chats',
	handle(async (req: any) => {
		may(req);
		return { ...(await countChats(String(req.project._id), 'page', pageIdOf(req))), canDelete: canDeleteChats(req) };
	})
);

router.delete(
	'/meta/pages/:pageId',
	handle(async (req: any) => {
		may(req);
		const out = await disconnectPage(String(req.project._id), pageIdOf(req), { chats: withChats(req) });
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: req.project._id, name: 'Chatbot', text: `disconnected a Facebook Page from the social bot${andChats(out.deletedChats)}` });
		return { ...out, pages: await listConnections(String(req.project._id)) };
	})
);

/* ------------------------------------------------------------ WhatsApp (docs/social-connect/WHATSAPP.md) */

router.put(
	'/whatsapp',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(WA_OWN, req.body);
		const stored: any = await waSettings();
		if (!stored) throw new TenancyError(400, 'Save the chatbot’s settings on the AI & key tab first.');
		const set: any = { updatedBy: req.user?._id };
		if (body.clear) Object.assign(set, { waToken: '', waTokenLast4: '', waPhoneNumberId: '', waWabaId: '', waNumber: '', waName: '' });
		if (body.on !== undefined) set.waOn = body.on;
		if (body.appId !== undefined) set.waAppId = body.appId;
		if (body.appSecret) {
			const appId = body.appId ?? stored.waAppId;
			if (!appId) throw new TenancyError(400, 'Add the App ID with the App secret.');
			const fits = await appSecretFits(appId, body.appSecret);
			if (!fits.ok) throw new TenancyError(400, `Meta didn’t accept that App ID and App secret together: ${fits.error}`, 'wa_secret');
			Object.assign(set, { waAppSecret: seal(body.appSecret), waAppSecretLast4: last4(body.appSecret) });
		}
		let subscribed: { ok: boolean; error?: string } | null = null;
		const phoneNumberId = body.phoneNumberId ?? stored.waPhoneNumberId;
		const wabaId = body.wabaId ?? stored.waWabaId;
		if (body.wabaId !== undefined && !body.clear) set.waWabaId = body.wabaId;
		if (!body.clear && (body.token || body.phoneNumberId || body.wabaId)) {
			const token = body.token || stored.token;
			if (!token) throw new TenancyError(400, 'Add the access token with the Phone number ID.');
			if (!phoneNumberId) throw new TenancyError(400, 'Add the Phone number ID with the access token.');
			if (await WhatsAppConnection.exists({ phoneNumberId }))
				throw new TenancyError(409, 'That number is connected through Connect WhatsApp. Disconnect it there first — a number uses one way, not both.', 'wa_both');
			const phone = await phoneOf(phoneNumberId, token);
			if (!phone.ok) throw new TenancyError(400, `Meta refused that token for that Phone number ID: ${phone.error}`, 'wa_token');
			Object.assign(set, { waPhoneNumberId: phoneNumberId, waNumber: phone.number, waName: phone.name, waLastError: '' });
			if (body.token) Object.assign(set, { waToken: seal(body.token), waTokenLast4: last4(body.token) });
			// The step people most often miss: the app subscribed to the WhatsApp Business account
			if (wabaId) subscribed = await subscribeWaba(wabaId, token);
		}
		const s: any = await ChatbotSettings.findOneAndUpdate({}, { $set: set }, { new: true }).lean();
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: s._id, name: 'Chatbot', text: 'changed the social bot’s WhatsApp settings' });
		return { whatsapp: waOwnView(req, s), subscribed };
	})
);

router.post(
	'/whatsapp/verify-token',
	handle(async (req: any) => {
		unlocked(req);
		const s: any = await ChatbotSettings.findOneAndUpdate({}, { $set: { waVerifyToken: newWaVerifyToken() } }, { new: true }).lean();
		if (!s) throw new TenancyError(400, 'Save the chatbot’s settings on the AI & key tab first.');
		return { whatsapp: waOwnView(req, s) };
	})
);

const waReady = async (req: any) => {
	unlocked(req);
	if (!mintWaReady()) throw new TenancyError(503, 'Connect WhatsApp isn’t set up on this server yet.', 'wa_not_ready');
	if (!(await ChatbotSettings.exists({}))) throw new TenancyError(400, 'Save the chatbot’s settings on the AI & key tab first.', 'chatbot_unset');
};
const SIGNUP = Joi.object({
	code: Joi.string().trim().max(2000).required(),
	wabaId: Joi.string().trim().pattern(/^\d{1,40}$/).allow(''),
	phoneNumberId: Joi.string().trim().pattern(/^\d{1,40}$/).allow(''),
});
const PICK_NUMBER = Joi.object({
	pending: Joi.string().hex().length(24).required(),
	phoneNumberId: Joi.string().pattern(/^\d{1,40}$/).required(),
	pin: Joi.string().pattern(/^\d{6}$/).message('The PIN is 6 digits').required(),
	move: Joi.boolean(),
});
const numberIdOf = (req: any) => {
	const id = String(req.params.id || '');
	if (!/^\d{1,40}$/.test(id)) throw new TenancyError(404, 'That number isn’t connected to this project.');
	return id;
};

router.get(
	'/whatsapp/connect',
	handle(async (req: any) => {
		may(req);
		return connectInfo();
	})
);

router.post(
	'/whatsapp/signup',
	handle(async (req: any) => {
		await waReady(req);
		const body = check(SIGNUP, req.body);
		const w = who(req);
		const id = await finishSignup({ ...w, code: body.code, wabaId: body.wabaId || '', phoneNumberId: body.phoneNumberId || '' });
		return waPendingView(id, w.project, w.user, projectName);
	})
);

router.get(
	'/whatsapp/pending/:id',
	handle(async (req: any) => {
		unlocked(req);
		const w = who(req);
		return waPendingView(String(req.params.id), w.project, w.user, projectName);
	})
);

router.get(
	'/whatsapp/numbers',
	handle(async (req: any) => {
		may(req);
		return { numbers: await listWa(String(req.project._id)), ready: mintWaReady() };
	})
);

router.post(
	'/whatsapp/numbers',
	handle(async (req: any) => {
		await waReady(req);
		const body = check(PICK_NUMBER, req.body);
		const out = await connectNumber({ ...who(req), ...body });
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: req.project._id, name: 'Chatbot', text: `connected WhatsApp ${out.connected.number || out.connected.phoneNumberId} to the social bot` });
		return { ...out, numbers: await listWa(String(req.project._id)) };
	})
);

router.patch(
	'/whatsapp/numbers/:id',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(Joi.object({ on: Joi.boolean().required() }), req.body);
		return { number: await updateWa(String(req.project._id), numberIdOf(req), body) };
	})
);

router.get(
	'/whatsapp/numbers/:id/chats',
	handle(async (req: any) => {
		may(req);
		return { ...(await countChats(String(req.project._id), 'whatsapp', numberIdOf(req))), canDelete: canDeleteChats(req) };
	})
);

router.delete(
	'/whatsapp/numbers/:id',
	handle(async (req: any) => {
		may(req);
		const out = await disconnectWa(String(req.project._id), numberIdOf(req), { chats: withChats(req) });
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: req.project._id, name: 'Chatbot', text: `disconnected a WhatsApp number from the social bot${andChats(out.deletedChats)}` });
		return { ...out, numbers: await listWa(String(req.project._id)) };
	})
);

router.post(
	'/try',
	handle(async (req: any) => {
		unlocked(req);
		const draft = req.body?.draft ? check(SETTINGS, req.body.draft) : {};
		checkAi(req, draft.provider);
		if (draft.sources) await checkSources(draft.sources);
		if (draft.websites) draft.websites = checkWebsites(draft.websites);
		delete draft.clearKey;
		const messages = Array.isArray(req.body?.messages) ? req.body.messages.filter((m: any) => m && ['user', 'assistant'].includes(m.role)) : [];
		try {
			return await tryChat(req.project, draft, messages);
		} catch (e: any) {
			if (e instanceof AiError) throw new TenancyError([402, 429].includes(e.status) ? e.status : 400, e.message, e.status === 402 ? 'out_of_credits' : 'ai_error');
			throw e;
		}
	})
);

/** The chat's Cloudflare calls: chatbot on for the project, a role that sets it up, Cloudflare's errors said plainly. */
const cfHandle = (fn: (req: any) => Promise<any>, write = true) =>
	handle(async (req: any) => {
		if (write) unlocked(req);
		else may(req);
		try {
			return await fn(req);
		} catch (e: any) {
			if (e instanceof CloudflareError) throw new TenancyError(e.status, e.message);
			throw e;
		}
	});
const chatEvent = (req: any, text: string) =>
	recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: req.project._id, name: 'Chatbot', text });

router.get('/cloudflare', cfHandle(req => chatCloudflareState(req.project), false));
router.post('/cloudflare/preview', cfHandle(req => previewChatCloudflare(req.project, req.body || {})));
router.post(
	'/cloudflare/connect',
	cfHandle(async req => {
		const out = await connectChatCloudflare(req.project, req.body || {});
		chatEvent(req, `put the chat Worker on ${out.cloudflare?.site} in Cloudflare`);
		return out;
	})
);
router.post(
	'/cloudflare/update',
	cfHandle(async req => {
		const out = await updateChatCloudflare(req.project);
		chatEvent(req, `updated the chat Worker in Cloudflare to ${out.cloudflare?.version}`);
		return out;
	})
);
router.post('/cloudflare/check', cfHandle(() => checkChatCloudflare()));
router.post(
	'/cloudflare/remove',
	cfHandle(async req => {
		const out = await removeChatCloudflare();
		chatEvent(req, 'took the chat Worker off Cloudflare');
		return out;
	})
);

export default router;
