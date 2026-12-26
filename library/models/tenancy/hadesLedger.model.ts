import mongoose, { Schema } from 'mongoose';

/**
 * Every change to a Hades wallet (docs/hades-panel CREDITS.md "The ledger"). Lines are only ever added. `key` says
 * what caused the line (a gateway's order, a plan's month), so the same cause can't be written twice.
 */
export const LEDGER_KINDS = ['trial', 'topup', 'included', 'reply', 'refund', 'adjust'] as const;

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
	},
	{ timestamps: { createdAt: true, updatedAt: false } }
);

schema.index({ organization: 1, mode: 1, createdAt: -1 });
schema.index({ purchase: 1, kind: 1 });

export default mongoose.model<any>('HadesLedger', schema, 'hades-ledger');
