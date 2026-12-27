import mongoose, { Schema } from 'mongoose';

/**
 * A WhatsApp Business number connected to a project through Mint's own Meta app, "Mint Social"
 * (docs/social-connect/WHATSAPP.md W4). Meta's one webhook (/public/meta, object whatsapp_business_account) finds the
 * project from here by the number's phone_number_id.
 *
 * Not tenant-scoped on purpose: the webhook must find the project before any scope exists. One number belongs to one
 * project (unique phoneNumberId); moving it is an explicit choice.
 */
const schema = new Schema<any>(
	{
		phoneNumberId: { type: String, required: true, unique: true, maxlength: 40 },
		wabaId: { type: String, required: true, index: true, maxlength: 40 },
		/** As Meta shows it, e.g. "+880 1711-000000". */
		number: { type: String, default: '', maxlength: 40 },
		/** The business's verified display name. */
		name: { type: String, default: '', maxlength: 200 },
		quality: { type: String, default: '', maxlength: 20 },

		organization: { type: Schema.Types.ObjectId, required: true, index: true },
		project: { type: Schema.Types.ObjectId, required: true, index: true },

		/** The Embedded Signup business token, sealed (lib/crypto/secret). It doesn't expire. */
		token: { type: String, required: true, select: false },
		tokenLast4: { type: String, default: '' },

		connectedBy: { type: Schema.Types.ObjectId },
		connectedAt: { type: Date, default: Date.now },
		/** Who signed in with Facebook (their app-scoped id): the deauthorize callback names them. */
		fbUserId: { type: String, default: '', index: true, maxlength: 40 },

		on: { type: Boolean, default: true },
		status: { type: String, enum: ['active', 'token_invalid', 'disconnected'], default: 'active', index: true },

		lastEventAt: { type: Date },
		lastError: { type: String, default: '', maxlength: 300 },
		lastErrorAt: { type: Date },
	},
	{ timestamps: true }
);

export const WhatsAppConnection = mongoose.models.WhatsAppConnection || mongoose.model('WhatsAppConnection', schema);

/** The numbers a person may pick from right after Embedded Signup. Kept 15 minutes; the token is sealed. */
const number = new Schema(
	{
		id: { type: String, required: true },
		wabaId: { type: String, required: true },
		wabaName: { type: String, default: '' },
		number: { type: String, default: '' },
		name: { type: String, default: '' },
		quality: { type: String, default: '' },
		/** Meta's code_verification_status / status, to tell an unverified number. */
		verified: { type: Boolean, default: true },
	},
	{ _id: false }
);

const pendingSchema = new Schema<any>(
	{
		organization: { type: Schema.Types.ObjectId, required: true },
		project: { type: Schema.Types.ObjectId, required: true },
		user: { type: Schema.Types.ObjectId, required: true },
		fbUserId: { type: String, default: '' },
		token: { type: String, required: true },
		numbers: { type: [number], default: [] },
		createdAt: { type: Date, default: Date.now, expires: 15 * 60 },
	},
	{ versionKey: false }
);

export const WhatsAppPending = mongoose.models.WhatsAppPending || mongoose.model('WhatsAppPending', pendingSchema);

export default WhatsAppConnection;
