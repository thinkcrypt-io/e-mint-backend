import mongoose from 'mongoose';
import HadesLedger from '../../models/tenancy/hadesLedger.model.js';
import HadesWallet from '../../models/tenancy/hadesWallet.model.js';
import TenantUser from '../../models/tenancy/tenantUser.model.js';
import { deliver } from '../../controllers/twoFactor/twoFactor.service.js';
import { hadesAiConfig } from '../chatbot/hadesAi.js';
import { hadesUrl } from '../hades.function.js';
import { creditsFor, hadesPricing, priceCalls, Usage } from '../hadesPricing.function.js';
import { button, esc, mailPage, para } from '../mail.function.js';
import { later, notifyTenant, projectAudience } from '../tenantNotify.function.js';
import { runUnscoped } from '../tenantScope.function.js';
import { selling } from './settings.js';
import { liveWallet, spend } from './wallet.js';

/**
 * What Hades AI uses, paid in credits (docs/hades-panel HD-23, CREDITS.md). Before a reply, a website analysis or writing knowledge,
 * `powerOf` says whether the organization's live wallet lets it run; once it worked, `charge` takes what it used. A
 * failed one costs nothing. Only Hades AI comes here: on the owner's own key nothing is charged, and Mint's own model
 * (RunPod) is free.
 *
 * Credits are only needed once they can be bought, that is, while a gateway sells for real. Until then a wallet is
 * used up to zero and Hades goes on answering for free: stopping would leave the customer with nothing they can do.
 */

export type Power = {
	ok: boolean;
	/** Why not: no credits left, or the super admin's model has no price. */
	why?: 'empty' | 'unpriced';
	/** Mint's own model answers, which costs no credits. */
	free: boolean;
	/** Credits can be bought, so running out stops Hades AI. */
	needed: boolean;
	/** Milli-credits left. */
	balance: number;
	pricing: any;
};

const organizationOf = (project: any) => project.organization?._id || project.organization;

/** Whether Hades AI may do something for this project now. `using` = work on another model than the one that answers. */
export const powerOf = async (project: any, using?: { provider: string; model: string }): Promise<Power> => {
	const [ai, pricing, sale] = await Promise.all([using || hadesAiConfig(), hadesPricing(), selling()]);
	const needed = sale?.mode === 'live';
	if (ai.provider === 'runpod') return { ok: true, free: true, needed, balance: 0, pricing };
	const wallet = await liveWallet(organizationOf(project), pricing);
	const power = { free: false, needed, balance: wallet.balance, pricing };
	if (!creditsFor({}, ai.model, pricing).priced) {
		console.error(`hades credits: ${ai.model} has no price on Token pricing${needed ? ', so Hades AI doesn’t answer' : ''}`);
		if (needed) return { ...power, ok: false, why: 'unpriced' };
	}
	if (needed && wallet.balance <= 0) {
		warn(wallet, project);
		return { ...power, ok: false, why: 'empty' };
	}
	return { ...power, ok: true };
};

/** What an owner is told when it can't run. */
export const powerProblem = (p: Power) =>
	p.why === 'empty'
		? 'You’re out of credits. Add some under Billing, or switch to your own AI key.'
		: 'Hades AI isn’t available right now. Try again later, or switch to your own AI key.';

type Used = {
	/** What caused it, so it's never charged twice. */
	key: string;
	kind: 'reply' | 'analysis' | 'knowledge';
	provider: string;
	model: string;
	calls: Usage[];
	conversation?: any;
	note?: string;
};

/**
 * Takes the credits for something Hades AI did. It never throws: the customer already has the answer, so a problem
 * here is for the log. Returns the milli-credits taken.
 */
export const charge = async (project: any, power: Power, used: Used): Promise<number> => {
	if (power.free || used.provider === 'runpod') return 0;
	try {
		const { usage, apiCostUsd, milliCredits, priced } = priceCalls(used.calls, used.model, power.pricing);
		if (!priced) console.error(`hades credits: ${used.key} ran on ${used.model}, which has no price`);
		const take = power.needed ? milliCredits : Math.min(milliCredits, Math.max(0, power.balance));
		const wallet = await spend({
			key: used.key,
			organization: organizationOf(project),
			mode: 'live',
			kind: used.kind,
			amount: take ? -take : 0,
			note: used.note || '',
			project: project._id,
			conversation: used.conversation,
			provider: used.provider,
			model: used.model,
			calls: used.calls.length,
			usage,
			apiCostUsd,
			price: milliCredits,
			pricingVersion: power.pricing.version,
		});
		if (!wallet) return 0;
		if (power.needed) warn(wallet, project);
		return take;
	} catch (e: any) {
		console.error(`hades credits, ${used.key}:`, e?.message);
		return 0;
	}
};

/* -------------------------------------------------- telling people in time */

const LOW = 0.2;

/** Tells the people who manage the project, once each, that credits are low (a fifth of the last top-up) or gone. */
const warn = (wallet: any, project: any) => {
	const state = wallet.balance <= 0 ? 'empty' : wallet.balance <= wallet.lastAdded * LOW ? 'low' : '';
	if (!state || wallet.warned === state || wallet.warned === 'empty') return;
	later(async () => {
		// Only one of the replies going on at once gets to say it.
		const mine = await HadesWallet.updateOne({ _id: wallet._id, warned: { $in: state === 'empty' ? ['', 'low'] : [''] } }, { $set: { warned: state } });
		if (!mine.modifiedCount) return;
		const members = await projectAudience({ organization: wallet.organization, project, permission: 'manage-projects' });
		if (!members.length) return;
		const left = Math.floor(wallet.balance / 1000).toLocaleString('en-US');
		const title = state === 'empty' ? 'Hades has run out of credits' : 'Hades is running low on credits';
		const message =
			state === 'empty'
				? 'Hades now answers customers with your fallback message only. Add credits, or switch to your own AI key, and he’s back at once.'
				: `${left} ${left === '1' ? 'credit is' : 'credits are'} left. When they run out, Hades answers customers with your fallback message only.`;
		await notifyTenant(members.map(recipient => ({ recipient, organization: wallet.organization, project: project._id, type: `hades-credits-${state}`, title, message, href: `/${project.publicSlug}/billing` })));
		const link = `${hadesUrl()}/${project.publicSlug}/billing`;
		const html = mailPage('Hades', esc(title), para(esc(message)) + button(link, 'Add credits'));
		const users: any[] = await runUnscoped(() => TenantUser.find({ _id: { $in: members.slice(0, 25) } }, { email: 1 }).lean());
		for (const u of users) if (u.email) await deliver(u.email, title, `${message}\n\nAdd credits: ${link}`, html);
	});
};

/* ------------------------------------------------ what the customer sees */

const DAY = 24 * 3600 * 1000;
const WINDOW = 30;

export const zoneOf = (tz?: string) => {
	try {
		return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).resolvedOptions().timeZone;
	} catch {
		return 'UTC';
	}
};

/** The last 30 days of the live wallet: how long it lasts at this rate, and what came and went. Days are `tz`'s. */
export const creditUse = async (organization: any, balance: number, tz?: string) => {
	const timezone = zoneOf(tz);
	const match = { organization: new mongoose.Types.ObjectId(String(organization)), mode: 'live', createdAt: { $gte: new Date(Date.now() - WINDOW * DAY) } };
	const SPENT = ['reply', 'analysis', 'knowledge'];
	const count = (kind: string) => ({ $sum: { $cond: [{ $eq: ['$kind', kind] }, 1, 0] } });
	const [days, added, week, replies]: any[][] = await Promise.all([
		HadesLedger.aggregate([
			{ $match: { ...match, kind: { $in: SPENT } } },
			{ $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone } }, amount: { $sum: '$amount' }, replies: count('reply'), analyses: count('analysis'), knowledge: count('knowledge') } },
			{ $sort: { _id: -1 } },
		]),
		HadesLedger.find({ ...match, kind: { $nin: SPENT } }, { kind: 1, amount: 1, note: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(50).lean(),
		HadesLedger.aggregate([
			{ $match: { ...match, kind: { $in: SPENT }, createdAt: { $gte: new Date(Date.now() - 7 * DAY) } } },
			{ $group: { _id: null, amount: { $sum: '$amount' }, first: { $min: '$createdAt' }, once: { $sum: { $cond: [{ $eq: ['$kind', 'knowledge'] }, '$amount', 0] } } } },
		]),
		HadesLedger.aggregate([{ $match: { ...match, kind: 'reply', price: { $gt: 0 } } }, { $group: { _id: null, price: { $sum: '$price' }, n: { $sum: 1 } } }]),
	]);
	const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
	const used = week[0] ? -week[0].amount : 0;
	// A Hades that started two days ago is measured over two days, not seven.
	const over = week[0] ? Math.min(7, Math.max(1, (Date.now() - new Date(week[0].first).getTime()) / DAY)) : 7;
	// Writing knowledge is done now and then: it says nothing about how long the rest lasts.
	const perDay = (used + (week[0]?.once || 0)) / over;
	const each = replies[0]?.n >= 5 ? replies[0].price / replies[0].n : 0;
	return {
		usedLast7Days: used / 1000,
		/** Null until there's enough to go by. */
		repliesLeft: each ? Math.max(0, Math.floor(balance / each)) : null,
		daysLeft: each && perDay ? Math.max(0, Math.floor(balance / perDay)) : null,
		// A day's use goes above what was added that day.
		history: [
			...days.map(d => ({ day: d._id, kind: 'used', note: '', replies: d.replies, analyses: d.analyses, knowledge: d.knowledge, credits: d.amount / 1000 })),
			...added.map(l => ({ day: dayOf(l.createdAt), kind: l.kind, note: l.note, replies: 0, analyses: 0, knowledge: 0, credits: l.amount / 1000 })),
		]
			.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
			.slice(0, 40),
	};
};
