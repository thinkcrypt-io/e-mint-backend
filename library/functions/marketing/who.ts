import { MarketingContact } from '../../models/tenancy/marketing.model.js';
import { audienceFilter } from './contacts.js';
import { showPhone } from './phone.js';
import { coverage } from './accounts.js';
import { placeOf, ruleOf } from './rules.js';
import { hasAddress } from './sms.js';

/** Who a campaign goes to, and why the others don't get it (docs/marketing/EMAIL_SMS.md E4, E15, E16), for SMS and email. */

const HOUR = 60 * 60 * 1000;
export const isMail = (c: any) => c?.channel === 'email';

export type Who = { total: number; reach: number; nophone: number; noemail: number; off: number; none: number; abroad: number; links: number; bounced: number; recent: number };
type Why = Exclude<keyof Who, 'total'>;

/** The first reason that fits each person; `at`: when it would go. */
const reasonExpr = async (c: any, at: number) => {
	const mail = isMail(c);
	const can = mail ? '$mail.can' : '$sms.can';
	const countries = mail ? [] : (await coverage()).countries;
	// Where a message with a web link is blocked by the phone networks.
	const blocked = !mail && hasAddress(c.text || '') ? countries.filter(x => !ruleOf(x).links) : [];
	const branches: { case: any; then: Why }[] = [
		{ case: { $not: [{ $gt: [mail ? '$email' : '$phone', null] }] }, then: mail ? 'noemail' : 'nophone' },
		{ case: { $eq: [can, 'off'] }, then: 'off' },
		...(mail ? [{ case: { $eq: [can, 'bounced'] }, then: 'bounced' as const }] : []),
		{ case: { $ne: [can, 'yes'] }, then: 'none' },
		...(mail ? [] : [{ case: { $not: [{ $in: ['$country', countries] }] }, then: 'abroad' as const }]),
		...(blocked.length ? [{ case: { $in: ['$country', blocked] }, then: 'links' as const }] : []),
		...(c.skipRecent !== false ? [{ case: { $gt: [mail ? '$lastMailAt' : '$lastSmsAt', new Date(at - 24 * HOUR)] }, then: 'recent' as const }] : []),
	];
	return { $switch: { branches, default: 'reach' } };
};

export const whoOf = async (c: any, at = Date.now()): Promise<Who> => {
	const rows = await MarketingContact.aggregate([{ $match: await audienceFilter(c) }, { $group: { _id: await reasonExpr(c, at), n: { $sum: 1 } } }]);
	const out: Who = { total: 0, reach: 0, nophone: 0, noemail: 0, off: 0, none: 0, abroad: 0, links: 0, bounced: 0, recent: 0 };
	for (const r of rows) {
		out[r._id as Why] = r.n;
		out.total += r.n;
	}
	return out;
};

/** How many it reaches in each place with sending hours of its own (rules.ts). */
export const placesOf = async (c: any, at = Date.now()): Promise<Map<string, number>> => {
	const rows = await MarketingContact.aggregate([
		{ $match: await audienceFilter(c) },
		{ $match: { $expr: { $eq: [await reasonExpr(c, at), 'reach'] } } },
		{ $group: { _id: { country: '$country', area: { $cond: [{ $eq: ['$country', 'US'] }, { $substrCP: ['$phone', 0, 5] }, ''] } }, n: { $sum: 1 } } },
	]);
	const out = new Map<string, number>();
	for (const { _id, n } of rows) {
		const place = placeOf(_id.area, _id.country);
		out.set(place, (out.get(place) || 0) + n);
	}
	return out;
};

/** The people it goes to, as a cursor. */
export const reachCursor = async (c: any, at = Date.now()) =>
	MarketingContact.aggregate([{ $match: await audienceFilter(c) }, { $match: { $expr: { $eq: [await reasonExpr(c, at), 'reach'] } } }, { $project: { name: 1, phone: 1, country: 1, email: 1, details: 1 } }]).cursor({ batchSize: 500 });

export const personOf = (c: any) => ({ name: c.name, phone: showPhone(c.phone), email: c.email, details: c.details });

/** The first person it goes to: whose details a test shows. */
export const firstPerson = async (c: any) => {
	const cursor = await reachCursor(c);
	try {
		for await (const p of cursor) return personOf(p);
		return null;
	} finally {
		await cursor.close?.();
	}
};

const DAY = 24 * HOUR;

/** Asked again as each one leaves: why this person doesn't get it after all, or ''. */
export const whyNot = (c: any, p: any, to: string) => {
	const mail = isMail(c);
	const can = (mail ? p?.mail : p?.sms)?.can;
	const last = mail ? p?.lastMailAt : p?.lastSmsAt;
	if (!p || p.deleted) return 'They were deleted';
	if (can === 'off') return mail ? 'They unsubscribed' : 'They stopped your messages';
	if (can === 'bounced') return 'Their address doesn’t exist';
	if (can !== 'yes') return `They haven’t agreed to get ${mail ? 'emails' : 'messages'}`;
	if ((mail ? p.email : p.phone) !== to) return mail ? 'Their email address changed' : 'Their number changed';
	if (c.skipRecent && last && Date.now() - new Date(last).getTime() < DAY) return `They got an ${mail ? 'email' : 'SMS'} in the last 24 hours`;
	return '';
};
