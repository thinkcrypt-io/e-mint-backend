import mongoose, { Schema } from 'mongoose';

/**
 * One test conversation with a project's chatbot over the socket (library/functions/chatbot/socket.ts). Mint keeps
 * the history, not the AI: each new message goes to the AI with the turns before it, so RunPod's worker holds no state.
 *
 * Not tenant-scoped on purpose: the socket runs outside a request's project scope, so every query names the user and
 * the project (its address in the panel) itself. Only finished turns are saved — a message the AI never answered
 * isn't kept. Old conversations go after 30 days quiet.
 */
const message = new Schema(
	{
		role: { type: String, enum: ['user', 'assistant'], required: true },
		text: { type: String, required: true, maxlength: 20000 },
		at: { type: Date, default: Date.now },
	},
	{ _id: false }
);

const schema = new Schema<any>(
	{
		user: { type: Schema.Types.ObjectId, required: true, index: true },
		/** The project as the panel addresses it: its publicSlug (or id). */
		project: { type: String, required: true, maxlength: 120 },
		messages: { type: [message], default: [] },
	},
	{ timestamps: true }
);

schema.index({ user: 1, project: 1, updatedAt: -1 });
schema.index({ updatedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

const ChatbotConversation = mongoose.models.ChatbotConversation || mongoose.model('ChatbotConversation', schema);
export default ChatbotConversation;
