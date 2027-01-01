import { MarketingCampaign } from '../../models/tenancy/marketing.model.js';
import { countryByCode } from '../countries.function.js';
import { TenancyError } from '../tenancy.function.js';
import { balanceOf, coverage, currencyOf, priceIn, routeFor, sendTest, stopIn, type Account, type Coverage } from './accounts.js';
import type { Problem } from './campaigns.js';
import { newCode } from './codes.js';
import { hoursText, partsThisMonth, plural, rulesOf, settingsOf } from './common.js';
import { channelsOf } from './setup.js';
import { countryOfPlace, finishIn, nextOpenIn, ruleOf, type Clock, type Stop } from './rules.js';
import { MAX_LINKS, MAX_PARTS, SAMPLE_CODE, compose, hasAddress, hasTags, linksIn, measure, tagsIn } from './sms.js';
import { firstPerson, personOf, placesOf, reachCursor, whoOf } from './who.js';

/**
 * What an SMS campaign has of its own up to the moment it starts (docs/marketing/EMAIL_SMS.md E5, E6, §21): its check,
 * its test, and when it may go out. Each person's country decides the gateway, the price, the hours and how they stop.
 */

export const NO_SMS = 'Your SMS account needs a test SMS before it can send. Open Marketing settings.';
const noSms = (cover: Coverage, a?: Account) => (a && cover.accounts.length > 1 ? `${a.gateway.name} needs a test SMS before it can send. Open Marketing settings.` : NO_SMS);

/** About what one batch takes, for "it ends at". */
const BATCH_SECONDS = 5;
export const paceOf = (a: Account) => a.gateway.pace?.(a.conn.keys) || { batch: a.gateway.batch, seconds: BATCH_SECONDS };

export const clockOf = (s: any, cover: Coverage): Clock => ({ rules: rulesOf(s), timeZone: s?.business?.timeZone || 'UTC', home: cover.home });

const nameOf = (country: string) => countryByCode(country)?.name || country;
const listOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '');
export const neverOpen = (country: string) => `Your sending hours and the hours SMS may arrive in ${nameOf(country)} don’t meet. Make yours longer in Marketing settings.`;

/** When the first of them may get it. Places whose hours never meet the business's are left to the check to say. */
const startIn = (wanted: Date, places: string[], clock: Clock) => {
	const times = places.map(p => nextOpenIn(wanted, p, clock)).filter(Boolean) as Date[];
	return times.length ? new Date(Math.min(...times.map(t => t.getTime()))) : wanted;
};

/** The time a campaign moved to `at` really starts. */
export const startOf = async (c: any, at: Date) => {
	const s = await settingsOf();
	const cover = await coverage(s);
	const places = [...(await placesOf({ ...c, skipRecent: false }, at.getTime())).keys()];
	return startIn(at, places.length ? places : [cover.home], clockOf(s, cover));
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** Who, how many SMS exactly, about what it costs in each currency, when it ends, and what's in the way. */
export const checkSms = async (c: any, at: Date | null, undo: number) => {
	const s = await settingsOf();
	const cover = await coverage(s);
	const rules = rulesOf(s);
	const clock = clockOf(s, cover);
	const problems: Problem[] = [];
	const notes: string[] = [];
	const body = String(c.text || '').trim();
	const links = linksIn(body);
	const wanted = at ? new Date(at) : new Date(Date.now() + undo);
	const early = [...(await placesOf({ ...c, skipRecent: false }, wanted.getTime())).keys()];
	const sendAt = startIn(wanted, early.length ? early : [cover.home], clock);
	const [who, places] = await Promise.all([whoOf(c, sendAt.getTime()), placesOf(c, sendAt.getTime())]);

	const people = new Map<string, number>();
	for (const [place, n] of places) people.set(countryOfPlace(place), (people.get(countryOfPlace(place)) || 0) + n);
	const countries = [...people.keys()].sort((a, b) => people.get(b)! - people.get(a)!);
	const used = [...new Set((countries.length ? countries : [cover.home]).map(x => cover.of(x)).filter(Boolean) as Account[])];
	const untested = used.find(a => !a.tested);

	if (!channelsOf(s).sms) problems.push({ step: 'setup', text: 'SMS isn’t turned on. Add it in Marketing settings.' });
	else if (!used.length || untested) problems.push({ step: 'setup', text: noSms(cover, untested) });
	if (!c.everyone && !c.groups?.length) problems.push({ step: 'who', text: 'Choose who gets it.' });
	else if (!who.reach) problems.push({ step: 'who', text: who.links ? 'Nobody here can get an SMS with a web link. Take the link out, or choose other people.' : who.total ? 'Nobody here can get an SMS right now.' : 'There’s nobody in these groups yet.' });
	if (!body) problems.push({ step: 'message', text: 'Write the message.' });
	if (links.length > MAX_LINKS) problems.push({ step: 'message', text: `A message can have ${MAX_LINKS} links.` });
	const blank = blankIn(body);
	if (blank) problems.push({ step: 'message', text: `${blank} is still in the message. Write your own words there.` });
	for (const a of used) {
		const brand = body && a.gateway.textProblem?.(a.conn.keys, body);
		if (brand) problems.push({ step: 'message', text: brand });
	}
	const known = new Set(['name', 'firstName', 'phone', 'email', ...(s?.details || []).map((d: any) => d.key)]);
	const unknown = tagsIn(body).filter(t => !known.has(t));
	if (unknown.length) problems.push({ step: 'message', text: `Your contacts have no “${unknown[0]}”. Take it out, or pick a detail from the list.` });
	if (at && new Date(at).getTime() < Date.now() - 60_000) problems.push({ step: 'when', text: 'That time has passed. Pick another.' });
	const never = [...places.keys()].find(p => !nextOpenIn(sendAt, p, clock));
	if (never) problems.push({ step: 'when', text: neverOpen(countryOfPlace(never)) });

	// One message counted for everyone who stops the same way, or each person's own when it has their details in it.
	const stopOf = (country: string): Stop => (cover.of(country) ? stopIn(cover.of(country)!, country) : 'link');
	const size = (person: any, stop: Stop) => measure(compose({ text: body, links, stopWord: rules.stopWord, code: SAMPLE_CODE, person, stop })).parts;
	const partsIn = new Map<string, number>();
	let most = 0;
	let over = 0;
	const add = (country: string, n: number, each: number) => {
		most = Math.max(most, each);
		if (each > MAX_PARTS) over += n;
		else partsIn.set(country, (partsIn.get(country) || 0) + each * n);
	};
	if (body && who.reach && hasTags(body)) for await (const p of await reachCursor(c, sendAt.getTime())) add(p.country, 1, size(personOf(p), stopOf(p.country)));
	else if (body && who.reach) for (const x of countries) add(x, people.get(x)!, size({ name: '' }, stopOf(x)));
	else if (body) most = size({ name: '' }, stopOf(cover.home));
	const parts = [...partsIn.values()].reduce((n, p) => n + p, 0);
	if ((over && over === who.reach) || (!who.reach && most > MAX_PARTS)) problems.push({ step: 'message', text: `This is too long: it would be sent as ${most} SMS each, and the most is ${MAX_PARTS}.` });
	else if (over) notes.push(`${plural(over, 'person', 'people')} won’t get it: with their details in it, the message is over ${MAX_PARTS} SMS.`);

	const rows = countries.map(x => {
		const a = cover.of(x)!;
		const first = [...places.keys()].filter(p => countryOfPlace(p) === x).map(p => nextOpenIn(sendAt, p, clock));
		const opens = first.some(t => !t) ? null : new Date(Math.max(...first.map(t => t!.getTime())));
		const price = priceIn(a, x);
		return { code: x, name: nameOf(x), gateway: a.gateway.id, people: people.get(x)!, parts: partsIn.get(x) || 0, price, currency: currencyOf(a), cost: cents((partsIn.get(x) || 0) * price), stop: stopOf(x), /** It starts later there: it's night. */ opensAt: opens && opens.getTime() > sendAt.getTime() ? opens : null };
	});
	const accounts = await Promise.all(
		used.map(async a => {
			const mine = rows.filter(r => r.gateway === a.gateway.id);
			const cost = cents(mine.reduce((n, r) => n + r.parts * r.price, 0));
			const b = await balanceOf(a);
			return { gateway: a.gateway.id, name: a.gateway.name, parts: mine.reduce((n, r) => n + r.parts, 0), cost, currency: currencyOf(a), balance: { amount: b.amount, error: b.error }, enough: b.amount === null || !cost ? null : b.amount >= cost };
		})
	);
	const free = rows.filter(r => r.parts && !r.price);
	if (free.length && rows.length > free.length) notes.push(`The cost leaves out ${listOf(free.map(r => r.name))}: there’s no price for it in Marketing settings.`);

	// What the countries it goes to ask for.
	const who2 = rows.filter(r => ruleOf(r.code).saysWho && (cover.of(r.code)!.sender?.kind || 'name') !== 'name');
	const business = String(s?.business?.name || '').trim();
	if (who2.length && body && business && !body.toLowerCase().includes(business.toLowerCase())) notes.push(`People in ${listOf(who2.map(r => r.name))} only see a number. Put “${business}” in the message, so they know who it’s from.`);
	const silent = rows.filter(r => r.stop === 'none');
	if (silent.length) notes.push(`There’s no stop line for ${listOf(silent.map(r => r.name))}, because the phone networks there block links. Send only to people who asked for your messages.`);

	const usedParts = rules.monthlyLimit ? await partsThisMonth(clock.timeZone) : 0;
	if (rules.monthlyLimit && parts && usedParts + parts > rules.monthlyLimit)
		problems.push({ step: 'setup', text: `This goes over your limit of ${plural(rules.monthlyLimit, 'SMS', 'SMS')} a month: ${usedParts.toLocaleString('en-US')} are used. Raise it in Marketing settings, or send to fewer people.` });

	// Each gateway works through its own people, whoever's hours are open.
	const ends = [...places.keys()].map(p => {
		const pace = paceOf(cover.of(countryOfPlace(p))!);
		const mine = rows.filter(r => r.gateway === cover.of(countryOfPlace(p))!.gateway.id).reduce((n, r) => n + r.people, 0);
		return finishIn(sendAt, Math.ceil(mine / pace.batch) * pace.seconds, p, clock).getTime();
	});
	const [one] = accounts;
	return {
		who,
		sms: {
			parts,
			most,
			over,
			accounts,
			countries: rows,
			// As the panel from before ES-15 reads it: the first account's.
			price: rows[0]?.price || 0,
			cost: one?.cost || 0,
			currency: one?.currency || '',
			balance: one?.balance || null,
			enough: one ? (accounts.some(a => a.enough === false) ? false : one.enough) : null,
		},
		when: {
			now: !at,
			sendAt,
			/** It was moved into the sending hours. */
			moved: sendAt.getTime() !== wanted.getTime(),
			hours: hoursText(rules),
			endsAt: ends.length ? new Date(Math.max(...ends)) : sendAt,
			timeZone: clock.timeZone,
		},
		problems,
		notes,
	};
};

/** What a campaign keeps when it's sent off: its links, and what an SMS to each country costs now. */
export const readyToGo = (c: any, sms: Awaited<ReturnType<typeof checkSms>>['sms']) => ({
	links: linksIn(c.text).map(url => ({ url })),
	price: sms.price,
	currency: sms.currency,
	routes: Object.fromEntries(sms.countries.map(r => [r.code, { gateway: r.gateway, price: r.price, currency: r.currency }])),
});

/** Whether it can go on: every account its people need has passed its test. */
export const mayResume = async (c: any) => {
	const cover = await coverage();
	const mine = c.routes ? Object.keys(c.routes).map(x => cover.of(x)) : [cover.accounts[0]];
	const bad = mine.find(a => !a?.tested);
	if (!mine.length || bad !== undefined || mine.includes(null)) throw new TenancyError(409, noSms(cover, bad || undefined).replace('before it can send', 'first'), 'sms_not_ready');
};

/** POST /campaigns/:id/test — the message as it's saved, to one number, as the first person there would get it. */
export const testSmsCampaign = async (req: any, c: any, to: any) => {
	const s = await settingsOf();
	const message = String(c.text || '').trim();
	if (!message) throw new TenancyError(400, 'Write the message first.');
	const route = await routeFor(to);
	if (!ruleOf(route.country).links && hasAddress(message)) throw new TenancyError(400, `The phone networks in ${nameOf(route.country)} block messages with a web link. Take it out, or test with a number from another country.`);
	let code = c.testCode;
	if (!code) {
		code = newCode();
		await MarketingCampaign.updateOne({ _id: c._id }, { $set: { testCode: code } }, { timestamps: false });
	}
	const person = await firstPerson(c);
	const sms = compose({ text: message, links: linksIn(message), stopWord: rulesOf(s).stopWord, code, person: person || { name: req.user?.name || '' }, stop: route.stop });
	if (measure(sms).parts > MAX_PARTS) throw new TenancyError(400, `This is too long: the most is ${MAX_PARTS} SMS.`);
	const r = await sendTest(req, route, sms);
	if (!r.ok) throw new TenancyError(502, r.message, 'gateway');
	return { ok: true, message: r.message };
};

/**
 * The blanks of the panel's ready-made messages (marketing/_lib/starters.ts), and any [20]: left in, a customer would
 * read "10% off at [shop name]". Other brackets are the writer's own ("[HINT] Sale today") and go out as they are.
 */
const BLANKS = new Set(['shop name', 'code', 'date', 'link', 'friday', '10 pm', 'what is new', 'দোকানের নাম', 'তারিখ', 'লিংক', 'শুক্রবার'].map(w => w.normalize('NFC')));
const blankIn = (text: string) =>
	(text.match(/\[[^\[\]\n]{1,40}\]/g) || []).find(b => {
		const word = b.slice(1, -1).trim().normalize('NFC');
		return BLANKS.has(word.toLowerCase()) || /^[\d০-৯]+$/.test(word);
	});

