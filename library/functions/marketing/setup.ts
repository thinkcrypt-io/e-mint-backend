import { CampaignRecipient, MARKETING_MODELS, MarketingCampaign, MarketingContact, MarketingSettings } from '../../models/tenancy/marketing.model.js';
import Organization from '../../models/tenancy/organization.model.js';
import CommerceSettings from '../../models/tenancy/commerceSettings.model.js';
import { projectBusiness } from '../business.function.js';
import { countryByCode } from '../countries.function.js';
import { TenancyError } from '../tenancy.function.js';
import { validZone, zoneForCountry } from '../commerce/zones.js';
import { confirmSms, coverage, hookUrl, removeSms, saveSms, smsView, testSms, type Coverage } from './accounts.js';
import { may, settingsOf, settingsOn, text } from './common.js';
import { mailPart, saveMail, testMail } from './mail.js';
import { GATEWAYS, gatewaysFor } from './gateways/index.js';
import { MAX_OWN, isOwn } from './gateways/own.js';
import type { SmsGateway } from './gateways/types.js';
import { linkBase } from './sms.js';

/**
 * Setting up the Marketing widget (docs/marketing/EMAIL_SMS.md E1a–E1e): what it sends (SMS, email or both), the countries
 * and their gateways (accounts.ts), the email account (mail.ts), the business and its hours — then on, off or removed. It saves as it
 * goes; it can only be turned on once each channel chosen passed its test with its keys as they are.
 */

/* ------------------------------------------------------------ the view */

const gatewayView = (g: SmsGateway) => ({
	id: g.id,
	name: g.name,
	countries: g.countries,
	ready: g.ready,
	summary: g.summary,
	needs: g.needs,
	price: g.price,
	links: g.links,
	fields: g.fields,
	guide: g.guide || '',
	/** It says whether each SMS arrived. */
	reports: !!g.hooks,
});

/** What a new set-up starts with: the project's own name, address and country. */
const defaults = async (project: any) => {
	const org: any = await Organization.findById(project.organization, { name: 1, business: 1, country: 1, onboarding: 1, logo: 1 }).lean();
	const b = projectBusiness(project, org);
	const country = org?.country || org?.onboarding?.country || 'BD';
	const store: any = project.type === 'ecommerce' ? await CommerceSettings.findOne({}, { answers: 1 }).lean() : null;
	const zone = store?.answers?.store?.timeZone;
	return { name: text(b.name || project.name, 80), address: text(b.address, 300), timeZone: validZone(zone) ? zone : zoneForCountry(country), country };
};

/** GET / — everything set-up and the section's header need. */
export const marketingView = async (req: any) => {
	const [s, d] = await Promise.all([settingsOf(), defaults(req.project)]);
	const cover = await coverage(s);
	const { mail, accounts, mayConnect } = await mailPart(req, s);
	const status = !s || s.status === 'removed' ? 'none' : s.status;
	const country = cover.countries.length ? cover.home : d.country;
	const home = countryByCode(country);
	const { accounts: smsAccounts, sending } = smsView(cover);
	const first = smsAccounts[0];
	const can = { view: may(req.permissions, 'view'), write: may(req.permissions, 'write'), send: may(req.permissions, 'send'), setup: may(req.permissions, 'setup') };
	return {
		status,
		can,
		channels: channelsOf(s),
		business: {
			name: s?.business?.name || d.name,
			address: s?.business?.address || d.address,
			timeZone: validZone(s?.business?.timeZone) ? s.business.timeZone : d.timeZone,
			country: d.country,
		},
		rules: { from: 9, to: 21, skipRecent: true, monthlyLimit: 0, stopWord: 'Stop', ...(s?.rules || {}) },
		details: s?.details || [],
		country: { code: country, name: home?.name || country, dialCode: home?.dialCode || '' },
		// All of them, the country's own first: set-up filters as the country is picked.
		gateways: [...new Set([...gatewaysFor(country), ...GATEWAYS])].map(gatewayView),
		/** Whether another SMS company can be filled in by hand (ES-16). */
		ownGateways: { most: MAX_OWN, left: MAX_OWN - smsAccounts.filter(a => isOwn(a.gateway)).length },
		// Sender IDs and balances are for those who can use them; the key never leaves the server.
		smsAccounts: smsAccounts.map(a => (can.setup ? a : can.write ? withoutOwn(a) : { gateway: a.gateway, name: a.name, countries: a.countries, tested: a.tested, currency: a.currency, reports: a.reports })),
		/** The countries it sends to: each one's gateway, price and how people stop. */
		sending,
		/** The first account, as the panel from before ES-15 reads it. */
		sms: first ? { ...(can.setup || can.write ? withoutOwn(first) : { name: first.name, tested: first.tested, currency: first.currency }), price: sending.find(x => x.gateway === first.gateway)?.price || 0 } : null,
		mail: can.setup || can.write ? mail : mail && { name: mail.name, email: mail.email, fromName: mail.fromName, tested: mail.tested },
		// Set-up's choice of accounts, and whether this person may connect another.
		...(can.setup && { mailAccounts: accounts, mayConnect }),
		linkBase: linkBase(),
		// What's kept when it was removed or never on: contacts from before.
		contacts: await MarketingContact.countDocuments({}),
		turnedOnAt: s?.turnedOnAt || null,
		problems: problemsOf(s, cover, mail, d),
	};
};

/** How an own gateway is asked, and what it answered, is for those who set it up. */
const withoutOwn = ({ own, ...a }: any) => (own ? { ...a, keys: {}, test: a.test && { ok: a.test.ok, message: a.test.message, at: a.test.at, to: a.test.to } } : a);

/** What's still missing before it can be turned on, each with the step it's on. */
const problemsOf = (s: any, cover: Coverage, mail: any, d: any) => {
	const out: { step: 'sms' | 'email' | 'business'; text: string }[] = [];
	const on = channelsOf(s);
	if (on.sms) out.push(...smsProblems(cover));
	if (on.email) out.push(...mailProblems(mail));
	if (!(s?.business?.name || d.name)) out.push({ step: 'business', text: 'Give your business name' });
	return out;
};

const smsProblems = ({ accounts, countries }: Coverage): { step: 'sms'; text: string }[] => {
	if (!countries.length) return [{ step: 'sms', text: 'Connect the gateway your SMS go through' }];
	const through = (a: Coverage['accounts'][number]) => (accounts.length > 1 ? ` through ${a.gateway.name}` : '');
	return accounts.filter(a => !a.tested && a.doc.countries.length).map(a => ({ step: 'sms', text: a.doc.test?.ok ? `The keys or the sender changed. Send yourself a test SMS${through(a)} again` : `Send yourself a test SMS${through(a)}` }));
};

const mailProblems = (mail: any): { step: 'email'; text: string }[] =>
	!mail
		? [{ step: 'email', text: 'Choose the email account campaigns go out through' }]
		: mail.tested
			? []
			: [{ step: 'email', text: mail.test?.ok ? 'The email account changed. Send yourself a test email again' : 'Send yourself a test email' }];

/** What this project sends: SMS until told otherwise. */
export const channelsOf = (s: any) => ({ sms: s?.channels?.sms !== false, email: !!s?.channels?.email });

/* ---------------------------------------------------------- saving it */

/** PUT / — { channels?, business?, rules? }: any part, as set-up goes on or later from Settings. */
export const saveMarketing = async (req: any, body: any) => {
	const was = await settingsOf();
	const d = await defaults(req.project);
	const set: any = {};
	if (body.channels) {
		const on = channelsOf(was);
		const next = { sms: body.channels.sms === undefined ? on.sms : body.channels.sms === true, email: body.channels.email === undefined ? on.email : body.channels.email === true };
		if (!next.sms && !next.email) throw new TenancyError(400, 'Choose what you want to send.');
		if (was?.status === 'on') await mayChange(req, was, on, next);
		set.channels = next;
	}
	if (body.business) {
		const b = { ...(was?.business || {}), ...body.business };
		const timeZone = b.timeZone || d.timeZone;
		if (!validZone(timeZone)) throw new TenancyError(400, 'Choose your time zone from the list.');
		const name = text(b.name, 80);
		if (!name) throw new TenancyError(400, 'Give your business name. People see it when they stop your messages.');
		set.business = { name, address: text(b.address, 300), timeZone };
	}
	if (body.rules) {
		const r = { from: 9, to: 21, skipRecent: true, monthlyLimit: 0, stopWord: 'Stop', ...(was?.rules || {}), ...body.rules };
		const [from, to, limit] = [Number(r.from), Number(r.to), Number(r.monthlyLimit) || 0];
		if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > 24 || to <= from) throw new TenancyError(400, 'The sending hours end after they start.');
		if (limit < 0 || !Number.isInteger(limit)) throw new TenancyError(400, 'The monthly limit is a whole number, or 0 for no limit.');
		const stopWord = text(r.stopWord, 20).replace(/[{}\n:]/g, '').trim() || 'Stop';
		set.rules = { from, to, skipRecent: r.skipRecent !== false, monthlyLimit: limit, stopWord };
	}
	if (body.home !== undefined) {
		const home = String(body.home || '').toUpperCase();
		if (!(await coverage(was)).countries.includes(home)) throw new TenancyError(400, 'Choose one of the countries you send SMS to.');
		set.home = home;
	}
	// Adding it again after it was removed carries on from what was kept.
	if (!was || was.status === 'removed') set.status = 'setup';
	await MarketingSettings.updateOne({}, { $set: set }, { upsert: true });
	return marketingView(req);
};

/** While it's on: a channel joins once it can send, and leaves once nothing of it is waiting. */
const mayChange = async (req: any, s: any, on: { sms: boolean; email: boolean }, next: { sms: boolean; email: boolean }) => {
	if (next.sms && !on.sms) {
		const [p] = smsProblems(await coverage(s));
		if (p) throw new TenancyError(409, `${p.text} first.`, 'not_ready');
	}
	if (next.email && !on.email) {
		const [p] = mailProblems((await mailPart(req, s)).mail);
		if (p) throw new TenancyError(409, `${p.text} first.`, 'not_ready');
	}
	const gone = (['sms', 'email'] as const).filter(k => on[k] && !next[k]);
	if (!gone.length) return;
	const c: any = await MarketingCampaign.findOne({ channel: { $in: gone }, status: { $in: OPEN } }, { name: 1 }).lean();
	if (c) throw new TenancyError(409, `“${c.name}” is still waiting or sending. Stop it first, or let it finish.`, 'campaign_open');
};

/** PUT /mail and POST /mail/test: the email account and its test (mail.ts). */
export const saveMailAccount = async (req: any, body: any) => {
	await settingsReady();
	await saveMail(req, body);
	return marketingView(req);
};
export const testMailAccount = async (req: any, body: any) => {
	const s = await settingsOf();
	const r = await testMail(req, body, s?.business?.name || (await defaults(req.project)).name || req.project.name);
	return { ...r, view: await marketingView(req) };
};

/** A settings document to hang the rest on (a connection saved before anything else). */
const settingsReady = async () => {
	const s = await settingsOf();
	if (!s) await MarketingSettings.updateOne({}, { $setOnInsert: { status: 'setup' } }, { upsert: true });
	else if (s.status === 'removed') await MarketingSettings.updateOne({}, { $set: { status: 'setup' } });
};

/** PUT /sms, DELETE /sms/:gateway, POST /sms/test, POST /sms/confirm: the SMS accounts (accounts.ts). */
export const saveSmsAccount = async (req: any, body: any) => {
	await saveSms(req, body, settingsReady);
	return marketingView(req);
};
export const removeSmsAccount = async (req: any, gateway: any) => {
	const s = await settingsOf();
	await removeSms(gateway, s?.status === 'on' && channelsOf(s).sms);
	return marketingView(req);
};
export const testSmsAccount = async (req: any, body: any) => {
	const s = await settingsOf();
	const r = await testSms(req, body, s?.business?.name || (await defaults(req.project)).name || req.project.name);
	return { ...r, view: await marketingView(req) };
};

export const confirmSmsAccount = async (req: any, body: any) => ({ ...(await confirmSms(body)), view: await marketingView(req) });

/* ------------------------------------------------------ on, off, gone */

export const turnOn = async (req: any) => {
	const view = await marketingView(req);
	if (view.status === 'none') throw new TenancyError(409, 'Set Marketing up first.');
	if (view.problems.length) throw new TenancyError(409, `${view.problems[0].text} first.`, 'not_ready');
	// The business and rules as shown are what it runs on, even when nobody opened that step.
	await MarketingSettings.updateOne(
		{},
		{ $set: { status: 'on', business: { name: view.business.name, address: view.business.address, timeZone: view.business.timeZone }, rules: view.rules, turnedOnAt: view.turnedOnAt || new Date(), turnedOnBy: req.user?.name || '' } }
	);
	return marketingView(req);
};

const OPEN = ['scheduled', 'sending', 'paused'];

/** What turning it off or removing it would stop — named before it's done. */
export const openCampaigns = async () => ({
	doc: (await MarketingCampaign.find({ status: { $in: OPEN } }, { name: 1, status: 1, sendAt: 1 }).sort({ sendAt: 1 }).limit(20).lean()).map((c: any) => ({ _id: String(c._id), name: c.name, status: c.status, sendAt: c.sendAt })),
});

/** Off: the section goes, what was scheduled waits. */
export const turnOff = async (req: any) => {
	await settingsOn();
	await MarketingSettings.updateOne({}, { $set: { status: 'off' } });
	await MarketingCampaign.updateMany({ status: { $in: ['scheduled', 'sending'] } }, { $set: { status: 'paused', reason: 'Marketing was turned off.' } });
	return marketingView(req);
};

/** Removed from Widgets: what was scheduled is cancelled; contacts, results and unsubscribes stay. */
export const remove = async (req: any) => {
	await MarketingSettings.updateOne({}, { $set: { status: 'removed' } });
	await MarketingCampaign.updateMany({ status: { $in: OPEN } }, { $set: { status: 'stopped', reason: 'Marketing was removed from this project.', finishedAt: new Date() } });
	await CampaignRecipient.updateMany({ state: 'pending' }, { $set: { state: 'skipped', reason: 'The campaign was stopped' } });
	return marketingView(req);
};

/** Everything it holds, for good — only once it's removed. Links in messages already sent stop working. */
export const deleteData = async (req: any) => {
	const s = await settingsOf();
	if (s && s.status !== 'removed') throw new TenancyError(409, 'Remove Marketing from Widgets first.');
	// Answers at the gateway aren't passed here any more.
	for (const a of (await coverage(s)).accounts) if (a.gateway.hooks && a.doc.hooks) await a.gateway.hooks.leave(a.conn, hookUrl(a.doc, 'reply')).catch(() => null);
	for (const M of MARKETING_MODELS) await (M as any).deleteMany({});
	return marketingView(req);
};
