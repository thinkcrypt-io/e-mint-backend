import mongoose, { Schema } from 'mongoose';

/**
 * Every change to a Hades wallet (docs/hades-panel CREDITS.md "The ledger"). Lines are only ever added. `key` says
 * what caused the line (a gateway's order, a plan's month), so the same cause can't be written twice.
 */
export const LEDGER_KINDS = ['trial', 'topup', 'included', 'reply', 'analysis', 'knowledge', 'refund', 'adjust'] as const;

/** Tokens of each kind, over every call the reply or analysis took. */
const usage = new Schema<any>(
	{ input: { type: Number, default: 0 }, cacheWrite5m: { type: Number, default: 0 }, cacheRead: { type: Number, default: 0 }, output: { type: Number, default: 0 } },
	{ _id: false }
);

const schema = new Schema<any>(
	{
		key: { type: String, required: true, unique: true },
		organization: { type: Schema.Types.ObjectId, required: true },
		mode: { type: String, enum: ['sandbox', 'live'], required: true },
		kind: { type: String, enum: LEDGER_KINDS, required: true },
		/** Milli-credits in (+) or out (−). */
		amount: { type: Number, required: true },
		purchase: { type: Schema.Types.ObjectId, default: null },
		orderId: { type: String, default: '' },
		note: { type: String, default: '' },
		/** Bought credits last this long (Plans & fees); null = no end. */
		expiresAt: { type: Date, default: null },
		/* What a `reply`, `analysis` or `knowledge` line was for and how its price came about, so a charge can be explained later. */
		project: { type: Schema.Types.ObjectId },
		conversation: { type: Schema.Types.ObjectId },
		provider: { type: String },
		model: { type: String },
		calls: { type: Number },
		usage: { type: usage, default: undefined },
		apiCostUsd: { type: Number },
		/** Milli-credits it was worth. `amount` can be less while credits can't be bought (metering.ts). */
		price: { type: Number },
		pricingVersion: { type: Number },
	},
	{ timestamps: { createdAt: true, updatedAt: false } }
);

schema.index({ organization: 1, mode: 1, createdAt: -1 });
schema.index({ purchase: 1, kind: 1 });

export default mongoose.model<any>('HadesLedger', schema, 'hades-ledger');
