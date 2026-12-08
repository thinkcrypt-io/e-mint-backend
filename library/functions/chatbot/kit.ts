import mongoose from 'mongoose';
import ModelDefinition from '../../models/builder/modelDefinition.model.js';
import { compiledModel, syncDynamicModels } from '../dynamicModels.function.js';
import { buildFeature } from '../../controllers/builder/features.service.js';
import { planFromAi } from '../../controllers/builder/features.schema.js';
import SidebarCategory from '../../models/sidebarcategories/model.js';

/**
 * The chatbot's own models in a project (docs/chatbot D4): conversations, their messages and the knowledge articles.
 * Built the first time the chatbot is saved, as ordinary builder models — so their tables, record pages, filters and
 * automations work like any other page's. A project that already has them (the Thinkcrypt Website project) keeps its own.
 * Every function runs inside the project's scope.
 */
export const CHAT_ROUTES = { conversations: 'chat-conversations', messages: 'chat-messages', knowledge: 'chatbot-knowledge' } as const;

const opts = (pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }));

export const CHANNELS = opts([
	['website', 'Website'],
	['messenger', 'Messenger'],
	['instagram', 'Instagram'],
	['whatsapp', 'WhatsApp'],
	['other', 'Other'],
]);

const STEPS = () => [
	{
		action: 'create',
		name: 'ChatbotKnowledge',
		route: CHAT_ROUTES.knowledge,
		title: 'Chatbot knowledge',
		description: 'What the chatbot knows — edit an article and the bot answers with it within minutes',
		buttonTitle: 'Add article',
		displayField: 'title',
		rationale: 'The bot answers only from what it knows: these articles, uploaded documents and the records picked on the Chatbot page.',
		fields: [
			{ key: 'title', label: 'Title', kind: 'text', required: true },
			{
				key: 'topic',
				label: 'Topic',
				kind: 'select',
				default: 'general',
				options: opts([
					['general', 'General'],
					['services', 'Services'],
					['pricing', 'Pricing'],
					['faq', 'FAQ'],
					['policy', 'Policy'],
					['document', 'Document'],
					['rules', 'Rules for the bot'],
				]),
				helper: '“Rules for the bot” are instructions it follows, not facts it tells.',
			},
			{ key: 'content', label: 'Content', kind: 'textarea', required: true },
			{ key: 'active', label: 'Bot uses it', kind: 'boolean', default: true },
			{ key: 'order', label: 'Order', kind: 'number', default: 0 },
		],
		form: [{ sectionTitle: 'Article', fields: ['title', ['topic', 'order'], 'content', 'active'] }],
		table: ['title', 'topic', 'active', 'order'],
		filters: ['topic', 'active'],
	},
	{
		action: 'create',
		name: 'ChatConversation',
		route: CHAT_ROUTES.conversations,
		title: 'Chat conversations',
		description: 'Every chat with the bot — leads, hand-overs and the whole thread',
		buttonTitle: 'Add conversation',
		displayField: 'name',
		rationale: 'One per person per channel. Leads and people who asked for a person show up here for the team.',
		fields: [
			{ key: 'channel', label: 'Channel', kind: 'select', required: true, default: 'website', options: CHANNELS },
			{ key: 'externalId', label: 'Chat id', kind: 'text', required: true },
			{ key: 'name', label: 'Name', kind: 'text' },
			{ key: 'email', label: 'Email', kind: 'email' },
			{ key: 'phone', label: 'Phone', kind: 'text' },
			{ key: 'interest', label: 'Interested in', kind: 'textarea' },
			{
				key: 'status',
				label: 'Status',
				kind: 'select',
				default: 'open',
				options: opts([
					['open', 'Open'],
					['lead', 'Lead'],
					['handover', 'Wants a person'],
					['closed', 'Closed'],
				]),
			},
			{ key: 'botOff', label: 'Bot off', kind: 'boolean', default: false, helper: 'The bot stops answering in this chat.' },
			{ key: 'lastMessage', label: 'Last message', kind: 'text' },
			{ key: 'lastMessageAt', label: 'Last message at', kind: 'date' },
			{ key: 'page', label: 'Started on', kind: 'text' },
			{ key: 'notes', label: 'Team notes', kind: 'textarea' },
		],
		form: [
			{ sectionTitle: 'Who', fields: [['name', 'channel'], ['email', 'phone'], 'interest'] },
			{ sectionTitle: 'Follow-up', fields: [['status', 'botOff'], 'notes'] },
			{ sectionTitle: 'Chat', fields: ['externalId', ['lastMessageAt', 'page'], 'lastMessage'] },
		],
		table: ['name', 'channel', 'status', 'botOff', 'lastMessageAt'],
		filters: ['channel', 'status', 'botOff'],
	},
	{
		action: 'create',
		name: 'ChatMessage',
		route: CHAT_ROUTES.messages,
		title: 'Chat messages',
		description: 'Each message in a chat — from the person, the bot or the team',
		buttonTitle: 'Add message',
		displayField: 'role',
		rationale: 'The whole thread of every conversation, on its Chat messages tab.',
		fields: [
			{ key: 'conversation', label: 'Conversation', kind: 'reference', ref: 'ChatConversation', required: true },
			{
				key: 'role',
				label: 'From',
				kind: 'select',
				required: true,
				default: 'user',
				options: opts([
					['user', 'Person'],
					['assistant', 'Bot'],
					['staff', 'Team'],
				]),
			},
			{ key: 'text', label: 'Message', kind: 'textarea', required: true },
			{ key: 'via', label: 'Sent by', kind: 'select', default: 'typed', options: opts([['typed', 'Typed'], ['voice', 'Voice']]), helper: 'Voice: the person spoke it (docs/voice).' },
		],
		form: [{ sectionTitle: 'Message', fields: [['conversation', 'role'], 'text', 'via'] }],
		table: ['conversation', 'role', 'text', 'createdAt'],
		filters: ['role'],
	},
];

export type ChatModels = { conversations: mongoose.Model<any>; messages: mongoose.Model<any>; knowledge: mongoose.Model<any>; defs: Record<string, any> };

/** The three models in this project, or null when any is missing. */
export const chatModels = async (): Promise<ChatModels | null> => {
	await syncDynamicModels({});
	const defs: any[] = await ModelDefinition.find({ route: { $in: Object.values(CHAT_ROUTES) }, active: { $ne: false } }).lean();
	const by = (route: string) => defs.find(d => d.route === route);
	const pick = (route: string) => (by(route) ? compiledModel(by(route).name) : null);
	const conversations = pick(CHAT_ROUTES.conversations);
	const messages = pick(CHAT_ROUTES.messages);
	const knowledge = pick(CHAT_ROUTES.knowledge);
	if (!conversations || !messages || !knowledge) return null;
	return { conversations, messages, knowledge, defs: Object.fromEntries(defs.map(d => [d.route, d])) };
};

/** Which of the three the project has (the Chatbot page shows what's missing). */
export const chatModelsStatus = async () => {
	const defs: any[] = await ModelDefinition.find({ route: { $in: Object.values(CHAT_ROUTES) }, active: { $ne: false } }, { route: 1 }).lean();
	const have = new Set(defs.map(d => d.route));
	return Object.fromEntries(Object.entries(CHAT_ROUTES).map(([k, route]) => [k, have.has(route)])) as Record<keyof typeof CHAT_ROUTES, boolean>;
};

/** Builds the models the project doesn't have yet, in a sidebar category "Chatbot". */
export const ensureChatModels = async (req: any) => {
	const status = await chatModelsStatus();
	const routeOf: Record<string, string> = { ChatbotKnowledge: CHAT_ROUTES.knowledge, ChatConversation: CHAT_ROUTES.conversations, ChatMessage: CHAT_ROUTES.messages };
	const missing = STEPS().filter(s => !Object.entries(CHAT_ROUTES).some(([k, r]) => r === routeOf[s.name] && (status as any)[k]));
	if (!missing.length) return { built: [] as string[] };
	// A message links to its conversation: when only the messages are missing, the link is to the project's own.
	// Their own sidebar category "Chatbot" (the project's, when it has one by that name)
	const category = (await SidebarCategory.exists({ name: /^chatbot$/i })) ? 'Chatbot' : 'new';
	await buildFeature(
		req,
		planFromAi({ title: 'Chatbot', summary: 'Chats with the AI chatbot, the people in them and what the bot knows.', sidebarCategory: category, steps: missing }),
		{ source: 'wizard' }
	);
	await syncDynamicModels({ app: req?.app, force: true });
	return { built: missing.map(s => s.route) };
};

/**
 * Voice messages are saved with `via: 'voice'` (docs/voice D7). Projects whose Chat messages model was built before the
 * voice agent get the field added here — once, when voice is first turned on. Never throws.
 */
export const ensureViaField = async (req: any) => {
	try {
		const def: any = await ModelDefinition.findOne({ route: CHAT_ROUTES.messages, active: { $ne: false } }, { fields: 1 }).lean();
		if (!def || (def.fields || []).some((f: any) => f.key === 'via')) return;
		const via = STEPS().find(s => s.route === CHAT_ROUTES.messages)!.fields.find((f: any) => f.key === 'via');
		await ModelDefinition.updateOne({ _id: def._id }, { $push: { fields: via } });
		await syncDynamicModels({ app: req?.app, force: true });
	} catch (e: any) {
		console.error('chat messages via field:', e?.message);
	}
};
