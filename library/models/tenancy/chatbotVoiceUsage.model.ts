import mongoose, { Schema } from 'mongoose';
import { tenantScoped } from '../../functions/tenantScope.function.js';

/** Seconds of voice (heard + spoken) a project used on one UTC day — the daily voice limit's counter (docs/voice D6). */
const schema = new Schema<any>(
	{
		day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
		seconds: { type: Number, default: 0 },
	},
	{ timestamps: true }
);

schema.plugin(tenantScoped);
schema.index({ organization: 1, project: 1, day: 1 }, { unique: true });
// A counter older than a month is no use
schema.index({ createdAt: 1 }, { expireAfterSeconds: 40 * 24 * 3600 });

export default mongoose.model<any>('ChatbotVoiceUsage', schema, 'chatbotvoiceusages');
