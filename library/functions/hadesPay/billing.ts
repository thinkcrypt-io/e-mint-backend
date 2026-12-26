import crypto from 'crypto';
import HadesLedger from '../../models/tenancy/hadesLedger.model.js';
import HadesPurchase from '../../models/tenancy/hadesPurchase.model.js';
import HadesWallet from '../../models/tenancy/hadesWallet.model.js';
import Organization from '../../models/tenancy/organization.model.js';
import { hadesUrl } from '../hades.function.js';
import { hadesPricing } from '../hadesPricing.function.js';
import { TenancyError } from '../tenancy.function.js';
import { accountOf, client, payPage, rememberProduct, selling } from './settings.js';
import { GATEWAY_NAME, Gateway, GatewayEvent, Item, Mode, Paid, Refunded, Subscription } from './types.js';
import { creditUse } from './metering.js';
import { addPeriod, giveIncluded, liveWallet, move, planRuns, walletOf } from './wallet.js';

/**
 * Buying Hades credits and plans (docs/hades-panel HD-24). The server names the price, the gateway takes the money,
 * and only the gateway's word gives anything: its signed webhook, or its API when we ask. Both end in `settle`, which
 * can run any number of times for one payment.
 */

const cents = (usd: number) => Math.round(Number(usd || 0) * 100);
/** Both gateways refuse less than this. */
const MIN_CENTS = 100;

/* ------------------------------------------------------- what's on sale */

const packsOnSale = (p: any) => (p.packs || []).filter((x: any) => x.active !== false && cents(x.priceUsd) >= MIN_CENTS);
const plansOnSale = (p: any) => (p.plans || []).filter((x: any) => x.active !== false && x.period !== 'trial' && cents(x.priceUsd) >= MIN_CENTS);

const purchaseView = (p: any) => ({
	ref: p.ref,
	kind: p.kind,
	name: p.name,
	credits: p.credits,
	period: p.plan?.period || null,
	amountUsd: p.amount / 100,
	gateway: p.gateway,
	mode: p.mode,
	status: p.status,
	payments: (p.orders || []).length,
	createdAt: p.createdAt,
	paidAt: p.paidAt,
});

const planView = (plan: any) =>
	plan && {
		slug: plan.slug,
		name: plan.name,
		period: plan.period,
		status: planRuns(plan) || plan.status === 'paused' ? plan.status : 'ended',
		runs: planRuns(plan),
		since: plan.since,
		paidUntil: plan.paidUntil,
		ending: plan.ending,
		agents: plan.agents,
		websites: plan.websites,
		seats: plan.seats,
		includedCredits: plan.includedCredits,
	};

/** GET hades/billing: the balance and what uses it, the plan, what can be bought and what was. */
export const billingView = async (organization: any, tz?: string) => {
	const [sale, pricing] = await Promise.all([selling(), hadesPricing()]);
	// With no gateway on, what was really paid for is what counts.
	const mode: Mode = sale?.mode || 'live';
	const live = await liveWallet(organization, pricing);
	const wallet = mode === 'live' ? live : await giveIncluded(await walletOf(organization, mode));
	const purchases = await HadesPurchase.find({ organization, mode, $or: [{ status: { $ne: 'pending' } }, { createdAt: { $gt: new Date(Date.now() - 24 * 3600 * 1000) } }] })
		.sort({ createdAt: -1 })
		.limit(50)
		.lean();
	return {
		/** null = nothing can be bought now. */
		gateway: sale ? { id: sale.gateway, name: GATEWAY_NAME[sale.gateway], mode } : null,
		/** What Hades AI runs on. */
		credits: live.balance / 1000,
		/** In the sandbox only: what was "bought" with test cards. Hades never uses these. */
		testCredits: mode === 'sandbox' ? wallet.balance / 1000 : null,
		use: await creditUse(organization, live.balance, tz),
		plan: planView(wallet.plan),
		canManage: !!wallet.plan?.customerId || purchases.some((p: any) => p.customerId),
		packs: packsOnSale(pricing).map((p: any) => ({ credits: p.credits, priceUsd: p.priceUsd })),
		plans: plansOnSale(pricing).map(({ slug, name, tagline, period, priceUsd, agents, websites, seats, includedCredits, features }: any) => ({
			slug, name, tagline, period, priceUsd, agents, websites, seats, includedCredits, features,
		})),
		creditExpiryMonths: pricing.creditExpiryMonths,
		purchases: purchases.map(purchaseView),
	};
};

/* -------------------------------------------------------------- checkout */

export type Want = { kind: 'pack'; credits: number; priceUsd: number } | { kind: 'plan'; slug: string; priceUsd: number };

const CHANGED = 'The price just changed. Reload the page to see the new one.';

const pickItem = async (organization: any, mode: Mode, want: Want): Promise<{ item: Item; credits: number; plan: any }> => {
	const pricing = await hadesPricing();
	if (want.kind === 'pack') {
		const same = packsOnSale(pricing).filter((p: any) => p.credits === want.credits);
		if (!same.length) throw new TenancyError(404, 'That credit pack isn’t sold any more.');
		const pack = same.find((p: any) => cents(p.priceUsd) === cents(want.priceUsd));
		if (!pack) throw new TenancyError(409, CHANGED, 'price_changed');
		const name = `${pack.credits.toLocaleString('en-US')} Hades credits`;
		return { item: { key: `pack-${pack.credits}`, name, description: 'Credits for replies on Hades AI', cents: cents(pack.priceUsd), interval: null }, credits: pack.credits, plan: null };
	}
	const plan = plansOnSale(pricing).find((p: any) => p.slug === want.slug);
	if (!plan) throw new TenancyError(404, 'That plan isn’t sold any more.');
	if (cents(plan.priceUsd) !== cents(want.priceUsd)) throw new TenancyError(409, CHANGED, 'price_changed');
	const now = (await walletOf(organization, mode)).plan;
	if (planRuns(now)) {
		if (now.slug === plan.slug && !now.ending) throw new TenancyError(409, `You already have ${now.name}.`, 'plan_active');
		// Two subscriptions would both keep charging.
		if (now.subscriptionId && !now.ending) throw new TenancyError(409, `Cancel ${now.name} under Manage billing first, then pick the new plan.`, 'plan_active');
	}
	const { slug, name, tagline, period, agents, websites, seats, includedCredits } = plan;
	return {
		item: { key: `plan-${slug}`, name: `Hades ${name}`, description: tagline || '', cents: cents(plan.priceUsd), interval: period === 'once' ? null : period },
		credits: 0,
		plan: { slug, name, period, agents, websites, seats, includedCredits },
	};
};

const billingPage = (slug: string) => `${hadesUrl()}/${slug}/billing`;

/** Opens a checkout at the chosen gateway and answers with where to send the buyer. */
export const startCheckout = async ({ project, user, ip, want }: { project: any; user: any; ip: string; want: Want }) => {
	const sale = await selling();
	if (!sale) throw new TenancyError(409, 'Buying isn’t open right now.', 'not_selling');
	const { gateway, mode, account } = sale;
	const organization = project.organization?._id || project.organization;
	const { item, credits, plan } = await pickItem(organization, mode, want);
	const ref = `hp_${crypto.randomBytes(12).toString('hex')}`;
	const doc: any = await HadesPurchase.create({
		ref,
		organization,
		project: project._id,
		projectSlug: project.publicSlug,
		user: user?._id,
		email: user?.email || '',
		kind: want.kind,
		name: item.name,
		credits,
		plan,
		amount: item.cents,
		gateway,
		mode,
	});
	try {
		const back = billingPage(project.publicSlug);
		const s = await client[gateway].checkout(
			account,
			{ item, ref, organization: String(organization), email: user?.email || '', ip, successUrl: `${back}?paid=${ref}`, backUrl: back, payPage: payPage(mode) },
			rememberProduct(gateway, mode)
		);
		await HadesPurchase.updateOne({ _id: doc._id }, { $set: { sessionId: s.sessionId, checkoutUrl: s.url } });
		return { ref, url: s.url };
	} catch (e: any) {
		// The reason is the super admin's to read (Hades → Payments); the buyer can't do anything with it.
		console.error(`hades checkout (${gateway} ${mode}):`, e?.message);
		await HadesPurchase.updateOne({ _id: doc._id }, { $set: { status: 'failed', error: String(e?.message || 'Unknown error').slice(0, 500) } });
		throw new TenancyError(502, 'The payment page didn’t open. Try again in a moment.', 'gateway_failed');
	}
};

/* -------------------------------------------------------------- settling */

const keyOf = (p: { gateway: string; mode: string }, orderId: string, what: string) => `${p.gateway}:${p.mode}:${orderId}:${what}`;

/** A pack's credits, or a plan started or paid for another period. */
const settlePaid = async (gateway: Gateway, mode: Mode, e: Paid) => {
	const at = { gateway, mode };
	let purchase: any = e.sessionId ? await HadesPurchase.findOne({ ...at, sessionId: e.sessionId }).lean() : null;
	// The first payment names the checkout; the ones after it only name the subscription.
	if (!purchase && e.subscriptionId) purchase = await HadesPurchase.findOne({ ...at, subscriptionId: e.subscriptionId }).lean();
	// Something else sold on the same account.
	if (!purchase) return 'unknown';
	if (purchase.orders.some((o: any) => o.orderId === e.orderId)) return 'already';
	const first = purchase.orders.length === 0;
	if (first && e.itemCents !== null && e.itemCents !== purchase.amount) {
		const error = `${GATEWAY_NAME[gateway]} was paid for something else (order ${e.orderId}). Nothing was given: refund it there.`;
		console.error(`hades payment ${purchase.ref}:`, error);
		await HadesPurchase.updateOne({ _id: purchase._id }, { $set: { status: 'failed', error } });
		return 'mismatch';
	}

	// What was bought first, the purchase's own record last: if this stops half way, the next try does all of it again.
	if (purchase.kind === 'pack') {
		const { creditExpiryMonths } = await hadesPricing();
		const expiresAt = creditExpiryMonths ? new Date(e.at) : null;
		if (expiresAt) expiresAt.setUTCMonth(expiresAt.getUTCMonth() + creditExpiryMonths);
		await move({
			key: keyOf(at, e.orderId, 'paid'),
			organization: purchase.organization,
			mode,
			kind: 'topup',
			amount: purchase.credits * 1000,
			purchase: purchase._id,
			orderId: e.orderId,
			note: `${purchase.name}, $${(purchase.amount / 100).toFixed(2)} by ${GATEWAY_NAME[gateway]}`,
			expiresAt,
		});
	} else {
		const wallet = await walletOf(purchase.organization, mode);
		const mine = String(wallet.plan?.purchase || '') === String(purchase._id);
		const paidUntil = purchase.plan.period === 'once' ? null : e.periodEnd || addPeriod(e.at, purchase.plan.period);
		// Its credits come with each payment when it's paid monthly, else month by month (giveIncluded).
		const monthly = () =>
			purchase.plan.period === 'month' && purchase.plan.includedCredits
				? move({
						key: keyOf(at, e.orderId, 'included'),
						organization: purchase.organization,
						mode,
						kind: 'included',
						amount: purchase.plan.includedCredits * 1000,
						purchase: purchase._id,
						orderId: e.orderId,
						note: `${purchase.plan.name}: credits for the month`,
					})
				: null;
		// A payment for a plan that has since been replaced doesn't bring it back.
		if (first && !mine)
			await HadesWallet.updateOne(
				{ _id: wallet._id },
				{
					$set: {
						plan: { ...purchase.plan, purchase: purchase._id, status: 'active', since: e.at, paidUntil, ending: false, monthsGiven: 0, gateway, subscriptionId: e.subscriptionId, customerId: e.customerId, newsAt: null },
					},
				}
			);
		// Late or ended is the subscription's own news to change (settleSubscription).
		else if (mine && paidUntil) await HadesWallet.updateOne({ _id: wallet._id, 'plan.purchase': purchase._id }, { $max: { 'plan.paidUntil': paidUntil } });
		await monthly();
		await giveIncluded(await walletOf(purchase.organization, mode));
	}

	await HadesPurchase.updateOne(
		{ _id: purchase._id, 'orders.orderId': { $ne: e.orderId } },
		{
			$push: { orders: { orderId: e.orderId, amount: e.amount, currency: e.currency, at: e.at } },
			$set: {
				status: 'paid',
				error: '',
				...(!purchase.paidAt && { paidAt: e.at }),
				...(e.subscriptionId && { subscriptionId: e.subscriptionId }),
				...(e.customerId && { customerId: e.customerId }),
			},
		}
	);
	return 'paid';
};

/** Takes back a refunded pack's credits, in proportion; ends a lifetime plan refunded in full. */
const settleRefund = async (gateway: Gateway, mode: Mode, e: Refunded) => {
	const at = { gateway, mode };
	const purchase: any = await HadesPurchase.findOne({ ...at, 'orders.orderId': e.orderId }).lean();
	if (!purchase) return 'unknown';
	const order = purchase.orders.find((o: any) => o.orderId === e.orderId);
	let full = e.full;
	if (purchase.kind === 'pack') {
		const bought = purchase.credits * 1000;
		const key = keyOf(at, e.orderId, `refund:${e.refundId}`);
		const lines: any[] = await HadesLedger.find({ purchase: purchase._id, kind: 'refund' }, { amount: 1, key: 1 }).lean();
		const again = lines.find(l => l.key === key);
		const taken = lines.reduce((n, l) => n - l.amount, 0);
		const share = full ? bought : order.amount > 0 ? Math.round((bought * Math.min(e.amount, order.amount)) / order.amount) : 0;
		const amount = again ? -again.amount : Math.min(full || e.cumulative ? share - taken : share, bought - taken);
		if (amount > 0)
			await move({ key, organization: purchase.organization, mode, kind: 'refund', amount: -amount, purchase: purchase._id, orderId: e.orderId, note: `${purchase.name} refunded by ${GATEWAY_NAME[gateway]}` });
		full = full || (!again && taken + amount >= bought);
	} else if (full && purchase.plan.period === 'once')
		await HadesWallet.updateOne({ organization: purchase.organization, mode, 'plan.purchase': purchase._id }, { $set: { 'plan.status': 'ended' } });
	// A subscription refunded for one period goes on until the gateway says it ended.
	if (full && (purchase.kind === 'pack' || purchase.plan.period === 'once')) await HadesPurchase.updateOne({ _id: purchase._id }, { $set: { status: 'refunded', refundedAt: new Date() } });
	return 'refunded';
};

/** A subscription cancelled, late, paused, renewed or over. */
const settleSubscription = async (gateway: Gateway, mode: Mode, e: Subscription) => {
	const r = await HadesWallet.updateOne(
		{ mode, 'plan.gateway': gateway, 'plan.subscriptionId': e.subscriptionId, $or: [{ 'plan.newsAt': null }, { 'plan.newsAt': { $lte: e.at } }] },
		// `paidUntil` moves only with a payment: a new period starts at the gateway before its payment goes through.
		{ $set: { 'plan.status': e.status, 'plan.ending': e.ending, 'plan.newsAt': e.at } }
	);
	return r.matchedCount ? 'updated' : 'unknown';
};

export const settle = (gateway: Gateway, mode: Mode, e: GatewayEvent) =>
	e.type === 'paid' ? settlePaid(gateway, mode, e) : e.type === 'refunded' ? settleRefund(gateway, mode, e) : settleSubscription(gateway, mode, e);

/** POST /public/payments/hades/:gateway/:mode. Throws SignatureError when it isn't the gateway calling. */
export const hadesWebhook = async (gateway: Gateway, mode: Mode, headers: any, raw: Buffer) => {
	const { webhookSecret } = await accountOf(gateway, mode);
	client[gateway].verify(webhookSecret, headers, raw);
	const e = client[gateway].read(JSON.parse(raw.toString('utf8')));
	return { received: true, result: e ? await settle(gateway, mode, e) : 'ignored' };
};

/** One purchase, for the page the buyer comes back to: the gateway is asked while its webhook hasn't come. */
export const checkPurchase = async (organization: any, ref: string) => {
	const find = () => HadesPurchase.findOne({ ref: String(ref), organization }).lean() as Promise<any>;
	const p = await find();
	if (!p) throw new TenancyError(404, 'That purchase isn’t here.');
	if (p.status === 'pending' && p.sessionId) {
		try {
			const e = await client[p.gateway as Gateway].lookUp(await accountOf(p.gateway, p.mode), p.sessionId);
			if (e) await settle(p.gateway, p.mode, e);
		} catch (e: any) {
			console.error(`hades purchase ${p.ref}:`, e?.message);
		}
	}
	return purchaseView(await find());
};

/** The customer's page at the gateway they paid, for receipts, their card and cancelling. */
export const openPortal = async (project: any) => {
	const organization = project.organization?._id || project.organization;
	const mode: Mode = (await selling())?.mode || 'live';
	const { plan } = await walletOf(organization, mode);
	const last: any = plan?.customerId ? null : await HadesPurchase.findOne({ organization, mode, customerId: { $ne: '' } }).sort({ paidAt: -1 }).lean();
	const who = plan?.customerId ? plan : last;
	if (!who) throw new TenancyError(404, 'There’s nothing to manage yet.');
	try {
		const url = await client[who.gateway as Gateway].portal(await accountOf(who.gateway, mode), {
			customerId: who.customerId,
			subscriptionId: who.subscriptionId || '',
			backUrl: billingPage(project.publicSlug),
		});
		return { url };
	} catch (e: any) {
		console.error('hades billing portal:', e?.message);
		throw new TenancyError(502, 'Your billing page didn’t open. Try again in a moment.', 'gateway_failed');
	}
};

/** What the /pay/<mode> page needs to open Paddle's checkout. The token is made to be public. */
export const payConfig = async (mode: Mode, transaction: string) => {
	const { clientToken } = await accountOf('paddle', mode);
	if (!clientToken) return null;
	const p: any = /^txn_[a-z0-9]+$/.test(transaction) ? await HadesPurchase.findOne({ gateway: 'paddle', mode, sessionId: transaction }, { ref: 1, projectSlug: 1, name: 1 }).lean() : null;
	const back = p ? billingPage(p.projectSlug) : hadesUrl();
	return { mode, clientToken, name: p?.name || '', backUrl: back, successUrl: p ? `${back}?paid=${p.ref}` : back };
};

/* ------------------------------------------------------- the super admin */

/** The last purchases, sandbox and live, with whose they are and what went wrong. */
export const recentPurchases = async () => {
	const rows: any[] = await HadesPurchase.find({}).sort({ createdAt: -1 }).limit(50).lean();
	const orgs: any[] = await Organization.find({ _id: { $in: rows.map(r => r.organization) } }, { name: 1 }).lean();
	const name = new Map(orgs.map(o => [String(o._id), o.name]));
	return rows.map(r => ({ ...purchaseView(r), organization: name.get(String(r.organization)) || '', email: r.email, error: r.error }));
};

