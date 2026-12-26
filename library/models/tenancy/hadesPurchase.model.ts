import mongoose, { Schema } from 'mongoose';

/**
 * One purchase by a Hades customer (docs/hades-panel HD-24): a credit pack or a plan, at the price the server set.
 * Made when the checkout opens; only the gateway's word (its signed webhook, or its API asked by us) makes it `paid`.
 * A plan paid every month or year is one purchase with an order for each payment. `ref` is what addresses carry.
 */
export const PURCHASE_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const;

const order = new Schema<any>(
	{
		/** Polar's order id, Paddle's transaction id. */
		orderId: { type: String, required: true },
		/** What was paid, in cents, on the same basis as the gateway's refunds. */
		amount: { type: Number, default: 0 },
		currency: { type: String, default: '' },
		at: { type: Date, default: Date.now },
	},
	{ _id: false }
);

const schema = new Schema<any>(
	{
		ref: { type: String, required: true, unique: true },
		organization: { type: Schema.Types.ObjectId, required: true },
		project: { type: Schema.Types.ObjectId, default: null },
		/** The project's address when it was bought: where the buyer goes back to. */
		projectSlug: { type: String, default: '' },
		user: { type: Schema.Types.ObjectId, default: null },
		email: { type: String, default: '' },
		kind: { type: String, enum: ['pack', 'plan'], required: true },
		/** What was sold, as it was then: later price changes don't touch it. */
		name: { type: String, required: true },
		credits: { type: Number, default: 0 },
		plan: { type: Schema.Types.Mixed, default: null },
		/** US cents, before any tax the gateway adds. */
		amount: { type: Number, required: true },
		gateway: { type: String, enum: ['polar', 'paddle'], required: true },
		mode: { type: String, enum: ['sandbox', 'live'], required: true },
		status: { type: String, enum: PURCHASE_STATUSES, default: 'pending' },
		/** Polar's checkout id, Paddle's transaction id. */
		sessionId: { type: String, default: '' },
		checkoutUrl: { type: String, default: '' },
		subscriptionId: { type: String, default: '' },
		customerId: { type: String, default: '' },
		orders: { type: [order], default: [] },
		paidAt: { type: Date, default: null },
		refundedAt: { type: Date, default: null },
		error: { type: String, default: '' },
	},
	{ timestamps: true }
);

schema.index({ organization: 1, createdAt: -1 });
schema.index({ gateway: 1, mode: 1, sessionId: 1 });
schema.index({ gateway: 1, mode: 1, subscriptionId: 1 });
schema.index({ gateway: 1, mode: 1, 'orders.orderId': 1 });
schema.index({ createdAt: -1 });

export default mongoose.model<any>('HadesPurchase', schema, 'hades-purchases');
