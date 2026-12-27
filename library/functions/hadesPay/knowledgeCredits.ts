import DocExtraction from '../../models/tenancy/docExtraction.model.js';
import HadesLedger from '../../models/tenancy/hadesLedger.model.js';
import TenantProject from '../../models/tenancy/tenantProject.model.js';
import WebExtraction from '../../models/tenancy/webExtraction.model.js';
import { hadesAiConfig } from '../chatbot/hadesAi.js';
import type { Paid, Usage } from '../extract/knowledge.js';
import { creditsFor, hadesPricing } from '../hadesPricing.function.js';
import { TenancyError } from '../tenancy.function.js';
import { charge, powerOf } from './metering.js';
import { selling } from './settings.js';
import { liveWallet } from './wallet.js';

/**
 * Writing knowledge from files and websites, paid in credits (docs/hades-panel HD-35). It always runs on Hades AI's
 * Claude, so it takes credits even when the owner's chats run on their own key.
 *
 * Unlike a chat reply, it needs the credits up front whether or not credits are for sale yet: a reply that stops
 * leaves a customer without an answer, a build that doesn't start only waits. What it takes is what Claude used; a
 * build that fails takes nothing, and one that's stopped takes what was written until then.
 */

/** The most one Hades learns from: files, websites, and pages of each website. */
export const KNOWLEDGE_LIMITS = { files: 50, websites: 10, pages: 1000 };

type Offer = { value: string; tokens: { low: Usage; high: Usage } };

/** What customers see for each model: how it writes, not whose it is. */
const NAMES: Record<string, { label: string; hint: string }> = {
	'claude-haiku-5-5': { label: 'Standard', hint: 'Quick, and takes the fewest credits' },
	'claude-sonnet-5-6': { label: 'Better writing', hint: 'Clearer articles from complicated text' },
	'claude-opus-5-6': { label: 'Most careful', hint: 'For contracts, policies and other text where details matter' },
};
export const writerName = (model: string) => NAMES[model]?.label || 'Standard';

const organizationOf = (project: any) => project.organization?._id || project.organization;

/** The use shared out over its requests: Haiku's price goes up with the size of one request, never with their sum. */
const evenly = (u: Usage): Usage[] => {
	const n = Math.max(1, Math.round(u?.calls || 1));
	const part = (all: number, i: number) => Math.floor((all * (i + 1)) / n) - Math.floor((all * i) / n);
	return Array.from({ length: n }, (_, i) => ({ input: part(u?.input || 0, i), output: part(u?.output || 0, i) }));
};
const creditsOf = (u: Usage, model: string, pricing: any) => {
	const calls = u.calls || 1;
	const r = creditsFor({ input: u.input / calls, output: u.output / calls }, model, pricing);
	return r.priced && u.calls ? r.credits * calls : r.priced ? 0 : null;
};

const BUSY = { $in: ['queued', 'running'] };
/** Milli-credits that builds going on now will need at least, in all of the organization's projects. */
const held = async (organization: any) => {
	const match = [{ $match: { 'knowledge.status': BUSY, 'knowledge.organization': organization } }, { $group: { _id: null, n: { $sum: '$knowledge.hold' } } }];
	const [a, b]: any[] = await Promise.all([DocExtraction.aggregate(match), WebExtraction.aggregate(match)]);
	return (a[0]?.n || 0) + (b[0]?.n || 0);
};

/** Each writer that has a price, with the credits it's likely to take, and what there is to spend. */
export const offerFor = async (project: any, models: Offer[]) => {
	const pricing = await hadesPricing();
	const organization = organizationOf(project);
	const [wallet, waiting, sale] = await Promise.all([liveWallet(organization, pricing), held(organization), selling()]);
	return {
		organization,
		/** Milli-credits: what's there, less what builds going on now need. */
		free: Math.max(0, wallet.balance - waiting),
		forSale: sale?.mode === 'live',
		models: models.flatMap(m => {
			const low = creditsOf(m.tokens.low, m.value, pricing);
			const high = creditsOf(m.tokens.high, m.value, pricing);
			return low === null || high === null || !NAMES[m.value] ? [] : [{ value: m.value, ...NAMES[m.value], credits: { low, high } }];
		}),
	};
};

const say = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 1 : 0 });
/** Rounded up, so a balance that "covers 3 credits" does. */
const up = (n: number) => (n < 10 ? Math.ceil(n * 10) / 10 : Math.ceil(n));

/** Before a build is queued: refuses when the credits don't cover the least it can take. */
export const reserve = async (project: any, model: string, models: Offer[]): Promise<Paid> => {
	const offer = await offerFor(project, models);
	const m = offer.models.find(x => x.value === model);
	if (!m) throw new TenancyError(400, 'Pick one of the listed ways to write.');
	const hold = Math.ceil(m.credits.low * 1000);
	if (offer.free < hold || offer.free <= 0)
		throw new TenancyError(402, `This takes at least ${say(up(m.credits.low))} credits and you have ${say(Math.floor(offer.free / 100) / 10)} to use.${offer.forSale ? ' Add credits under Billing.' : ''}`, 'out_of_credits');
	return { organization: offer.organization, hold };
};

/** The worker's side, once a build is written (or stopped): returns the credits it took. Safe to run twice. */
export const takeCredits = async (job: any): Promise<number> => {
	const { build, model, usage } = job.knowledge || {};
	if (!build || !(usage?.input || usage?.output)) return 0;
	const project: any = await TenantProject.findById(job.project).lean();
	if (!project) return 0;
	const key = `knowledge:${build}`;
	const using = { provider: 'anthropic', model };
	await charge(project, await powerOf(project, using), { key, kind: 'knowledge', ...using, calls: evenly(usage), note: job.name });
	const line: any = await HadesLedger.findOne({ key }, { amount: 1 }).lean();
	return line ? Math.abs(line.amount) / 1000 : 0;
};

/** Whether Hades AI can write now. */
export const canWrite = async () => !!(await hadesAiConfig('anthropic')).apiKey;

/**
 * What went wrong, for customers: trouble with the platform's own key or account is for the log, and they have no
 * robots.txt switch to turn off.
 */
export const forCustomer = (message: string) => {
	if (/robots\.txt asks/.test(message || '')) return 'This website’s robots.txt asks readers to stay away, so Hades didn’t read it. If it’s yours, allow it there and read it again.';
	return /Anthropic|Claude|Hades → Config/i.test(message || '') ? 'Hades couldn’t write just now, and no credits were taken. Try again in a while.' : message || '';
};
