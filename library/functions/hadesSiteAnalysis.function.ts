import ChatbotSettings from '../models/tenancy/chatbotSettings.model.js';
import { HADES_AI, hadesAiConfig } from './chatbot/hadesAi.js';
import { forgetKnowledge } from './chatbot/knowledge.js';
import { settingsOf } from './chatbot/reply.js';
import { siteBase, websitesText } from './chatbot/websites.js';
import { write, type WriteUsage } from './chatbot/providers.js';
import { creditsFor, hadesPricing } from './hadesPricing.function.js';

/**
 * How Hades learns the business's website (docs/hades-panel HD-33). Two ways, the owner's choice:
 *
 *  - `pages` (free): every page's words go into each reply's knowledge as they are (chatbot/websites.ts). A big site
 *    is cut to fit, and every reply carries all of it.
 *  - `analysis`: the AI reads every page once and writes notes — products, prices, services, policies, contact,
 *    questions people ask. Replies use the notes instead of the pages: shorter, so each reply costs less too.
 *
 * Before the owner picks, `estimateSiteAnalysis` reads the pages (the same reader and caps as the chatbot) and says
 * what the analysis will cost, as a range: the words are counted exactly, but how many tokens they make (Bengali
 * makes far more than English) and how long the notes come out are not known until the AI has written them. The
 * charge is what the AI actually used, priced on Token pricing.
 *
 * On Hades AI it costs credits (HD-23 takes them from the wallet; until then the charge is only recorded). On the
 * owner's own key their AI provider bills them, and Hades shows that in dollars. On Mint's own model it is free.
 */

/** Characters of pages sent in one AI call: about 50K tokens of English, under Haiku's 100K long-prompt step. */
const CHUNK_CHARS = 200_000;
/** The longest notes one call may write. */
const MAX_NOTES = 6000;
/** Tokens of instructions sent with each call. */
const SYSTEM_TOKENS = 450;
/** A run older than this that never finished died with the server. */
const STALE_MS = 20 * 60 * 1000;

const SYSTEM = `You are reading a business's website so that its customer-service assistant can answer customers from your notes instead of from the pages.

Write knowledge notes from the pages the user sends:
- Keep every fact a customer could ask about: products and services with their prices, sizes, options and availability; opening hours; addresses and branches; delivery, payment, returns and other policies; contact details; offers; how to order or book; questions and answers; the team, if shown.
- Use the site's own words for names and prices. Never add, guess or round anything.
- Group the notes under short "## " headings by topic (not by page). Plain short lines and "- " lists; no tables.
- After a group, add "(from <page address>)" for the page a customer should be sent to.
- Leave out menus, footers, cookie notices, repeated slogans and marketing fluff.
- Write in the language the site is written in.
Reply with the notes only.`;

type Billing = 'credits' | 'own' | 'free';

/** Which AI does the analysis: the one the project's Hades answers with. */
const analysisAi = async () => {
	const s: any = await settingsOf({ withKey: true });
	const chosen = s?.provider || HADES_AI;
	if (chosen === HADES_AI) {
		const c = await hadesAiConfig();
		return { chosen, provider: c.provider as string, model: c.model, apiKey: '', billing: (c.provider === 'runpod' ? 'free' : 'credits') as Billing };
	}
	if (chosen === 'runpod') return { chosen, provider: 'runpod', model: '', apiKey: '', billing: 'free' as Billing };
	return { chosen, provider: chosen as string, model: s?.model || '', apiKey: s?.apiKey || '', billing: 'own' as Billing };
};

/** The site's pages as the chatbot reads them, cut into calls. */
const pagesOf = async (website: string) => {
	const read = await websitesText([website], { fresh: true });
	const pages = read.text.split(/\n(?=### Page: )/).filter(p => p.startsWith('### Page: '));
	const chunks: string[] = [];
	let cur = '';
	for (const p of pages) {
		if (cur && cur.length + p.length > CHUNK_CHARS) (chunks.push(cur), (cur = ''));
		cur += (cur ? '\n\n' : '') + p;
	}
	if (cur) chunks.push(cur);
	return { pages: pages.length, chars: pages.reduce((n, p) => n + p.length, 0), chunks, complete: read.complete };
};

const round = (n: number, up: boolean) => (n <= 0 ? 0 : up ? Math.ceil(n) : Math.max(1, Math.floor(n)));

/** Characters a page gives when the pages couldn't all be read in time: a short page to the reader's cap. */
const PAGE_CHARS = { low: 800, high: 6000 };

/**
 * What the analysis of `website` will cost, before anything runs. A big site's first read can outlast the wait;
 * then the count comes from the sitemap (`pagesHint`, step 1's page count) at a short page to a full one each.
 */
export const estimateSiteAnalysis = async (raw: string, pagesHint = 0) => {
	const website = siteBase(raw);
	if (!website) throw new Error('That isn’t a website address.');
	const [read, ai, pricing] = await Promise.all([pagesOf(website), analysisAi(), hadesPricing()]);
	const guessed = !read.complete && pagesHint > read.pages;
	const pages = guessed ? pagesHint : read.pages;
	const chars = { low: guessed ? pages * PAGE_CHARS.low : read.chars, high: guessed ? pages * PAGE_CHARS.high : read.chars };
	// 3 to 4.5 characters a token (English is near 4.5, Bengali and other scripts nearer 3)
	const range = (side: 'low' | 'high') => {
		const total = chars[side];
		const calls = Math.max(1, Math.ceil(total / CHUNK_CHARS));
		let credits = 0;
		let usd = 0;
		let tokens = 0;
		let priced = true;
		for (let i = 0; i < calls; i++) {
			const input = Math.round(total / calls / (side === 'low' ? 4.5 : 3)) + SYSTEM_TOKENS;
			const output = Math.min(MAX_NOTES, Math.round(side === 'low' ? input * 0.06 + 300 : input * 0.25 + 800));
			const r = creditsFor({ input, output }, ai.model, pricing);
			priced = priced && r.priced;
			credits += r.credits;
			usd += r.apiCostUsd;
			tokens += input + output;
		}
		return { credits, usd, tokens, priced, calls };
	};
	const low = range('low');
	const high = range('high');
	const priced = ai.billing === 'free' || (low.priced && high.priced);
	return {
		website,
		pages,
		/** The page count is the sitemap's: the pages weren't all read yet, so the range is wider. */
		guessed,
		calls: high.calls,
		billing: ai.billing,
		provider: ai.provider,
		model: ai.model,
		priced,
		tokens: { low: low.tokens, high: high.tokens },
		credits: ai.billing === 'credits' && priced ? { low: round(low.credits, false), high: round(high.credits, true) } : null,
		usd: ai.billing === 'own' && priced ? { low: low.usd, high: high.usd } : null,
	};
};

/** What the panel sees of the analysis: no notes text past a preview, a dead run marked failed. */
export const analysisView = (a: any) => {
	if (!a) return null;
	const dead = a.status === 'running' && Date.now() - new Date(a.startedAt).getTime() > STALE_MS;
	return { ...a, status: dead ? 'failed' : a.status, error: dead ? 'The analysis stopped before it finished. Run it again.' : a.error || '', text: undefined, notesChars: (a.text || '').length, notes: a.text || '' };
};

export const isRunning = (a: any) => analysisView(a)?.status === 'running';

/**
 * Reads the site and writes the notes, in the background. Runs inside the request's project scope
 * (AsyncLocalStorage follows the promise), so every save lands in this project.
 */
export const runSiteAnalysis = async (website: string, by?: any) => {
	const startedAt = new Date();
	await ChatbotSettings.updateOne({}, { $set: { 'hades.siteMode': 'analysis', 'hades.siteAnalysis': { status: 'running', website, startedAt, by } } });
	const done = (fields: Record<string, any>) =>
		ChatbotSettings.updateOne({ 'hades.siteAnalysis.startedAt': startedAt }, { $set: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`hades.siteAnalysis.${k}`, v])) });

	(async () => {
		const [ai, pricing] = await Promise.all([analysisAi(), hadesPricing()]);
		const { pages, chunks } = await pagesOf(website);
		if (!chunks.length) throw new Error('Hades couldn’t read any page of the website.');
		const usage: WriteUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0 };
		let credits = 0;
		let apiCostUsd = 0;
		let milliCredits = 0;
		const notes: string[] = [];
		let model = ai.model;
		for (const [i, c] of chunks.entries()) {
			const r = await write({ provider: ai.chosen, model: ai.model, apiKey: ai.apiKey, system: SYSTEM, text: `${chunks.length > 1 ? `Part ${i + 1} of ${chunks.length} of the website ${website}.\n\n` : ''}${c}`, maxTokens: MAX_NOTES });
			model = r.model;
			for (const k of Object.keys(usage) as (keyof WriteUsage)[]) usage[k] += r.usage[k];
			const priced = creditsFor(r.usage, r.model, pricing);
			apiCostUsd += priced.apiCostUsd;
			credits += priced.credits;
			milliCredits += priced.milliCredits;
			if (r.text) notes.push(r.text);
			await done({ progress: { done: i + 1, of: chunks.length } });
		}
		const charge = ai.billing === 'credits' ? { credits: Math.round(credits * 1000) / 1000, milliCredits, pricingVersion: pricing.version } : { credits: 0, milliCredits: 0 };
		await done({ status: 'done', doneAt: new Date(), pages, model, provider: ai.provider, billing: ai.billing, usage, apiCostUsd, ...charge, text: notes.join('\n\n') });
		forgetKnowledge();
	})().catch(async (e: any) => {
		console.error('hades site analysis:', e?.message);
		// What Hades AI's provider says about the platform's key is for the log, not for the customer
		const chosen = (await settingsOf().catch(() => null))?.provider || HADES_AI;
		const error = chosen === HADES_AI && !/couldn’t read any page/.test(e?.message || '') ? 'Hades AI couldn’t read the website just now. Try again in a while.' : e?.message || 'The analysis didn’t finish. Try again.';
		await done({ status: 'failed', doneAt: new Date(), error }).catch(() => {});
	});
};

/** Back to reading the pages as they are. The notes are kept, so switching back costs nothing. */
export const useSitePages = () => ChatbotSettings.updateOne({}, { $set: { 'hades.siteMode': 'pages' } }).then(() => forgetKnowledge());
