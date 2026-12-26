import mongoose, { Schema } from 'mongoose';

/**
 * An organization's Hades credits and plan (docs/hades-panel D9). Two wallets at most: `live`, and `sandbox` for what
 * was "bought" with test cards, so a sandbox purchase never turns into real credits. Change a balance only through
 * library/functions/hadesPay/wallet.ts, which writes the ledger line with it.
 */

const plan = new Schema<any>(
	{
		purchase: { type: Schema.Types.ObjectId, required: true },
		slug: { type: String, required: true },
		name: { type: String, required: true },
		period: { type: String, enum: ['once', 'month', 'year'], required: true },
		agents: { type: Number, default: 0 },
		websites: { type: Number, default: 0 },
		seats: { type: Number, default: 0 },
		includedCredits: { type: Number, default: 0 },
		status: { type: String, enum: ['active', 'past_due', 'paused', 'ended'], default: 'active' },
		since: { type: Date, required: true },
		/** Paid up to here; null = for life. */
		paidUntil: { type: Date, default: null },
		/** Cancelled, but still paid for until then. */
		ending: { type: Boolean, default: false },
		/** Months of included credits already given. */
		monthsGiven: { type: Number, default: 0 },
		gateway: { type: String, enum: ['polar', 'paddle'], required: true },
		subscriptionId: { type: String, default: '' },
		customerId: { type: String, default: '' },
		/** When the gateway's last subscription news happened: older news arriving later is left out. */
		newsAt: { type: Date, default: null },
	},
	{ _id: false }
);

const schema = new Schema<any>(
	{
		organization: { type: Schema.Types.ObjectId, required: true },
		mode: { type: String, enum: ['sandbox', 'live'], required: true },
		/** Milli-credits (1 credit = 1,000). May go below zero after a refund, or by the last reply before it stopped. */
		balance: { type: Number, default: 0 },
		plan: { type: plan, default: null },
		/** When the trial's credits were given (`live` only). */
		trialAt: { type: Date, default: null },
		/** Milli-credits last added: a fifth of it left is "low". */
		lastAdded: { type: Number, default: 0 },
		/** What its people have been told since then, so each is said once. */
		warned: { type: String, enum: ['', 'low', 'empty'], default: '' },
		/** Keys of the last ledger lines `move` added in, so none is counted twice. */
		applied: { type: [String], default: [], select: false },
	},
	{ timestamps: true }
);

schema.index({ organization: 1, mode: 1 }, { unique: true });
schema.index({ 'plan.gateway': 1, 'plan.subscriptionId': 1 });

export default mongoose.model<any>('HadesWallet', schema, 'hades-wallets');
