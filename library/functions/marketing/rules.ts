import fs from 'fs';
import { countryByCode } from '../countries.function.js';
import { zoneForCountry, zoneOffset } from '../commerce/zones.js';

/**
 * What each country asks of a marketing SMS (docs/marketing/EMAIL_SMS.md §8, §21), in one table that set-up, the
 * composer and the sending all read: when it may arrive, whether a link gets through, how people stop. From Twilio's
 * own page for each country (https://www.twilio.com/en-us/guidelines/<country>/sms) and, for the US, the 8 am to 9 pm
 * rule for telemarketing. Not legal advice: set-up links to the page.
 */

/** reply: "Reply STOP to opt out". link: the person's own stop page. none: neither would get through there. */
export type Stop = 'link' | 'reply' | 'none';

type Rule = {
	/** Never outside these hours, by the clock of every zone it has. Null: the business's own sending hours are enough. */
	hours: [number, number] | null;
	/** Its time zones: the one most people live in first, then the ones furthest from it. */
	zones: string[];
	/** Messages with a web link get through. */
	links: boolean;
	/** Takes a name as the sender. */
	names: boolean;
	/** People there can answer a number of the same country. */
	answers: boolean;
	/** The message has to say who it's from. */
	saysWho?: boolean;
	/** What to do before sending there, and what to expect. */
	before: string[];
};

const DAYTIME: [number, number] = [8, 21];
const NO_LINKS = 'The phone networks there block messages with a web link, so Mint leaves these people out of a message that has one.';
const NO_STOP = 'There’s no way to stop inside the message: links are blocked and nobody can answer. Send only to people who asked for it, and switch someone off on their contact page when they ask.';

const RULES: Record<string, Rule> = {
	BD: { hours: null, zones: ['Asia/Dhaka'], links: true, names: true, answers: false, before: [] },
	US: {
		hours: DAYTIME,
		zones: ['America/New_York', 'America/Los_Angeles'],
		links: true,
		names: false,
		answers: true,
		saysWho: true,
		before: ['Register your business and your number with the phone networks in your Twilio account first (Twilio calls it A2P 10DLC, or Toll-Free Verification for a toll-free number). It takes days to weeks. Until then the networks refuse your messages.'],
	},
	CA: { hours: DAYTIME, zones: ['America/Toronto', 'America/Vancouver', 'America/St_Johns'], links: true, names: false, answers: true, saysWho: true, before: ['Use a phone number as the sender. A toll-free number has to be verified in Twilio first.'] },
	GB: { hours: DAYTIME, zones: ['Europe/London'], links: true, names: true, answers: true, before: [] },
	AU: { hours: DAYTIME, zones: ['Australia/Sydney', 'Australia/Perth'], links: true, names: true, answers: true, before: ['A name as the sender has to be registered in your Twilio account first (about 5 working days). Otherwise phones show it as “Unverified”.'] },
	SG: { hours: DAYTIME, zones: ['Asia/Singapore'], links: true, names: true, answers: false, before: ['A name as the sender has to be registered first. Otherwise phones show “Likely-SCAM”.'] },
	PK: { hours: DAYTIME, zones: ['Asia/Karachi'], links: true, names: true, answers: false, before: ['The phone networks may replace your sender with a number or a name of theirs.'] },
	IN: { hours: DAYTIME, zones: ['Asia/Kolkata'], links: false, names: false, answers: false, before: ['Sent from abroad, people see a number the networks choose, not yours.', NO_LINKS, NO_STOP] },
	MY: { hours: [8, 20], zones: ['Asia/Kuala_Lumpur'], links: false, names: true, answers: false, before: ['People see a number the networks choose, so say who you are in the message.', NO_LINKS, NO_STOP] },
	AE: { hours: [7, 21], zones: ['Asia/Dubai'], links: false, names: true, answers: false, before: ['The sender has to be a name registered in your Twilio account, starting with AD- for offers (about 2 weeks).', NO_LINKS, NO_STOP] },
	SA: { hours: [9, 20], zones: ['Asia/Riyadh'], links: false, names: true, answers: false, before: ['The sender has to be a name registered in your Twilio account, ending with -AD for offers (about 2 weeks).', NO_LINKS, NO_STOP] },
};

export const ruleOf = (country: string): Rule => RULES[country] || { hours: DAYTIME, zones: [zoneForCountry(country)], links: true, names: true, answers: false, before: ['Look at the rules of this country before you send.'] };

/** The gateway's page with a country's rules. */
export const rulesPage = (country: string) => `https://www.twilio.com/en-us/guidelines/${country.toLowerCase()}/sms`;

export type SenderKind = 'number' | 'name' | 'service';
export type Sender = { kind: SenderKind; show: string };

/** How someone in `country` stops messages from this sender. */
export const stopFor = (country: string, sender: Sender | null, takesReplies: boolean): Stop => {
	const r = ruleOf(country);
	if (sender && takesReplies && r.answers && sender.kind !== 'name') {
		// The phone networks there want STOP answered; a Messaging Service picks a number of theirs.
		if (country === 'US' || country === 'CA') return 'reply';
		// Elsewhere only a number of the same country: answering abroad costs them.
		const dial = countryByCode(country)?.dialCode;
		if (sender.kind === 'number' && dial && sender.show.startsWith(dial)) return 'reply';
	}
	return r.links ? 'link' : 'none';
};

/* --------------------------------------------------- where a number is */

/** +1 is shared: Canada's area codes, and those of the islands that are neither. */
const CANADA = '204|226|236|249|250|257|263|289|306|343|354|365|367|368|382|403|416|418|428|431|437|438|450|460|468|474|506|514|519|548|579|581|584|587|604|613|639|647|672|683|705|709|742|753|778|780|782|807|819|825|867|873|879|902|905|942';
const ISLANDS = '242|246|264|268|284|345|441|473|649|658|664|721|758|767|784|809|829|849|868|869|876';
export const PLUS_ONE: Record<string, RegExp> = { CA: new RegExp(`^\\+1(${CANADA})`), US: new RegExp(`^\\+1(?!${CANADA}|${ISLANDS})`) };

/** Hawaii and Alaska are hours behind the rest of the US, so their hours are their own. */
const PLACES: Record<string, { rest: RegExp; zone: string }> = {
	'US-HI': { rest: /^\+1808/, zone: 'Pacific/Honolulu' },
	'US-AK': { rest: /^\+1907/, zone: 'America/Anchorage' },
};

/** Where its hours are read: the country, or a part of it far from the rest. */
export const placeOf = (phone: string, country: string) => Object.keys(PLACES).find(p => p.startsWith(`${country}-`) && PLACES[p].rest.test(phone)) || country;
/** Every place a country has. */
export const placesIn = (country: string) => [country, ...Object.keys(PLACES).filter(p => p.startsWith(`${country}-`))];
export const countryOfPlace = (place: string) => place.slice(0, 2);

/* ------------------------------------------------------------- hours */

const MIN = 60_000;
const HOUR = 60 * MIN;
const STEP = 15 * MIN;

/** A zone's offset, looked up once an hour: clocks only change on the hour. */
const offsets = new Map<string, number>();
const hourIn = (at: number, tz: string) => {
	const key = `${tz}|${Math.floor(at / HOUR)}`;
	let off = offsets.get(key);
	if (off === undefined) {
		if (offsets.size > 20_000) offsets.clear();
		off = zoneOffset(tz, at);
		offsets.set(key, off);
	}
	return new Date(at + off * MIN).getUTCHours();
};

/** Smoke tests run at any hour: SMS_HOURS_STUB is a file with hours of their own ({ "US": [8, 21], "GB": null }) — ignored in production. */
const STUB = process.env.NODE_ENV !== 'production' ? process.env.SMS_HOURS_STUB : undefined;
let stub: { at: number; hours: Record<string, [number, number] | null> } = { at: 0, hours: {} };
const hoursOf = (country: string) => {
	if (STUB && Date.now() - stub.at > 200) {
		try {
			stub = { at: Date.now(), hours: JSON.parse(fs.readFileSync(STUB, 'utf8')) };
		} catch {
			stub.at = Date.now();
		}
	}
	return STUB && country in stub.hours ? stub.hours[country] : ruleOf(country).hours;
};

export type Clock = {
	/** The business's sending hours, and its own zone and country. */
	rules: { from: number; to: number };
	timeZone: string;
	home: string;
};

/** Whether an SMS may arrive there then: the business's hours by that place's clock (its own in its own country), and the country's. */
export const isOpen = (at: Date | number, place: string, c: Clock) => {
	const t = new Date(at).getTime();
	const country = countryOfPlace(place);
	const r = ruleOf(country);
	const zones = PLACES[place] ? [PLACES[place].zone] : r.zones;
	const hours = hoursOf(country);
	const h = hourIn(t, country === c.home && !PLACES[place] ? c.timeZone : zones[0]);
	return h >= c.rules.from && h < c.rules.to && (!hours || zones.every(z => hourIn(t, z) >= hours[0] && hourIn(t, z) < hours[1]));
};

const flip = (at: number, place: string, c: Clock, to: boolean) => {
	for (let t = Math.floor(at / STEP) * STEP + STEP; t <= at + 50 * HOUR; t += STEP) if (isOpen(t, place, c) === to) return new Date(t);
	return null;
};
/** That time if it may arrive then, else the next time it may; null when the hours never meet. */
export const nextOpenIn = (at: Date | number, place: string, c: Clock) => (isOpen(at, place, c) ? new Date(at) : flip(new Date(at).getTime(), place, c, true));
/** When it closes there; null when it never does. */
export const nextCloseIn = (at: Date | number, place: string, c: Clock) => flip(new Date(at).getTime(), place, c, false);

/** When `seconds` of sending are done, going on only while it's open there. */
export const finishIn = (start: Date, seconds: number, place: string, c: Clock) => {
	let left = seconds * 1000;
	let at = nextOpenIn(start, place, c);
	for (let i = 0; i < 30 && at; i++) {
		const close = nextCloseIn(at, place, c);
		if (!close || at.getTime() + left <= close.getTime()) return new Date(at.getTime() + left);
		left -= close.getTime() - at.getTime();
		at = nextOpenIn(close, place, c);
	}
	return at || start;
};
