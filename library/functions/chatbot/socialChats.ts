import SocialChat from '../../models/tenancy/socialChat.model.js';
import ChatbotSettings from '../../models/tenancy/chatbotSettings.model.js';
import { SocialConnection } from '../../models/tenancy/socialConnection.model.js';
import { WhatsAppConnection } from '../../models/tenancy/whatsappConnection.model.js';
import DeletedRecord from '../../models/deleted-record/model.js';
import History from '../../models/history/model.js';
import RecordComment from '../../models/tenancy/recordComment.model.js';
import TenantNotification from '../../models/tenancy/tenantNotification.model.js';
import AutomationRun from '../../models/tenancy/automationRun.model.js';
import AutomationDue from '../../models/tenancy/automationDue.model.js';
import WebhookDelivery from '../../models/tenancy/webhookDelivery.model.js';
import { chatModels, CHAT_ROUTES, type ChatModels } from './kit.js';

/**
 * The saved chats of one Page or WhatsApp number (docs/social-connect MB-11): how many there are, and deleting them
 * when it's disconnected. Everything here runs inside the project's scope.
 */
export type SocialKind = 'page' | 'whatsapp';
const PREFIX: Record<SocialKind, RegExp> = { page: /^(messenger|instagram):/, whatsapp: /^whatsapp:/ };

/** Remember that a chat came through this Page or number. Best effort: never in the way of an answer. */
export const noteChat = async (chat: string, account?: string) => {
	if (!account) return;
	await SocialChat.updateOne({ chat, account }, { $setOnInsert: { chat, account } }, { upsert: true }).catch((e: any) => {
		if (e?.code !== 11000) console.error('social chat note:', e?.message);
	});
};

/** Another Page (or number) of this project the unmarked chats could belong to — connected, or the project's own app's. */
const hasOther = async (project: string, kind: SocialKind, account: string) => {
	const s: any = await ChatbotSettings.findOne({}, { metaPageId: 1, waPhoneNumberId: 1 }).lean();
	const own = String((kind === 'page' ? s?.metaPageId : s?.waPhoneNumberId) || '');
	if (own && own !== account) return true;
	return !!(kind === 'page'
		? await SocialConnection.exists({ project, pageId: { $ne: account }, status: { $ne: 'disconnected' } })
		: await WhatsAppConnection.exists({ project, phoneNumberId: { $ne: account }, status: { $ne: 'disconnected' } }));
};

/**
 * The chats that go with a Page or number:
 *   ids     its conversations — marked as its own and no other's, plus the older ones below when they can only be its
 *   older   chats from before Mint marked them: counted in `ids` when it's the project's only Page or number
 *   unsure  the same, when the project has another they might belong to: these stay
 *   shared  WhatsApp only: the person also wrote to another of the project's numbers: these stay
 */
const chatsOf = async (m: ChatModels, project: string, kind: SocialKind, account: string) => {
	const notes: any[] = await SocialChat.find({}, { chat: 1, account: 1 }).lean();
	const mine = new Set(notes.filter((n) => n.account === account).map((n) => n.chat));
	const others = new Set(notes.filter((n) => n.account !== account).map((n) => n.chat));
	const convos: any[] = await m.conversations.find({ externalId: PREFIX[kind] }, { externalId: 1 }).lean();
	const own = convos.filter((c) => mine.has(c.externalId) && !others.has(c.externalId));
	const shared = convos.filter((c) => mine.has(c.externalId) && others.has(c.externalId));
	const unmarked = convos.filter((c) => !mine.has(c.externalId) && !others.has(c.externalId));
	const other = unmarked.length ? await hasOther(project, kind, account) : false;
	const picked = other ? own : [...own, ...unmarked];
	return {
		ids: picked.map((c) => c._id),
		chats: picked.map((c) => String(c.externalId)),
		older: other ? 0 : unmarked.length,
		unsure: other ? unmarked.length : 0,
		shared: shared.length,
	};
};

/** What the Disconnect dialog says before anything goes. */
export const countChats = async (project: string, kind: SocialKind, account: string) => {
	const m = await chatModels();
	if (!m) return { chats: 0, older: 0, unsure: 0, shared: 0 };
	const { ids, older, unsure, shared } = await chatsOf(m, project, kind, account);
	return { chats: ids.length, older, unsure, shared };
};

const chunks = <T>(list: T[], size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Everything kept about these records elsewhere: comments, history, trash copies, notifications and the 30-day logs. */
const forgetRecords = async (project: string, ids: any[]) => {
	for (const some of chunks(ids)) {
		const those = { $in: some };
		await Promise.all([
			History.deleteMany({ document: those }),
			RecordComment.deleteMany({ record: those }),
			DeletedRecord.deleteMany({ docId: those }),
			AutomationRun.deleteMany({ record: those }),
			AutomationDue.deleteMany({ record: those }),
			WebhookDelivery.deleteMany({ record: { $in: some.map(String) } }),
			TenantNotification.deleteMany({ project, record: those }),
		]);
	}
};

/**
 * Deletes a Page's or number's chats for good: the conversations (with the contact details on them), every message,
 * and what's kept about them elsewhere — no trash, no undo. Messages go before their conversation, so a run that
 * stops halfway finds the rest again next time.
 */
export const deleteChats = async (project: string, kind: SocialKind, account: string) => {
	const m = await chatModels();
	if (!m) return 0;
	const { ids, chats } = await chatsOf(m, project, kind, account);
	for (const some of chunks(ids, 200)) {
		const inThese = { conversation: { $in: some } };
		const messages: any[] = await m.messages.find(inThese, { _id: 1 }).lean();
		await forgetRecords(project, messages.map((x) => x._id));
		// Messages someone deleted one by one are still in the trash with their text
		await DeletedRecord.deleteMany({ route: CHAT_ROUTES.messages, 'doc.conversation': { $in: some } });
		await m.messages.deleteMany(inThese);
		await forgetRecords(project, some);
		await m.conversations.deleteMany({ _id: { $in: some } });
	}
	await SocialChat.deleteMany({ account });
	return chats.length;
};
