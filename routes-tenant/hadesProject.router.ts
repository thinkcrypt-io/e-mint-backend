import express from 'express';
import Joi from 'joi';
import ChatbotSettings from '../library/models/tenancy/chatbotSettings.model.js';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { grants } from '../library/functions/tenantPermissions.function.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { recordProjectEvent } from '../library/functions/recordHistory.function.js';
import { siteBase } from '../library/functions/chatbot/websites.js';
import { hadesDefaults } from '../library/functions/hades.function.js';
import { SiteReadError, readBusinessSite } from '../library/functions/hadesSite.function.js';
import hadesBillingRouter from './hadesBilling.router.js';
import hadesKnowledgeRouter from './hadesKnowledge.router.js';
import { hadesUsage } from '../library/functions/hadesPay/usage.js';
import { analysisView, estimateSiteAnalysis, isRunning, runSiteAnalysis, useSitePages } from '../library/functions/hadesSiteAnalysis.function.js';

/**
 * /tenant/api/p/:projectId/hades — the Hades panel's own calls (docs/hades-panel D5), for what the chatbot API
 * doesn't have. Everything else the panel does goes through /chatbot. Same roles as the chatbot (build or
 * manage-projects); saving needs the chatbot switched on, as /chatbot does.
 *
 *   GET  /            { locked, edition, setup, business, name, live, websites }
 *   PUT  /setup       { step?, done?: { business|agent|knowledge|skills|power|test|install: boolean } }
 *   POST /site-read   { url } → what the website says about the business (nothing saved) — HD-04
 *   PUT  /business    step 1's answers: name, about, website or noWebsite, emails, phones, address, hours,
 *                     languages, pages. The website joins the chatbot's websites; step 1 is marked done.
 *   POST /site-estimate { url? } → what an AI analysis of the website will cost (reads its pages) — HD-33
 *   /billing          credits, plan and buying them (hadesBilling.router.ts) — HD-24
 *   /knowledge        learning from files and websites, paid in credits (hadesKnowledge.router.ts) — HD-35
 *   GET  /usage?tz=   credits left, what used them in 30 days, and today's limits (hadesPay/usage.ts) — HD-36
 *   PUT  /site-mode   { mode: 'pages' | 'analysis' } → 'analysis' starts the AI reading the site in the background
 */
const router = express.Router({ mergeParams: true });

router.use('/billing', hadesBillingRouter);
router.use('/knowledge', hadesKnowledgeRouter);

const may = (req: any) => {
	if (!grants(req.permissions, ['build']) && !grants(req.permissions, ['manage-projects'])) throw new TenancyError(403, 'Your role can’t set Hades up');
};
const unlocked = (req: any) => {
	may(req);
	if (!req.project.chatbotEnabled) throw new TenancyError(403, 'Hades isn’t switched on for this project yet.', 'chatbot_locked');
};
const check = (schema: Joi.Schema, body: any) => {
	const { error, value } = schema.validate(body || {}, { abortEarly: true, stripUnknown: true });
	if (error) throw new TenancyError(400, error.details[0].message.replace(/"/g, ''));
	return value;
};

router.get(
	'/usage',
	handle(async (req: any) => {
		if (req.project?.edition !== 'hades') throw new TenancyError(404, 'This project isn’t a Hades.');
		if (!grants(req.permissions, ['build']) && !grants(req.permissions, ['manage-projects'])) throw new TenancyError(403, 'Your role can’t see usage');
		return hadesUsage(req.project, { tz: String(req.query?.tz || '').slice(0, 60), everyHades: grants(req.permissions, ['manage-organization']) });
	})
);

export const SETUP_STEPS = ['business', 'agent', 'knowledge', 'skills', 'power', 'test', 'install'] as const;

const EMPTY_SETUP = { step: 1, done: Object.fromEntries(SETUP_STEPS.map(k => [k, false])), liveAt: null };
const EMPTY_BUSINESS = { name: '', about: '', website: '', noWebsite: false, emails: [], phones: [], address: '', hours: '', languages: [], pages: 0, readAt: null };

const state = (req: any, s: any) => ({
	locked: !req.project.chatbotEnabled,
	edition: req.project.edition || '',
	setup: { ...EMPTY_SETUP, ...(s?.hades?.setup || {}), done: { ...EMPTY_SETUP.done, ...(s?.hades?.setup?.done || {}) } },
	business: { ...EMPTY_BUSINESS, ...(s?.hades?.business || {}) },
	name: s?.name || 'Hades',
	live: !!s?.live,
	websites: s?.websites || [],
	siteMode: s?.hades?.siteMode || 'pages',
	siteAnalysis: analysisView(s?.hades?.siteAnalysis),
});

/** Writes `set` on the settings, making them with Hades's defaults first if the project has none. */
const write = async (req: any, set: Record<string, any>) => {
	const had = await ChatbotSettings.exists({});
	if (!had) await ChatbotSettings.create({ ...hadesDefaults(), updatedBy: req.user?._id }).catch((e: any) => {
		// Two first saves at once: the other one made them
		if (e?.code !== 11000) throw e;
	});
	return ChatbotSettings.findOneAndUpdate({}, { $set: { ...set, updatedBy: req.user?._id } }, { new: true }).lean();
};

router.get(
	'/',
	handle(async (req: any) => {
		may(req);
		return state(req, await ChatbotSettings.findOne({}).lean());
	})
);

const SETUP = Joi.object({
	step: Joi.number().integer().min(1).max(7),
	done: Joi.object(Object.fromEntries(SETUP_STEPS.map(k => [k, Joi.boolean()]))),
});

router.put(
	'/setup',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(SETUP, req.body);
		const set: any = {};
		if (body.step) set['hades.setup.step'] = body.step;
		for (const [k, v] of Object.entries(body.done || {})) set[`hades.setup.done.${k}`] = v;
		if (!Object.keys(set).length) throw new TenancyError(400, 'Nothing to save');
		return state(req, await write(req, set));
	})
);

router.post(
	'/site-read',
	rateLimit({ name: 'hades-site-read', windowMs: 60 * 1000, max: 12 }),
	handle(async (req: any) => {
		may(req);
		const { url } = check(Joi.object({ url: Joi.string().trim().max(300).required() }), req.body);
		try {
			return { found: await readBusinessSite(url) };
		} catch (e: any) {
			if (e instanceof SiteReadError) throw new TenancyError(422, e.message, 'site_unreadable');
			throw e;
		}
	})
);

/** The website to analyse: the one asked about, else step 1's. Public addresses only. */
const websiteOf = async (url?: string) => {
	const s: any = await ChatbotSettings.findOne({}, { 'hades.business.website': 1, websites: 1 }).lean();
	const base = siteBase(url || s?.hades?.business?.website || s?.websites?.[0] || '');
	if (!base) throw new TenancyError(400, 'Add the website on step 1 first.');
	if (/^https?:\/\/(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/i.test(base)) throw new TenancyError(400, 'Hades can only read public websites.');
	return base;
};

router.post(
	'/site-estimate',
	rateLimit({ name: 'hades-site-estimate', windowMs: 60 * 1000, max: 6 }),
	handle(async (req: any) => {
		may(req);
		const { url } = check(Joi.object({ url: Joi.string().trim().max(300).allow('') }), req.body);
		const s: any = await ChatbotSettings.findOne({}, { 'hades.business.pages': 1 }).lean();
		const estimate = await estimateSiteAnalysis(req.project, await websiteOf(url), s?.hades?.business?.pages || 0);
		if (!estimate.pages) throw new TenancyError(422, 'Hades couldn’t read any page of that website.', 'site_unreadable');
		return { estimate };
	})
);

router.put(
	'/site-mode',
	rateLimit({ name: 'hades-site-mode', windowMs: 60 * 60 * 1000, max: 10 }),
	handle(async (req: any) => {
		unlocked(req);
		const { mode } = check(Joi.object({ mode: Joi.valid('pages', 'analysis').required() }), req.body);
		const s: any = await ChatbotSettings.findOne({}, { hades: 1 }).lean();
		if (mode === 'pages') await useSitePages();
		else {
			if (isRunning(s?.hades?.siteAnalysis)) throw new TenancyError(409, 'Hades is already reading the website.');
			const website = await websiteOf();
			if (!(await ChatbotSettings.exists({}))) await write(req, {});
			await runSiteAnalysis(req.project, website, req.user?._id);
			recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: s?._id, name: 'Hades', text: `asked the AI to read ${website}` });
		}
		return state(req, await ChatbotSettings.findOne({}).lean());
	})
);

const SHORT = Joi.string().trim().max(120);
const BUSINESS = Joi.object({
	name: Joi.string().trim().max(120).required().messages({ 'any.required': 'The business needs a name', 'string.empty': 'The business needs a name' }),
	about: Joi.string().trim().max(1000).allow(''),
	website: Joi.string().trim().max(300).allow(''),
	noWebsite: Joi.boolean(),
	emails: Joi.array().items(Joi.string().trim().email({ tlds: false }).max(80)).max(5),
	phones: Joi.array().items(SHORT.max(40)).max(5),
	address: Joi.string().trim().max(300).allow(''),
	hours: Joi.string().trim().max(500).allow(''),
	languages: Joi.array().items(Joi.string().trim().lowercase().pattern(/^[a-z]{2,3}$/)).max(10),
	pages: Joi.number().integer().min(0).max(100000),
});

router.put(
	'/business',
	handle(async (req: any) => {
		unlocked(req);
		const body = check(BUSINESS, req.body);
		let website = '';
		if (body.website && !body.noWebsite) {
			const base = siteBase(body.website);
			if (!base) throw new TenancyError(400, `“${body.website}” isn’t a website address.`);
			if (/^https?:\/\/(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/i.test(base)) throw new TenancyError(400, 'Hades can only read public websites.');
			website = base;
		}
		const set: any = { 'hades.setup.done.business': true, 'hades.business.readAt': new Date() };
		for (const [k, v] of Object.entries({ ...body, website, noWebsite: !website })) set[`hades.business.${k}`] = v;
		// The website is what Hades reads (CB-06): first in the list, the rest kept
		if (website) {
			const s: any = await ChatbotSettings.findOne({}, { websites: 1 }).lean();
			set.websites = [website, ...(s?.websites || []).filter((w: string) => w !== website)].slice(0, 10);
		}
		const s = await write(req, set);
		recordProjectEvent({ req, model: 'ChatbotSettings', modelPath: 'chatbot', document: (s as any)?._id, name: 'Hades', text: 'set up who Hades works for' });
		return state(req, s);
	})
);

export default router;
