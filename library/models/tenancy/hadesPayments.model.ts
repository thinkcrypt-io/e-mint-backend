import mongoose, { Schema } from 'mongoose';

/**
 * Hades payments (docs/hades-panel HD-24): which gateway takes customers' money for credits and plans (Polar or
 * Paddle), and Thinkcrypt's own account at each, sandbox and live kept apart. Platform data, one document
 * (`key: 'hades'`), set by the super admin (Hades → Payments).
 */

/** One account: a gateway's sandbox or its live side. Keys are sealed (lib/crypto/secret) and never read back. */
const account = new Schema<any>(
	{
		apiKey: { type: String, select: false, default: '' },
		apiKeyLast4: { type: String, default: '' },
		/** What the gateway signs its webhooks with. */
		webhookSecret: { type: String, select: false, default: '' },
		webhookId: { type: String, default: '' },
		/** Paddle's client-side token: made to be public, it opens the checkout in the browser. */
		clientToken: { type: String, default: '' },
		/** Whose account the key belongs to, as the gateway names it. */
		accountId: { type: String, default: '' },
		accountName: { type: String, default: '' },
		/** Polar sells products: the ones made for our packs and plans, by what they are. */
		products: { type: Map, of: String, default: {} },
		/** What still stops this account from selling, in words, from the last check. */
		problems: [String],
		checkedAt: { type: Date, default: null },
	},
	{ _id: false }
);

const gateway = {
	mode: { type: String, enum: ['sandbox', 'live'], default: 'sandbox' },
	sandbox: { type: account, default: () => ({}) },
	live: { type: account, default: () => ({}) },
};

const schema = new Schema<any>(
	{
		key: { type: String, required: true, unique: true, default: 'hades' },
		/** Who takes the money now. none = customers can't buy. */
		gateway: { type: String, enum: ['none', 'polar', 'paddle'], default: 'none' },
		polar: gateway,
		paddle: gateway,
		updatedBy: { type: Schema.Types.ObjectId },
	},
	{ timestamps: true }
);

export default mongoose.model<any>('HadesPayments', schema, 'hades-payments');
