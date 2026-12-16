import mongoose, { Schema } from 'mongoose';

/**
 * Hades pricing (docs/hades-panel CREDITS.md): what customers pay and how a reply turns into credits. Platform data,
 * one document (`key: 'hades'`), kept by the super admin on two pages:
 *
 * - Hades → Plans & fees: the plans (the basic fee), the credit packs and how long bought credits last.
 * - Hades → Token pricing: VAT, overhead, gateway fee, markup, the credit's price, and each model's price per million
 *   tokens. Saving it raises `version`, which each reply's ledger line keeps (HD-23) so an old charge can be explained.
 *
 * Until it is saved the defaults in library/functions/hadesPricing.function.ts apply.
 */

const plan = new Schema<any>(
	{
		slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 60, match: /^[a-z0-9-]+$/ },
		name: { type: String, required: true, trim: true, maxlength: 80 },
		tagline: { type: String, trim: true, maxlength: 160, default: '' },
		/** trial = free for `trialDays`; once = lifetime; month / year = a fee each period. */
		period: { type: String, enum: ['trial', 'once', 'month', 'year'], default: 'once' },
		priceUsd: { type: Number, min: 0, default: 0 },
		priceBdt: { type: Number, min: 0, default: 0 },
		trialDays: { type: Number, min: 0, default: 0 },
		agents: { type: Number, min: 0, default: 1 },
		websites: { type: Number, min: 0, default: 1 },
		seats: { type: Number, min: 0, default: 1 },
		/** Hades credits the plan gives each month (for a trial: once, at sign-up). */
		includedCredits: { type: Number, min: 0, default: 0 },
		features: [{ type: String, trim: true, maxlength: 160 }],
		active: { type: Boolean, default: true },
	},
	{ _id: false }
);

const pack = new Schema<any>(
	{
		credits: { type: Number, required: true, min: 1 },
		priceUsd: { type: Number, min: 0, default: 0 },
		priceBdt: { type: Number, min: 0, default: 0 },
		active: { type: Boolean, default: true },
	},
	{ _id: false }
);

/** US dollars per million tokens, as the provider's price page gives them. */
const price = {
	input: { type: Number, min: 0, default: 0 },
	cacheWrite5m: { type: Number, min: 0, default: 0 },
	cacheWrite1h: { type: Number, min: 0, default: 0 },
	cacheRead: { type: Number, min: 0, default: 0 },
	output: { type: Number, min: 0, default: 0 },
};

const modelPrice = new Schema<any>(
	{
		model: { type: String, required: true, trim: true, maxlength: 120 },
		label: { type: String, trim: true, maxlength: 80, default: '' },
		provider: { type: String, enum: ['anthropic', 'openai', 'gemini', 'runpod'], default: 'anthropic' },
		...price,
		/** Prompts over this many tokens are billed at `long` for the whole request (Haiku 5.5: 100,000). 0 = no step. */
		longAbove: { type: Number, min: 0, default: 0 },
		long: new Schema(price, { _id: false }),
	},
	{ _id: false }
);

const schema = new Schema<any>(
	{
		key: { type: String, required: true, unique: true, default: 'hades' },
		plans: [plan],
		packs: [pack],
		/** Bought credits last this many months. 0 = they never expire. */
		creditExpiryMonths: { type: Number, min: 0, default: 12 },
		vatRate: { type: Number, min: 0, max: 1, default: 0.15 },
		overheadRate: { type: Number, min: 0, max: 5, default: 0.2 },
		gatewayRate: { type: Number, min: 0, max: 0.5, default: 0.03 },
		markup: { type: Number, min: 1, max: 20, default: 2.5 },
		creditUsd: { type: Number, min: 0.0001, default: 0.01 },
		creditBdt: { type: Number, min: 0, default: 1.25 },
		models: [modelPrice],
		/** Raised on each Token pricing save. */
		version: { type: Number, default: 1 },
		plansUpdatedAt: Date,
		tokensUpdatedAt: Date,
		updatedBy: { type: Schema.Types.ObjectId },
	},
	{ timestamps: true }
);

export default mongoose.model<any>('HadesPricing', schema, 'hades-pricing');
