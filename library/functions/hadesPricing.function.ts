import HadesPricing from '../models/tenancy/hadesPricing.model.js';

/**
 * Hades pricing (docs/hades-panel CREDITS.md): the defaults, the super admin's saves, and the one formula that turns
 * a reply's tokens into credits. HD-23's metering calls `creditsFor`; the Token pricing page shows the same numbers.
 *
 *   credits = provider cost × (1 + VAT) × (1 + overhead) × markup ÷ (1 − gateway fee) ÷ the credit's price
 */

export type Usage = { input?: number; cacheWrite5m?: number; cacheWrite1h?: number; cacheRead?: number; output?: number };
const KINDS = ['input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output'] as const;

/** Anthropic's prices on 2026-12-27 (platform.claude.com/docs/en/about-claude/pricing), US$ per million tokens. */
export const DEFAULT_MODELS = [
	{
		model: 'claude-haiku-5-5',
		label: 'Claude Haiku 5.5',
		provider: 'anthropic',
		input: 0.1,
		cacheWrite5m: 0.125,
		cacheWrite1h: 0.2,
		cacheRead: 0.01,
		output: 0.5,
		longAbove: 100_000,
		long: { input: 0.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05, output: 2.5 },
	},
	{ model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic', input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10, longAbove: 0 },
	{ model: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', provider: 'anthropic', input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10, longAbove: 0 },
	{ model: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20, longAbove: 0 },
	{ model: 'claude-opus-5-6', label: 'Claude Opus 5.6', provider: 'anthropic', input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20, longAbove: 0 },
];

/** The website's plans (mint-ai-website content/plans.json) until the super admin saves their own. */
export const DEFAULT_PLANS = [
	{ slug: 'trial', name: '7-day trial', tagline: 'Every skill, free for 7 days', period: 'trial', priceUsd: 0, priceBdt: 0, trialDays: 7, agents: 1, websites: 1, seats: 2, includedCredits: 100, features: ['Every skill unlocked', 'Runs on Hades credits — no key needed', 'Website chat, Messenger & Instagram', 'Onboarding with our team', 'No card needed'], active: true },
	{ slug: 'lifetime-solo', name: 'Lifetime Solo', tagline: 'One business, one website', period: 'once', priceUsd: 199, priceBdt: 0, trialDays: 0, agents: 1, websites: 1, seats: 2, includedCredits: 0, features: ['All six skills', 'Credits or your own AI key', 'Knowledge from documents, websites & records', 'Website chat, Messenger & Instagram', 'One-click install', 'Lead inbox & team hand-over', 'Updates for life'], active: true },
	{ slug: 'lifetime-growth', name: 'Lifetime Growth', tagline: 'More brands, more people', period: 'once', priceUsd: 399, priceBdt: 0, trialDays: 0, agents: 3, websites: 3, seats: 5, includedCredits: 0, features: ['Everything in Solo', '3 Hades agents for 3 brands or sites', '5 team seats', 'Priority support'], active: true },
	{ slug: 'lifetime-agency', name: 'Lifetime Agency', tagline: 'Agents for your clients', period: 'once', priceUsd: 899, priceBdt: 0, trialDays: 0, agents: 10, websites: 10, seats: 15, includedCredits: 0, features: ['Everything in Growth', '10 Hades agents for 10 clients', '15 team seats', 'Onboarding call with our team', 'Priority support'], active: true },
];

export const DEFAULT_PACKS = [
	{ credits: 1000, priceUsd: 10, priceBdt: 1250, active: true },
	{ credits: 5000, priceUsd: 45, priceBdt: 5625, active: true },
	{ credits: 20000, priceUsd: 160, priceBdt: 20000, active: true },
];

const DEFAULTS = {
	plans: DEFAULT_PLANS,
	packs: DEFAULT_PACKS,
	creditExpiryMonths: 12,
	vatRate: 0.15,
	overheadRate: 0.2,
	gatewayRate: 0.03,
	markup: 2.5,
	creditUsd: 0.01,
	creditBdt: 1.25,
	models: DEFAULT_MODELS,
	version: 1,
};

/** The saved pricing over the defaults: a part never saved (plans, models) stays on its default. */
export const hadesPricing = async () => {
	const doc: any = await HadesPricing.findOne({ key: 'hades' }).lean();
	if (!doc) return { ...DEFAULTS, saved: false, plansUpdatedAt: null, tokensUpdatedAt: null };
	const pick = (k: keyof typeof DEFAULTS) => (doc[k] === undefined || doc[k] === null ? DEFAULTS[k] : doc[k]);
	return {
		plans: doc.plansUpdatedAt ? doc.plans : DEFAULT_PLANS,
		packs: doc.plansUpdatedAt ? doc.packs : DEFAULT_PACKS,
		creditExpiryMonths: pick('creditExpiryMonths'),
		vatRate: pick('vatRate'),
		overheadRate: pick('overheadRate'),
		gatewayRate: pick('gatewayRate'),
		markup: pick('markup'),
		creditUsd: pick('creditUsd'),
		creditBdt: pick('creditBdt'),
		models: doc.tokensUpdatedAt ? doc.models : DEFAULT_MODELS,
		version: doc.version || 1,
		saved: true,
		plansUpdatedAt: doc.plansUpdatedAt || null,
		tokensUpdatedAt: doc.tokensUpdatedAt || null,
	};
};

export const saveHadesPlans = async ({ plans, packs, creditExpiryMonths, by }: any) => {
	await HadesPricing.findOneAndUpdate(
		{ key: 'hades' },
		{ $set: { plans, packs, creditExpiryMonths, plansUpdatedAt: new Date(), updatedBy: by } },
		{ upsert: true, setDefaultsOnInsert: true, runValidators: true }
	);
	return hadesPricing();
};

export const saveHadesTokens = async ({ by, ...set }: any) => {
	await HadesPricing.findOneAndUpdate(
		{ key: 'hades' },
		{ $set: { ...set, tokensUpdatedAt: new Date(), updatedBy: by }, $inc: { version: 1 } },
		{ upsert: true, setDefaultsOnInsert: true, runValidators: true }
	);
	return hadesPricing();
};

/** What the Hades website shows (GET /public/hades-plans): the offered plans only, never the costs or the markup. */
export const publicHadesPlans = async () =>
	(await hadesPricing()).plans
		.filter((p: any) => p.active !== false)
		.map(({ slug, name, tagline, period, priceUsd, priceBdt, trialDays, agents, websites, seats, includedCredits, features }: any) => ({
			slug,
			name,
			tagline,
			period,
			priceUsd,
			priceBdt,
			trialDays,
			agents,
			websites,
			seats,
			includedCredits,
			features,
		}));

/** What one US dollar of provider cost is charged as, in dollars, before turning into credits. */
export const chargeFactor = (p: { vatRate: number; overheadRate: number; gatewayRate: number; markup: number }) =>
	((1 + p.vatRate) * (1 + p.overheadRate) * p.markup) / (1 - p.gatewayRate);

/**
 * One reply's charge. The prompt is everything sent (input + cache writes + cache reads); past the model's step the
 * whole request is at the long-prompt price. Credits come back as milli-credits too, which is what the wallet keeps.
 * A model with no price row costs nothing here, so Hades AI doesn't run on one once credits are for sale (metering.ts).
 */
export const creditsFor = (usage: Usage, modelId: string, p: any) => {
	const row = (p.models || []).find((m: any) => m.model === modelId);
	if (!row) return { priced: false, apiCostUsd: 0, credits: 0, milliCredits: 0, long: false };
	const prompt = (usage.input || 0) + (usage.cacheWrite5m || 0) + (usage.cacheWrite1h || 0) + (usage.cacheRead || 0);
	const long = !!row.longAbove && prompt > row.longAbove && !!row.long;
	const rates = long ? row.long : row;
	const apiCostUsd = KINDS.reduce((sum, k) => sum + ((usage[k] || 0) * (rates[k] || 0)) / 1e6, 0);
	const credits = (apiCostUsd * chargeFactor(p)) / p.creditUsd;
	return { priced: true, apiCostUsd, credits, milliCredits: Math.ceil(credits * 1000), long };
};

/**
 * The charge for several calls. Each is priced on its own, as the provider does (the long-prompt price depends on one
 * call's prompt), and only their sum is rounded.
 */
export const priceCalls = (calls: Usage[], modelId: string, p: any) => {
	const usage = { input: 0, cacheWrite5m: 0, cacheRead: 0, output: 0 };
	let priced = true;
	let apiCostUsd = 0;
	let credits = 0;
	for (const c of calls) {
		const r = creditsFor(c, modelId, p);
		priced = priced && r.priced;
		apiCostUsd += r.apiCostUsd;
		credits += r.credits;
		for (const k of Object.keys(usage) as (keyof typeof usage)[]) usage[k] += c[k] || 0;
	}
	// The small step back keeps 0.1 + 0.2 from rounding up to a milli-credit nobody used.
	return { priced, usage, apiCostUsd, credits, milliCredits: Math.max(0, Math.ceil(credits * 1000 - 1e-6)) };
};
