import HadesLedger from '../../models/tenancy/hadesLedger.model.js';
import HadesWallet from '../../models/tenancy/hadesWallet.model.js';
import { Mode } from './types.js';

/**
 * Hades wallets (docs/hades-panel D9, CREDITS.md): the only place a balance changes. Credits come and go through
 * `move`; what the AI used is taken by `spend` (metering.ts).
 */

/** How many applied keys a wallet remembers. A gateway repeats a webhook for days, never past this many lines. */
const KEEP = 500;

const duplicate = (e: any) => e?.code === 11000;

/** The organization's wallet, made when it has none. */
export const walletOf = async (organization: any, mode: Mode): Promise<any> => {
	const made = () => HadesWallet.findOneAndUpdate({ organization, mode }, { $setOnInsert: { organization, mode } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
	return made().catch(e => {
		// Two first visits at once: the other one made it.
		if (duplicate(e)) return made();
		throw e;
	});
};

export type Line = { key: string; organization: any; mode: Mode; kind: string; amount: number; purchase?: any; orderId?: string; note?: string; expiresAt?: Date | null };

/**
 * Adds a ledger line and moves the balance with it. Safe to run again with the same key: the line is written once, and
 * the wallet keeps the keys it has counted, so a crash between the two is put right by the next try.
 */
export const move = async (line: Line) => {
	await walletOf(line.organization, line.mode);
	await HadesLedger.create(line).catch((e: any) => {
		if (!duplicate(e)) throw e;
	});
	const r = await HadesWallet.updateOne(
		{ organization: line.organization, mode: line.mode, applied: { $ne: line.key } },
		{
			$inc: { balance: line.amount },
			$push: { applied: { $each: [line.key], $slice: -KEEP } },
			// New credits: the next time they run low is news again.
			...(line.amount > 0 && { $set: { lastAdded: line.amount, warned: '' } }),
		}
	);
	return r.modifiedCount === 1;
};

/**
 * Takes what the AI used and returns the wallet after it, or null when that key was already taken. Its keys stay out
 * of `applied`: a busy Hades answers more than KEEP times a day, which would push out the payments' keys and let a
 * repeated webhook count twice. A crash between the two writes leaves one reply uncharged, never charged twice.
 */
export const spend = async (line: Line & Record<string, any>): Promise<any> => {
	try {
		await HadesLedger.create(line);
	} catch (e: any) {
		if (duplicate(e)) return null;
		throw e;
	}
	return HadesWallet.findOneAndUpdate({ organization: line.organization, mode: line.mode }, { $inc: { balance: line.amount } }, { new: true }).lean();
};

const addMonths = (from: Date, n: number) => {
	const d = new Date(from);
	const day = d.getUTCDate();
	d.setUTCDate(1);
	d.setUTCMonth(d.getUTCMonth() + n);
	d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
	return d;
};
export const addPeriod = (from: Date, period: string) => addMonths(from, period === 'year' ? 12 : 1);

const DAY = 24 * 3600 * 1000;
/** A renewal's payment comes a little after the period ends, and a failed card is tried again for days. */
const GRACE = 3 * DAY;

/** Whether a plan is in force: paid for life, or paid up to a day that hasn't passed. */
export const planRuns = (plan: any) =>
	!!plan && plan.status !== 'ended' && plan.status !== 'paused' && (!plan.paidUntil || new Date(plan.paidUntil).getTime() + (plan.ending ? 0 : GRACE) > Date.now());

/**
 * Gives a lifetime or yearly plan's monthly credits for every month that has started since it was bought and is paid
 * for. Run whenever the wallet is looked at, so nothing has to run on a clock. A monthly plan's come with each payment
 * (billing.ts).
 */
export const giveIncluded = async (wallet: any): Promise<any> => {
	const plan = wallet?.plan;
	if (!plan?.includedCredits || plan.period === 'month' || plan.status === 'paused' || plan.status === 'ended') return wallet;
	// The gateway's year may end days after our twelfth month: the 13th month isn't paid for by those.
	const until = Math.min(Date.now(), plan.paidUntil ? new Date(plan.paidUntil).getTime() - 5 * DAY : Infinity);
	const before = plan.monthsGiven || 0;
	let given = before;
	while (given < 1200 && addMonths(new Date(plan.since), given).getTime() <= until) {
		await move({
			key: `plan:${plan.purchase}:month:${given + 1}`,
			organization: wallet.organization,
			mode: wallet.mode,
			kind: 'included',
			amount: plan.includedCredits * 1000,
			purchase: plan.purchase,
			note: `${plan.name}: credits for month ${given + 1}`,
		});
		given += 1;
	}
	if (given === before) return wallet;
	const now = await HadesWallet.findOneAndUpdate({ _id: wallet._id, 'plan.purchase': plan.purchase }, { $max: { 'plan.monthsGiven': given } }, { new: true }).lean();
	return now || HadesWallet.findById(wallet._id).lean();
};

/**
 * The wallet Hades runs on, up to date: the trial's credits the first time it's looked at (once for each
 * organization, those from before credits too), and the plan's months.
 */
export const liveWallet = async (organization: any, pricing: any): Promise<any> => {
	let wallet = await walletOf(organization, 'live');
	if (!wallet.trialAt) {
		const trial = (pricing.plans || []).find((p: any) => p.period === 'trial' && p.active !== false);
		if (trial?.includedCredits)
			await move({ key: `trial:${organization}`, organization, mode: 'live', kind: 'trial', amount: trial.includedCredits * 1000, note: `${trial.name}: credits to try Hades with` });
		wallet = await HadesWallet.findOneAndUpdate({ _id: wallet._id }, { $set: { trialAt: new Date() } }, { new: true }).lean();
	}
	return giveIncluded(wallet);
};
