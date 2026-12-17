import mongoose, { Schema } from 'mongoose';

/**
 * Hades AI (docs/hades-panel HD-31): the AI every agent on "Hades AI" answers with (Anthropic, OpenAI, Gemini or the
 * RunPod model), with Thinkcrypt's own key and model for each. Platform data, one document (`key: 'hades'`), set by the super admin (Hades → Hades AI).
 */
const schema = new Schema<any>(
	{
		key: { type: String, required: true, unique: true, default: 'hades' },
		/** The AI Hades AI answers with. Its key missing → the RunPod model. */
		provider: { type: String, enum: ['anthropic', 'openai', 'gemini', 'runpod'], default: 'anthropic' },
		/** Anthropic's model and key (the names are HD-31's, from when Anthropic was the only choice). */
		aiModel: { type: String, trim: true, maxlength: 120, default: '' },
		/** Sealed (lib/crypto/secret). Never read back to any panel. Same for the other keys. */
		apiKey: { type: String, select: false, default: '' },
		apiKeyLast4: { type: String, default: '' },
		openaiModel: { type: String, trim: true, maxlength: 120, default: '' },
		openaiKey: { type: String, select: false, default: '' },
		openaiKeyLast4: { type: String, default: '' },
		geminiModel: { type: String, trim: true, maxlength: 120, default: '' },
		geminiKey: { type: String, select: false, default: '' },
		geminiKeyLast4: { type: String, default: '' },
		/** The most replies one Hades agent gives a day on Hades AI, whatever its own "replies a day" says (HD-34). */
		dailyCap: { type: Number, min: 1, max: 1000000, default: 500 },
		updatedBy: { type: Schema.Types.ObjectId },
	},
	{ timestamps: true }
);

export default mongoose.model<any>('HadesAi', schema, 'hades-ai');
