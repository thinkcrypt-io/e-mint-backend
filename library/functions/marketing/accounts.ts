import { CampaignRecipient, MarketingCampaign, MarketingContact, MessagingConnection } from '../../models/tenancy/marketing.model.js';
import { fingerprint, open, seal } from '../../../lib/crypto/secret.js';
import { countryByCode } from '../countries.function.js';
import { TenancyError } from '../tenancy.function.js';
import { allowTest, count, settingsOf } from './common.js';
import { GATEWAYS, gatewayOf, gatewaysFor, isInternational } from './gateways/index.js';
import { MAX_OWN, OWN, currencyFor, isOwn, marksOf, newOwnId, ownFrom, ownGateway, sayYes, yesFrom } from './gateways/own.js';
import type { Conn, SendResult, SmsGateway } from './gateways/types.js';
import { countryOfPhone, exampleFor, numbersOf, showPhone, toPhone } from './phone.js';
import { ruleOf, rulesPage, stopFor, type Sender, type Stop } from './rules.js';
import { measure } from './sms.js';

/**
 * The project's SMS accounts (docs/marketing/EMAIL_SMS.md E1c, §8, §21): one per gateway, each sending to countries of
 * its own. The gateway follows the number: a country is in one account at most. An account sends once a test passed with
 * its keys as they are. One the owner filled in themself (gateways/own.ts, ES-16) is an account like the others.
 */

const asObject = (m: any): Record<string, string> => (m instanceof Map ? Object.fromEntries(m) : m || {});
const opened = (v?: string) => {
	if (!v) return '';
	try {
		return open(v);
	} catch {
		return '';
	}
};

const keysOf = (g: SmsGateway, doc: any): Record<string, string> => {
	const secret = asObject(doc?.credentials);
	const shown = asObject(doc?.public);
	return Object.fromEntries(g.fields.map(f => [f.key, f.secret ? opened(secret[f.key]) : shown[f.key] || '']));
};
const hashOf = (g: SmsGateway, keys: Record<string, string>) => fingerprint(`${g.id}|${g.fields.map(f => `${f.key}=${keys[f.key] || ''}`).join('|')}${g.stamp ? `|${g.stamp}` : ''}`);
/** The gateway a saved account is with: one of ours, or the one the owner filled in. */
const gatewayFor = (doc: any): SmsGateway | null => (isOwn(doc?.gateway) ? (doc.own ? ownGateway(doc) : null) : gatewayOf(doc?.gateway));
/** An own gateway's request and keys, whatever its yes looks like: what an answer was to. */
const askedOf = (doc: any, keys: Record<string, string>) => hashOf(ownGateway({ ...doc, own: { ...doc.own, yes: null } }), keys);

export type Account = { doc: any; gateway: SmsGateway; conn: Conn; sender: Sender | null; /** Its last test passed with these keys. */ tested: boolean };

export const accountFrom = (doc: any): Account | null => {
	const gateway = gatewayFor(doc);
	if (!doc || !gateway?.ready) return null;
	const keys = keysOf(gateway, doc);
	return { doc, gateway, conn: { keys }, sender: gateway.senderOf?.(keys) || null, tested: !!doc.test?.ok && doc.test.keysHash === hashOf(gateway, keys) };
};

const SECRET = '+credentials';
const docs = (): Promise<any[]> => MessagingConnection.find({ channel: 'sms' }).select(SECRET).sort({ createdAt: 1 }).lean() as any;

export type Coverage = { accounts: Account[]; countries: string[]; home: string; of: (country: string) => Account | null };

/** Every account, which one a country's numbers go through, and the project's own country. */
export const coverage = async (settings?: any): Promise<Coverage> => {
	const [s, list] = await Promise.all([settings === undefined ? settingsOf() : settings, docs()]);
	const accounts = list.map(accountFrom).filter(Boolean) as Account[];
	const by = new Map<string, Account>();
	for (const a of accounts) for (const c of a.doc.countries || []) if (!by.has(c)) by.set(c, a);
	const countries = [...by.keys()];
	return { accounts, countries, home: by.has(s?.home) ? s.home : countries[0] || 'BD', of: c => by.get(c) || null };
};

export const priceIn = (a: Account, country: string): number => a.doc.prices?.[country] ?? a.doc.price ?? 0;
export const currencyOf = (a: Account): string => a.doc.currency || a.gateway.price.currency;
export const stopIn = (a: Account, country: string): Stop => stopFor(country, a.sender, !!a.gateway.hooks);

/* ------------------------------------------------------------ the view */

const accountView = (a: Account) => {
	const { doc, gateway: g, conn } = a;
	return {
		gateway: g.id,
		name: g.name,
		countries: doc.countries || [],
		keys: Object.fromEntries(g.fields.map(f => [f.key, f.secret ? { set: !!conn.keys[f.key] } : { set: !!conn.keys[f.key], value: conn.keys[f.key] }])),
		sender: a.sender,
		currency: currencyOf(a),
		tested: a.tested,
		test: doc.test ? { ok: !!doc.test.ok, message: doc.test.message, at: doc.test.at, to: showPhone(doc.test.to), ...(doc.own && answerOf(a)) } : null,
		...(doc.own && { own: ownView(doc.own, conn.keys) }),
		balance: doc.balance || null,
		/** It says whether each SMS arrived. */
		reports: !!g.hooks,
		replies: g.hooks && a.sender?.kind !== 'name' ? { state: doc.replies?.state || 'off', message: doc.replies?.message || '', url: hookUrl(doc, 'reply') } : null,
	};
};

/** As the panel's form shows it again: a key is only said to be there. */
const ownView = (o: any, keys: Record<string, string>) => ({
	name: o.name,
	method: o.method,
	url: o.url,
	body: o.body,
	numbers: o.numbers,
	parts: o.parts.map((p: any) => (p.role === 'key' ? { ...p, value: '', set: !!keys[p.id] } : p)),
	/** What its yes looks like, in words; '' until a test showed it. */
	yes: sayYes(o.yes),
});
/** What it said to the last test, and whether we still have to hear if the SMS arrived. */
const answerOf = ({ doc, conn }: Account) => {
	const t = doc.test;
	if (!t.answer && !t.status) return {};
	const asking = !t.ok && t.status >= 200 && t.status < 300 && !!t.asked && t.asked === askedOf(doc, conn.keys);
	return { status: t.status, answer: t.answer, asking, marks: asking ? marksOf(t.answer || '', t.to).map(m => m.label) : [] };
};

const clock = (h: number) => `${h % 12 || 12} ${h < 12 || h === 24 ? 'am' : 'pm'}`;

/** One country it sends to: through which gateway, for how much, how people stop, and what to know first. */
const countryView = (country: string, a: Account) => {
	const r = ruleOf(country);
	const stop = stopIn(a, country);
	return {
		code: country,
		name: countryByCode(country)?.name || country,
		gateway: a.gateway.id,
		price: priceIn(a, country),
		currency: currencyOf(a),
		stop,
		links: r.links,
		saysWho: !!r.saysWho,
		hours: r.hours ? `${clock(r.hours[0])} to ${clock(r.hours[1])}` : '',
	};
};

export const smsView = (cover: Coverage) => ({
	accounts: cover.accounts.map(accountView),
	sending: cover.countries.map(c => countryView(c, cover.of(c)!)),
});

/** What set-up says about a country before it's chosen: GET /sms/country/:code. */
export const countryRules = (code: any) => {
	const c = countryByCode(code);
	if (!c) throw new TenancyError(400, 'Choose a country from the list.');
	const r = ruleOf(c.code);
	const local = GATEWAYS.find(g => g.ready && g.countries.includes(c.code));
	return {
		code: c.code,
		name: c.name,
		hours: r.hours ? `${clock(r.hours[0])} to ${clock(r.hours[1])}` : '',
		before: r.before,
		/** An international gateway costs far more where there's a local one. */
		dear: local ? `${local.name} is made for ${c.name} and costs far less there: ${local.price.note}.` : '',
		page: rulesPage(c.code),
	};
};

/* -------------------------------------------------------------- saving */

/** Where the gateway reaches this server; the last part is a person's code, for a delivery report. */
export const hookUrl = (doc: any, what: 'status' | 'reply', code = '') => (doc.hooks ? `${doc.hooks}/public/sms/${doc.gateway}/${doc._id}/${what}${code ? `/${code}` : ''}` : '');

const origin = (req: any) => String(process.env.PUBLIC_API_URL || `${String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0]}://${req.get('host')}`).replace(/\/$/, '');
/** Gateways only call https addresses; a smoke test's stub calls this computer. */
const reachable = (url: string) => /^https:\/\//.test(url) || (process.env.NODE_ENV !== 'production' && !!process.env.TWILIO_STUB_URL);

const aPrice = (v: any) => {
	const n = Number(v);
	if (!Number.isFinite(n) || n < 0 || n > 1000) throw new TenancyError(400, 'The price of one SMS is a number, like 0.35.');
	return n;
};

/**
 * PUT /sms — { gateway, countries, keys: { name: value }, prices: { US: 0.0083 }, takeReplies? }. A key left blank keeps
 * the one stored; a country taken here leaves the account it was in. Saving looks the balance up, which also checks the
 * keys; the test SMS (testSms) checks the sender. ({ country, price } is the panel's from before ES-15.)
 * One of the owner's own: gateway `own` for a new one or its id, `own` its request (gateways/own.ts), and `currency`.
 */
export const saveSms = async (req: any, body: any, ready: () => Promise<any>) => {
	const all = await docs();
	const mine = all.find(d => d.gateway === body?.gateway) || null;
	const own = isOwn(body?.gateway) ? await ownSaved(all, mine, body) : null;
	const g = own ? ownGateway({ gateway: own.id, own: own.own }) : gatewayOf(body?.gateway);
	if (!g) throw new TenancyError(400, 'Choose an SMS gateway.');
	const countries = [...new Set((Array.isArray(body?.countries) ? body.countries : body?.country ? [body.country] : mine?.countries || []).map((c: any) => String(c || '').toUpperCase()))] as string[];
	if (countries.some(c => !countryByCode(c)) || (!countries.length && !mine)) throw new TenancyError(400, 'Choose the country you send SMS to.');
	for (const c of countries) if (!own && !gatewaysFor(c).includes(g)) throw new TenancyError(400, `${g.name} doesn’t send to ${countryByCode(c)!.name}. Choose another gateway there.`);
	if (!g.ready) throw new TenancyError(400, `${g.name} is coming soon.`, 'gateway_coming');
	// Read before the new ones are put in: they may be the same object.
	const before = mine && gatewayFor(mine);
	const old = before && keysOf(before, mine);
	const sealed = asObject(mine?.credentials);
	// An own gateway's fields come and go: a key that's gone isn't kept.
	const credentials = own ? Object.fromEntries(g.fields.filter(f => sealed[f.key]).map(f => [f.key, sealed[f.key]])) : { ...sealed };
	const shown = { ...asObject(mine?.public) };
	for (const f of g.fields) {
		const typed = String((own ? own.typed : body?.keys)?.[f.key] ?? '').trim().slice(0, own ? 1000 : 500);
		if (!typed) continue;
		const v = g.tidy?.(f.key, typed) ?? typed;
		if (f.secret)
			try {
				credentials[f.key] = seal(v);
			} catch {
				throw new TenancyError(500, 'This server can’t store keys yet (SECRET_ENCRYPTION_KEY isn’t set). Tell MINT’s team.', 'secret_key_missing');
			}
		else shown[f.key] = v;
	}
	const keys = keysOf(g, { credentials, public: shown });
	for (const f of g.fields) if (!keys[f.key]) throw new TenancyError(400, `Paste your ${g.name} ${f.label}.`);
	const bad = g.checkKeys?.(keys);
	if (bad) throw new TenancyError(400, `${bad}.`);
	for (const c of countries) {
		const no = g.senderProblem?.(keys, c);
		if (no) throw new TenancyError(400, no);
	}
	await mayMove(all, mine, countries);
	const typedPrices: Record<string, any> = { ...(body?.price !== undefined && countries[0] && { [countries[0]]: body.price }), ...(body?.prices || {}) };
	for (const c of countries) if (typedPrices[c] !== undefined && typedPrices[c] !== '') typedPrices[c] = aPrice(typedPrices[c]);
	const conn = { keys };
	const b = g.balance ? await g.balance(conn) : null;
	const same = !!old && hashOf(g, keys) === hashOf(before!, old);
	// A mistyped key doesn't take the place of one that works: scheduled campaigns still need it.
	if (b && !b.ok && old && !same && accountFrom(mine)?.tested && !mine.balance?.error) throw new TenancyError(400, `${b.message} Nothing was changed: the key you had is still in use.`, 'key_refused');
	const currency = (b?.ok && b.currency) || (own && own.currency) || mine?.currency || (own ? currencyFor(countries[0]) : g.price.currency);
	const prices: Record<string, number> = {};
	for (const c of countries) {
		const typed = typedPrices[c];
		// The gateway's own price list, where it has one; else what it usually is at a local one. 0: we don't know.
		prices[c] = typed !== undefined && typed !== '' ? typed : mine?.prices?.[c] || (mine?.countries?.includes(c) && mine.price) || (b?.ok && (await listPrice(g, conn, c, currency))) || (isInternational(g) ? 0 : g.price.from);
	}
	await ready();
	const doc: any = await MessagingConnection.findOneAndUpdate(
		{ channel: 'sms', gateway: g.id },
		{
			$set: {
				countries,
				credentials,
				public: shown,
				prices,
				price: prices[countries[0]] ?? mine?.price ?? 0,
				currency,
				...(own && { own: own.own }),
				balance: !b ? null : b.ok ? { amount: b.amount, at: new Date(), error: '' } : { amount: null, at: new Date(), error: b.message },
				...(reachable(origin(req)) && { hooks: origin(req) }),
				...(!mine && { connectedBy: req.user?.name || '' }),
			},
			$setOnInsert: { channel: 'sms', gateway: g.id },
		},
		{ upsert: true, new: true }
	).lean();
	await MessagingConnection.updateMany({ channel: 'sms', gateway: { $ne: g.id } }, { $pull: { countries: { $in: countries } } });
	if (b?.ok && g.hooks && doc.hooks && (!same || body?.takeReplies === true || doc.replies?.state !== 'on')) {
		const replies = await g.hooks.listen(conn, hookUrl(doc, 'reply'), body?.takeReplies === true);
		await MessagingConnection.updateOne({ _id: doc._id }, { $set: { replies } });
	}
	await knowCountries(countries.filter(c => !mine?.countries?.includes(c)));
};

/** The owner's own gateway as it's to be saved: what was typed, or what's there when only its countries or prices change. */
const ownSaved = async (all: any[], mine: any, body: any) => {
	if (!mine && body.gateway !== OWN) throw new TenancyError(404, 'This gateway isn’t connected.');
	if (!mine && all.filter(d => isOwn(d.gateway)).length >= MAX_OWN) throw new TenancyError(409, `That’s ${MAX_OWN} SMS companies of your own. Remove one you don’t use first.`);
	const currency = body.currency === undefined ? '' : String(body.currency || '').toUpperCase();
	if (currency && !/^[A-Z]{3}$/.test(currency)) throw new TenancyError(400, 'Choose the currency from the list.');
	const id: string = mine?.gateway || newOwnId();
	if (mine && !body.own) return { id, own: mine.own, typed: {} as Record<string, string>, currency };
	const made = await ownFrom(body.own, mine?.own || null, mine ? keysOf(ownGateway(mine), mine) : {});
	const names = [...GATEWAYS.filter(g => g.ready).map(g => g.name), ...all.filter(d => d !== mine && d.own).map(d => d.own.name)];
	const twin = names.find(n => n.toLowerCase() === made.own.name.toLowerCase());
	if (twin) throw new TenancyError(400, `There’s already one called ${twin}. Give this one another name.`);
	return { id, ...made, currency };
};

const listPrice = async (g: SmsGateway, conn: Conn, country: string, currency: string) => {
	const p = await g.priceIn?.(conn, country).catch(() => null);
	return p && p.currency === currency ? p.amount : 0;
};

/** A country can't be left while a campaign is on its way to people there. */
const mayMove = async (all: any[], mine: any, countries: string[]) => {
	const left = (mine?.countries || []).filter((c: string) => !countries.includes(c));
	if (left.length) await notWaiting(left);
	if (mine && !countries.length && !all.some(d => d.gateway !== mine.gateway && d.countries?.length)) throw new TenancyError(400, 'Keep at least one country to send to.');
};
const notWaiting = async (countries: string[]) => {
	const waiting: any[] = await MarketingCampaign.find({ channel: 'sms', status: { $in: ['scheduled', 'sending', 'paused'] } }, { name: 1, routes: 1 }).lean();
	// Before ES-15 there was only Bangladesh.
	const c = waiting.find(w => countries.some(x => (w.routes ? w.routes[x] : x === 'BD')));
	if (c) throw new TenancyError(409, `“${c.name}” is on its way to people in ${countryByCode(countries.find(x => (c.routes ? c.routes[x] : x === 'BD'))!)?.name || 'that country'}. Stop it first, or let it finish.`, 'campaign_open');
};

/** Numbers saved before this country was known to Mint, or under another +1 country, are put in it. */
const knowCountries = async (countries: string[]) => {
	for (const country of countries) {
		const numbers = numbersOf(country);
		if (numbers) await MarketingContact.updateMany({ phone: numbers, country: { $ne: country } }, { $set: { country } }, { timestamps: false });
	}
};

/** DELETE /sms/:gateway — its keys are deleted, and its countries aren't sent to until another account takes them. */
export const removeSms = async (gateway: any, needed: boolean) => {
	const all = await docs();
	const mine = all.find(d => d.gateway === String(gateway || ''));
	if (!mine) throw new TenancyError(404, 'This gateway isn’t connected.');
	if (needed && !all.some(d => d !== mine && d.countries?.length)) throw new TenancyError(409, 'It’s the only gateway your SMS go through. Connect another first, or stop using SMS.', 'last_gateway');
	await notWaiting(mine.countries || []);
	const a = accountFrom(mine);
	if (a?.gateway.hooks && mine.hooks) await a.gateway.hooks.leave(a.conn, hookUrl(mine, 'reply')).catch(() => null);
	await MessagingConnection.deleteOne({ _id: mine._id });
};

/* ------------------------------------------------------------- testing */

export type Route = { phone: string; country: string; account: Account; stop: Stop };

/** The number typed for a test, and the account it goes through: its country's, or the one being set up. */
export const routeFor = async (to: any, gateway?: any): Promise<Route> => {
	const cover = await coverage();
	if (!cover.accounts.length) throw new TenancyError(409, 'Connect your SMS gateway first.', 'sms_not_connected');
	const tested = gateway ? cover.accounts.find(a => a.gateway.id === gateway) : null;
	// A number without its country is from where the account being tested sends.
	const home = tested && !tested.doc.countries.includes(cover.home) ? tested.doc.countries[0] || cover.home : cover.home;
	const phone = toPhone(to, home);
	if (!phone) throw new TenancyError(400, `Type your mobile number, like ${exampleFor(home)}.`);
	const country = await countryOfPhone(phone);
	const account = gateway ? tested : cover.of(country);
	const name = countryByCode(country)?.name;
	if (!account) throw new TenancyError(400, gateway ? 'Connect this gateway first.' : `You don’t send SMS to ${name || 'that country'} yet. Add it in Marketing settings, or use a number from a country you send to.`);
	if (!isInternational(account.gateway) && !account.gateway.countries.includes(country)) throw new TenancyError(400, `${account.gateway.name} only sends to ${account.gateway.countries.map(c => countryByCode(c)?.name || c).join(' and ')}. Use a number from there.`);
	return { phone, country, account, stop: stopIn(account, country) };
};

/** One message, through whichever way the gateway takes them. */
export const sendOne = (a: Account, to: string, text: string): Promise<SendResult> => (a.gateway.sendOne ? a.gateway.sendOne(a.conn, { to, text }) : a.gateway.send!(a.conn, [{ to, text }]));

/** How long a test waits for the gateway to say whether it arrived. */
const LOOKS = 5;
const LOOK_MS = () => (process.env.NODE_ENV !== 'production' && Number(process.env.SMS_LOOK_MS)) || 1500;

/** Sends one real SMS now, to one number — set-up's test and the composer's "Send me a test". */
export const sendTest = async (req: any, { phone, country, account: a }: Route, message: string) => {
	const problem = a.gateway.textProblem?.(a.conn.keys, message);
	if (problem) throw new TenancyError(400, problem);
	allowTest(String(req.project._id));
	const r = await sendOne(a, phone, message);
	// A company that fails after it answered may still have charged for it; one it refused isn't counted.
	if (r.state !== 'sent') return { ok: false, message: r.message, answer: r.answer };
	const parts = measure(message).parts;
	await count((await settingsOf())?.business?.timeZone || 'UTC', { tests: 1, parts, ...spent(currencyOf(a), parts * priceIn(a, country)) });
	// Some only say no after taking it: an unregistered US number, a country not switched on.
	for (let i = 0; a.gateway.outcomeOf && i < LOOKS; i++) {
		await new Promise(go => setTimeout(go, LOOK_MS()));
		const o = await a.gateway.outcomeOf(a.conn, r.id).catch(() => null);
		if (o?.state === 'undelivered') return { ok: false, message: `${a.gateway.name} took it, but it didn’t arrive. ${o.message}` };
		if (o) return { ok: true, message: `It arrived at ${showPhone(phone)}.` };
	}
	return { ok: true, message: `Sent to ${showPhone(phone)}. It should arrive in a minute.`, answer: r.answer };
};

/** What was spent, as the daily and the campaign's totals keep it: by currency. */
export const spent = (currency: string, amount: number): Record<string, number> => (amount && /^[A-Z]{3}$/.test(currency) ? { [`spent.${currency}`]: Math.round(amount * 1e5) / 1e5 } : {});

/** POST /sms/test — { to, gateway? }: set-up's test. Passing it with these keys is what lets an account send. */
export const testSms = async (req: any, body: any, name: string) => {
	const route = await routeFor(body?.to, body?.gateway || (await coverage()).accounts[0]?.gateway.id);
	const { account: a } = route;
	// A brand-name sender only takes Bangla.
	const bangla = !!a.gateway.textProblem?.(a.conn.keys, 'x');
	const r = await sendTest(req, route, bangla ? `${name}: পরীক্ষামূলক মেসেজ। আপনার এসএমএস ঠিকমতো কাজ করছে।` : `${name}: this is a test. Your SMS works.`);
	const asked = a.doc.own ? { status: r.answer?.status || 0, answer: r.answer?.text || '', asked: askedOf(a.doc, a.conn.keys) } : {};
	await MessagingConnection.updateOne({ _id: a.doc._id }, { $set: { test: { ok: r.ok, message: r.message, at: new Date(), to: route.phone, keysHash: r.ok ? hashOf(a.gateway, a.conn.keys) : '', ...asked } } });
	return { ok: r.ok, message: r.message };
};

/**
 * POST /sms/confirm — { gateway, arrived, mark? | text? }: whether the test of an own gateway reached the phone, and the
 * part of its answer that shows it did. That's how each later "yes" is known.
 */
export const confirmSms = async (body: any) => {
	const a = (await coverage()).accounts.find(x => x.gateway.id === body?.gateway && x.doc.own);
	if (!a) throw new TenancyError(404, 'This gateway isn’t connected.');
	const { doc } = a;
	const t = doc.test;
	if (!t || (answerOf(a) as any).asking !== true) throw new TenancyError(409, 'Send yourself a test SMS first.');
	if (body.arrived !== true) {
		const message = `It didn’t arrive. What ${doc.own.name} answered may say why. Compare the fields with its API page, then test again.`;
		await MessagingConnection.updateOne({ _id: doc._id }, { $set: { test: { ...t, ok: false, message, asked: '', keysHash: '' } } });
		return { ok: false, message };
	}
	const own = { ...doc.own, yes: yesFrom(body, t.answer || '', t.to) };
	const message = `It arrived at ${showPhone(t.to)}.`;
	await MessagingConnection.updateOne({ _id: doc._id }, { $set: { own, test: { ...t, ok: true, message, keysHash: hashOf(ownGateway({ ...doc, own }), a.conn.keys) } } });
	return { ok: true, message };
};

/* ------------------------------------------------------------- balance */

export type BalanceNow = { gateway: string; name: string; amount: number | null; error: string; at?: Date; currency: string };

/** An account's balance now, kept for a minute so opening pages doesn't ask the gateway each time. */
export const balanceOf = async (a: Account, fresh = false): Promise<BalanceNow> => {
	const { doc, gateway: g } = a;
	const view = (b: any) => ({ gateway: g.id, name: g.name, amount: b?.amount ?? null, error: b?.error || '', at: b?.at, currency: currencyOf(a) });
	if (!g.balance) return view(null);
	if (Date.now() - new Date(doc.balance?.at || 0).getTime() < (fresh ? 5_000 : 60_000)) return view(doc.balance);
	const b = await g.balance(a.conn);
	const balance = b.ok ? { amount: b.amount, at: new Date(), error: '' } : { amount: doc.balance?.amount ?? null, at: new Date(), error: b.message };
	await MessagingConnection.updateOne({ _id: doc._id }, { $set: { balance } });
	return view(balance);
};

/** GET /sms/balance — of every account. `balance`: the first one's, for the panel from before ES-15. */
export const balancesNow = async () => {
	const balances = await Promise.all((await coverage()).accounts.map(a => balanceOf(a, true)));
	return { balance: balances[0] || null, balances };
};

/** What a campaign's gateways tell about delivery. */
export const reportsOf = (c: any): 'all' | 'some' | 'none' => {
	const ids = [...new Set(Object.values(c.routes || {}).map((r: any) => r.gateway))];
	const some = ids.filter(id => gatewayOf(id as string)?.hooks);
	return !some.length ? 'none' : some.length === ids.length ? 'all' : 'some';
};

/** The last SMS that went to a number: what an answer is about. */
export const lastTo = (phone: string): Promise<any> => CampaignRecipient.findOne({ to: phone, sentAt: { $gt: new Date(Date.now() - 90 * 24 * 3600_000) } }).sort({ sentAt: -1 }).lean() as any;
