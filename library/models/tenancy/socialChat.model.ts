import mongoose, { Schema } from 'mongoose';
import { tenantScoped } from '../../functions/tenantScope.function.js';

/**
 * Which Facebook Page or WhatsApp number a saved chat came through (docs/social-connect MB-11), so disconnecting one
 * can delete its chats and no other's. A conversation itself only knows its channel, and a project can have several
 * Pages and numbers. Beside the chat models, not a field on them: those are the project's own to change.
 *
 * `chat` is the conversation's externalId ("messenger:<person>"). The same person writing to two WhatsApp numbers of
 * one project is one conversation, so a chat can have two of these.
 */
const schema = new Schema<any>(
	{
		chat: { type: String, required: true, maxlength: 200 },
		/** The Page id (Messenger and its Instagram) or the WhatsApp phone_number_id. */
		account: { type: String, required: true, maxlength: 40 },
	},
	{ timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

schema.plugin(tenantScoped);
schema.index({ organization: 1, project: 1, chat: 1, account: 1 }, { unique: true });
schema.index({ organization: 1, project: 1, account: 1 });

export default mongoose.model<any>('SocialChat', schema, 'socialchats');
