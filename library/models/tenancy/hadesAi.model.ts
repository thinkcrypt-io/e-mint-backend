import mongoose, { Schema } from 'mongoose';

/**
 * Hades AI (docs/hades-panel HD-31): Thinkcrypt's own Anthropic key and the model every agent on "Hades AI" answers
 * with. Platform data, one document (`key: 'hades'`), set by the super admin (Hades → Hades AI).
 */
const schema = new Schema<any>(
	{
		key: { type: String, required: true, unique: true, default: 'hades' },
		aiModel: { type: String, trim: true, maxlength: 120, default: '' },
		/** Sealed (lib/crypto/secret). Never read back to any panel. */
		apiKey: { type: String, select: false, default: '' },
		apiKeyLast4: { type: String, default: '' },
		updatedBy: { type: Schema.Types.ObjectId },
	},
	{ timestamps: true }
);

export default mongoose.model<any>('HadesAi', schema, 'hades-ai');
