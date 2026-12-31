import { CampaignRecipient, MARKETING_MODELS, MarketingCampaign, MarketingContact, MarketingSettings, MessagingConnection } from '../../models/tenancy/marketing.model.js';
import Organization from '../../models/tenancy/organization.model.js';
import CommerceSettings from '../../models/tenancy/commerceSettings.model.js';
import { fingerprint, open, seal } from '../../../lib/crypto/secret.js';
import { projectBusiness } from '../business.function.js';
import { countryByCode } from '../countries.function.js';
import { TenancyError } from '../tenancy.function.js';
import { validZone, zoneForCountry } from '../commerce/zones.js';
import { allowTest, count, may, settingsOf, settingsOn, text } from './common.js';
import { emailReady, mailPart, saveMail, testMail } from './mail.js';
import { GATEWAYS, gatewayOf, gatewaysFor } from './gateways/index.js';
import type { Conn, SmsGateway } from './gateways/types.js';
import { showPhone, toPhone } from './phone.js';
import { linkBase, measure } from './sms.js';

/**
 * Setting up the Marketing widget (docs/marketing/EMAIL_SMS.md E1a–E1e): what it sends (SMS, email or both), the country
 * and its gateway, the email account (mail.ts), the business and its hours — then on, off or removed. It saves as it
 * goes; it can only be turned on once each channel chosen passed its test with its keys as they are.
 */

const SECRET = '+credentials';
const asObject = (m: any): Record<string, string> => (m instanceof Map ? Object.fromEntries(m) : m || {});
const opened = (v?: string) => {
	if (!v) return '';
	try {
		return open(v);
	} catch {
		return '';
	}
};

/* ------------------------------------------------------ the SMS account */

export const connectionDoc = (): Promise<any> => MessagingConnection.findOne({ channel: 'sms' }).select(SECRET).lean() as any;

export const keysOf = (g: SmsGateway, doc: any): Record<string, string> => {
	const secret = asObject(doc?.credentials);
	const shown = asObject(doc?.public);
	return Object.fromEntries(g.fields.map(f => [f.key, f.secret ? opened(secret[f.key]) : shown[f.key] || '']));
};

const hashOf = (g: SmsGateway, keys: Record<string, string>) => fingerprint(`${g.id}|${g.fields.map(f => `${f.key}=${keys[f.key] || ''}`).join('|')}`);

/** The account ready to send with: its gateway, its keys opened — or null when it isn't connected or its test is out of date. */
export const usableSms = async () => {
	const doc = await connectionDoc();
	const gateway = gatewayOf(doc?.gateway);
	if (!doc || !gateway?.ready) return null;
	const keys = keysOf(gateway, doc);
	if (!doc.test?.ok || doc.test.keysHash !== hashOf(gateway, keys)) return null;
	return { doc, gateway, conn: { keys } as Conn };
};

const connectionView = (doc: any) => {
	const g = gatewayOf(doc?.gateway);
	if (!doc || !g) return null;
	const keys = keysOf(g, doc);
	return {
		gateway: g.id,
		name: g.name,
		countries: doc.countries || [],
		keys: Object.fromEntries(g.fields.map(f => [f.key, f.secret ? { set: !!keys[f.key] } : { set: !!keys[f.key], value: keys[f.key] }])),
		price: doc.price || 0,
		currency: doc.currency || g.price.currency,
		tested: !!doc.test?.ok && doc.test.keysHash === hashOf(g, keys),
		test: doc.test ? { ok: !!doc.test.ok, message: doc.test.message, at: doc.test.at, to: showPhone(doc.test.to) } : null,
		balance: doc.balance || null,
	};
};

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
});

/* ------------------------------------------------------------ the view */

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
	const [s, doc, d] = await Promise.all([settingsOf(), connectionDoc(), defaults(req.project)]);
	const { mail, accounts, mayConnect } = await mailPart(req, s);
	const status = !s || s.status === 'removed' ? 'none' : s.status;
	const country = doc?.countries?.[0] || d.country;
	const home = countryByCode(country);
	const sms = connectionView(doc);
	const can = { view: may(req.permissions, 'view'), write: may(req.permissions, 'write'), send: may(req.permissions, 'send'), setup: may(req.permissions, 'setup') };
	return {
		status,
		can,
		channels: channelsOf(s),
		emailReady: emailReady(),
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
		// Sender IDs and balances are for those who can use them; the key never leaves the server.
		sms: can.setup || can.write ? sms : sms && { name: sms.name, tested: sms.tested, currency: sms.currency, price: sms.price },
		mail: can.setup || can.write ? mail : mail && { name: mail.name, email: mail.email, fromName: mail.fromName, tested: mail.tested },
		// Set-up's choice of accounts, and whether this person may connect another.
		...(can.setup && { mailAccounts: accounts, mayConnect }),
		linkBase: linkBase(),
		// What's kept when it was removed or never on: contacts from before.
		contacts: await MarketingContact.countDocuments({}),
		turnedOnAt: s?.turnedOnAt || null,
		problems: problemsOf(s, sms, mail, d),
	};
};

/** What's still missing before it can be turned on, each with the step it's on. */
const problemsOf = (s: any, sms: any, mail: any, d: any) => {
	const out: { step: 'sms' | 'email' | 'business'; text: string }[] = [];
	const on = channelsOf(s);
	if (on.sms) out.push(...smsProblems(sms));
	if (on.email) out.push(...mailProblems(mail));
	if (!(s?.business?.name || d.name)) out.push({ step: 'business', text: 'Give your business name' });
	return out;
};

const smsProblems = (sms: any) => {
	const out: { step: 'sms'; text: string }[] = [];
	if (!sms) out.push({ step: 'sms', text: 'Connect the gateway your SMS go through' });
	else if (!sms.tested) out.push({ step: 'sms', text: sms.test?.ok ? 'The key or sender ID changed. Send yourself a test SMS again' : 'Send yourself a test SMS' });
	return out;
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
		if (next.email && !emailReady()) throw new TenancyError(400, 'Email is coming soon. Choose SMS for now.', 'email_coming');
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
	// Adding it again after it was removed carries on from what was kept.
	if (!was || was.status === 'removed') set.status = 'setup';
	await MarketingSettings.updateOne({}, { $set: set }, { upsert: true });
	return marketingView(req);
};

/** While it's on: a channel joins once it can send, and leaves once nothing of it is waiting. */
const mayChange = async (req: any, s: any, on: { sms: boolean; email: boolean }, next: { sms: boolean; email: boolean }) => {
	if (next.sms && !on.sms) {
		const [p] = smsProblems(connectionView(await connectionDoc()));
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

/**
 * PUT /sms — { country, gateway, keys: { name: value }, price } — a key left blank keeps the one stored. Saving looks
 * the balance up, which also checks the API key; the test SMS (testSms) checks the sender.
 */
export const saveSms = async (req: any, body: any) => {
	const country = String(body?.country || '').toUpperCase();
	if (!countryByCode(country)) throw new TenancyError(400, 'Choose the country you send SMS to.');
	const g = gatewayOf(body?.gateway);
	if (!g || !gatewaysFor(country).includes(g)) throw new TenancyError(400, 'Choose a gateway that works in that country.');
	if (!g.ready) throw new TenancyError(400, `${g.name} is coming soon. For now you can send SMS in Bangladesh, through BulkSMSBD.`, 'gateway_coming');
	const was = await connectionDoc();
	const mine = was?.gateway === g.id ? was : null;
	// Read before the new ones are put in: they may be the same object.
	const old = mine && keysOf(g, mine);
	const credentials = asObject(mine?.credentials);
	const shown = asObject(mine?.public);
	for (const f of g.fields) {
		const v = String(body?.keys?.[f.key] ?? '').trim().slice(0, 500);
		if (!v) continue;
		if (f.secret)
			try {
				credentials[f.key] = seal(v);
			} catch {
				throw new TenancyError(500, 'This server can’t store keys yet (SECRET_ENCRYPTION_KEY isn’t set). Tell MINT’s team.', 'secret_key_missing');
			}
		else shown[f.key] = v;
	}
	const keys = Object.fromEntries(g.fields.map(f => [f.key, f.secret ? opened(credentials[f.key]) : shown[f.key] || '']));
	for (const f of g.fields) if (!keys[f.key]) throw new TenancyError(400, `Paste your ${g.name} ${f.label}.`);
	const bad = g.checkKeys?.(keys);
	if (bad) throw new TenancyError(400, `${bad}.`);
	const price = body?.price === undefined || body?.price === '' ? mine?.price || g.price.from : Number(body.price);
	if (!Number.isFinite(price) || price < 0 || price > 1000) throw new TenancyError(400, 'The price of one SMS is a number, like 0.35.');
	const b = await g.balance!({ keys });
	// A mistyped key doesn't take the place of one that works: scheduled campaigns still need it.
	if (!b.ok && old && mine.test?.ok && mine.test.keysHash === hashOf(g, old) && !mine.balance?.error && hashOf(g, keys) !== hashOf(g, old))
		throw new TenancyError(400, `${b.message} Nothing was changed: the key you had is still in use.`, 'key_refused');
	await settingsReady();
	await MessagingConnection.updateOne(
		{ channel: 'sms', gateway: g.id },
		{
			$set: {
				countries: [country],
				credentials,
				public: shown,
				price,
				currency: g.price.currency,
				balance: b.ok ? { amount: b.amount, at: new Date(), error: '' } : { amount: null, at: new Date(), error: b.message },
				...(!mine && { connectedBy: req.user?.name || '' }),
			},
			$setOnInsert: { channel: 'sms', gateway: g.id },
		},
		{ upsert: true }
	);
	return marketingView(req);
};

/** A settings document to hang the rest on (a connection saved before anything else). */
const settingsReady = async () => {
	const s = await settingsOf();
	if (!s) await MarketingSettings.updateOne({}, { $setOnInsert: { status: 'setup' } }, { upsert: true });
	else if (s.status === 'removed') await MarketingSettings.updateOne({}, { $set: { status: 'setup' } });
};

/** Sends one real SMS now, to one number — set-up's test and the composer's "Send me a test". */
export const sendTest = async (req: any, to: any, message: string) => {
	const doc = await connectionDoc();
	const g = gatewayOf(doc?.gateway);
	if (!doc || !g?.ready) throw new TenancyError(409, 'Connect your SMS gateway first.', 'sms_not_connected');
	const phone = toPhone(to, doc.countries?.[0] || 'BD');
	if (!phone) throw new TenancyError(400, 'Type your mobile number, like 01712 345678.');
	const keys = keysOf(g, doc);
	const problem = g.textProblem?.(keys, message);
	if (problem) throw new TenancyError(400, problem);
	allowTest(String(req.project._id));
	const r = await g.send!({ keys }, [{ to: phone, text: message }]);
	const s = await settingsOf();
	if (r.state === 'sent') {
		const parts = measure(message).parts;
		await count(s?.business?.timeZone || 'UTC', { tests: 1, parts, cost: parts * (doc.price || 0) });
	}
	return { ok: r.state === 'sent', message: r.state === 'sent' ? '' : r.message, phone, gateway: g, keys, doc };
};

/** POST /sms/test — { to }: the set-up's test. Passing it with these keys is what lets the widget be turned on. */
export const testSms = async (req: any, body: any) => {
	const s = await settingsOf();
	const d = s?.business?.name ? null : await defaults(req.project);
	const name = s?.business?.name || d?.name || req.project.name;
	const doc = await connectionDoc();
	const g = gatewayOf(doc?.gateway);
	// A brand-name sender only takes Bangla.
	const bangla = !!g?.textProblem?.(keysOf(g, doc), 'x');
	const r = await sendTest(req, body?.to, bangla ? `${name}: পরীক্ষামূলক মেসেজ। আপনার এসএমএস ঠিকমতো কাজ করছে।` : `${name}: this is a test. Your SMS works.`);
	const message = r.ok ? `Sent to ${showPhone(r.phone)}. It should arrive in a minute.` : r.message;
	await MessagingConnection.updateOne({ _id: r.doc._id }, { $set: { test: { ok: r.ok, message, at: new Date(), to: r.phone, keysHash: r.ok ? hashOf(r.gateway, r.keys) : '' } } });
	return { ok: r.ok, message, view: await marketingView(req) };
};

/** The balance now, kept for a minute so opening pages doesn't ask the gateway each time. */
export const balanceNow = async (fresh = false) => {
	const doc = await connectionDoc();
	const g = gatewayOf(doc?.gateway);
	if (!doc || !g?.balance) return null;
	const age = Date.now() - new Date(doc.balance?.at || 0).getTime();
	if (age < (fresh ? 5_000 : 60_000)) return { ...doc.balance, currency: doc.currency };
	const b = await g.balance({ keys: keysOf(g, doc) });
	const balance = b.ok ? { amount: b.amount, at: new Date(), error: '' } : { amount: doc.balance?.amount ?? null, at: new Date(), error: b.message };
	await MessagingConnection.updateOne({ _id: doc._id }, { $set: { balance } });
	return { ...balance, currency: doc.currency };
};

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
	for (const M of MARKETING_MODELS) await (M as any).deleteMany({});
	return marketingView(req);
};
