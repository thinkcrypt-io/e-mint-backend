import mongoose, { Schema } from 'mongoose';

/**
 * A Facebook Page (and its linked Instagram account) connected to a project through Mint's own Meta app, "Mint
 * Social" (docs/social-connect D4). Meta's one webhook (/public/meta) finds the project from here by the Page's id or
 * the Instagram account's id.
 *
 * Not tenant-scoped on purpose: the webhook must find the project before any scope exists. Every query names the
 * project itself. One Page belongs to one project (unique pageId); moving it is an explicit choice (MB-03).
 */
const schema = new Schema<any>(
	{
		pageId: { type: String, required: true, unique: true, maxlength: 40 },
		pageName: { type: String, default: '', maxlength: 200 },
		pagePicture: { type: String, default: '', maxlength: 1000 },
		/** The Page's linked Instagram professional account, when there is one. */
		igId: { type: String, default: '', maxlength: 40 },
		igUsername: { type: String, default: '', maxlength: 120 },

		organization: { type: Schema.Types.ObjectId, required: true, index: true },
		project: { type: Schema.Types.ObjectId, required: true, index: true },

		/** The Page access token, sealed (lib/crypto/secret). Made from a long-lived user token, so it doesn't expire. */
		pageToken: { type: String, required: true, select: false },
		tokenLast4: { type: String, default: '' },

		connectedBy: { type: Schema.Types.ObjectId },
		connectedAt: { type: Date, default: Date.now },
		/** Who signed in with Facebook (their app-scoped id): the deauthorize callback names them. */
		fbUserId: { type: String, default: '', index: true, maxlength: 40 },

		messenger: { type: Boolean, default: true },
		instagram: { type: Boolean, default: true },
		status: { type: String, enum: ['active', 'token_invalid', 'disconnected'], default: 'active', index: true },

		lastEventAt: { type: Date },
		lastError: { type: String, default: '', maxlength: 300 },
		lastErrorAt: { type: Date },
	},
	{ timestamps: true }
);

schema.index({ igId: 1 }, { partialFilterExpression: { igId: { $gt: '' } } });

export const SocialConnection = mongoose.models.SocialConnection || mongoose.model('SocialConnection', schema);

/**
 * The Pages a person may pick from right after signing in with Facebook (MB-02 → MB-03). Kept 15 minutes; only the
 * person who signed in, in the project they started from, can read or use it. The tokens are sealed.
 */
const page = new Schema(
	{
		id: { type: String, required: true },
		name: { type: String, default: '' },
		picture: { type: String, default: '' },
		token: { type: String, required: true },
		igId: { type: String, default: '' },
		igUsername: { type: String, default: '' },
	},
	{ _id: false }
);

const pendingSchema = new Schema<any>(
	{
		organization: { type: Schema.Types.ObjectId, required: true },
		project: { type: Schema.Types.ObjectId, required: true },
		user: { type: Schema.Types.ObjectId, required: true },
		fbUserId: { type: String, default: '' },
		pages: { type: [page], default: [] },
		createdAt: { type: Date, default: Date.now, expires: 15 * 60 },
	},
	{ versionKey: false }
);

export const SocialConnectPending = mongoose.models.SocialConnectPending || mongoose.model('SocialConnectPending', pendingSchema);

/**
 * A data deletion Meta asked for (docs/social-connect D9): the code Meta shows the person and the status page reads.
 * Holds no personal data — only how many Pages went. Kept 90 days.
 */
const deletionSchema = new Schema<any>(
	{
		code: { type: String, required: true, unique: true },
		pages: { type: Number, default: 0 },
		createdAt: { type: Date, default: Date.now, expires: 90 * 24 * 3600 },
	},
	{ versionKey: false }
);

export const SocialDataDeletion = mongoose.models.SocialDataDeletion || mongoose.model('SocialDataDeletion', deletionSchema);

export default SocialConnection;
