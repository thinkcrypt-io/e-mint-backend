import MailMessage from '../../../models/tenancy/mailMessage.model.js';
import { CampaignRecipient } from '../../../models/tenancy/marketing.model.js';

/**
 * How many emails an account may send now (docs/marketing/EMAIL_SMS.md E12). The last tenth of its hourly and daily limit is
 * kept for order emails and password resets, which count too. An hour's worth is spread over its minutes: some providers
 * have a limit a minute, and all of them trust a steady sender more.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** A minute, shorter in tests. */
export const MINUTE = () => (process.env.NODE_ENV !== 'production' && Number(process.env.MAIL_MINUTE_MS)) || MIN;

type Limits = { perHour: number; perDay: number };
const most = (n: number) => (n ? Math.max(1, Math.floor(n * 0.9)) : Infinity);
/** Where no hourly limit is known. */
const STEADY = 60;
const perMinute = (l: Limits) => (l.perHour ? Math.ceil(most(l.perHour) / 60) : STEADY);

type Box = { account: string; organization: any };

const since = (ms: number) => ({ $gt: new Date(Date.now() - ms) });
const sentIn = async (b: Box, ms: number) => {
	const [a, others] = await Promise.all([CampaignRecipient.countDocuments({ account: b.account, sentAt: since(ms) }), MailMessage.countDocuments({ organization: b.organization, account: b.account, status: 'sent', createdAt: since(ms) })]);
	return a + others;
};
/** When the oldest of them is out of the window, and one more may go. */
const nextAt = async (b: Box, ms: number) => {
	const [a, other]: any[] = await Promise.all([
		CampaignRecipient.findOne({ account: b.account, sentAt: since(ms) }, { sentAt: 1 }).sort({ sentAt: 1 }).lean(),
		MailMessage.findOne({ organization: b.organization, account: b.account, status: 'sent', createdAt: since(ms) }, { createdAt: 1 }).sort({ createdAt: 1 }).lean(),
	]);
	const oldest = Math.min(...[a?.sentAt, other?.createdAt].filter(Boolean).map(d => new Date(d).getTime()), Date.now());
	return new Date(Math.max(oldest + ms, Date.now() + MIN));
};

const n = (x: number) => x.toLocaleString('en-US');

/** `n` may go now; `until` and why when its hour or day is full. */
export const roomOf = async (b: Box, l: Limits): Promise<{ n: number; until?: Date; reason?: string }> => {
	const [day, hour] = [most(l.perDay), most(l.perHour)];
	const kept = 'and the last tenth is kept for your other emails';
	const today = l.perDay ? await sentIn(b, DAY) : 0;
	if (today >= day) return { n: 0, until: await nextAt(b, DAY), reason: `Your email account sends ${n(l.perDay)} a day, ${kept}. It carries on by itself.` };
	const lately = l.perHour ? await sentIn(b, HOUR) : 0;
	if (lately >= hour) return { n: 0, until: await nextAt(b, HOUR), reason: `Your email account sends ${n(l.perHour)} an hour, ${kept}. It carries on by itself.` };
	return { n: Math.max(0, Math.min(day - today, hour - lately, perMinute(l) - (await sentIn(b, MINUTE())))) };
};

/** About when the last of them is out. `ahead`: people other campaigns still have to email through the same account. */
export const mailEndsAt = async (start: Date, people: number, b: Box, l: Limits, ahead: number) => {
	const rate = Math.min(perMinute(l) * 60, most(l.perHour));
	const all = people + ahead;
	const day = most(l.perDay);
	const used = l.perDay && start.getTime() < Date.now() + DAY ? await sentIn(b, DAY) : 0;
	const days = l.perDay ? Math.floor(Math.max(0, all + used - 1) / day) : 0;
	const rest = days ? Math.min(all, all + used - days * day) : all;
	// A day's worth can take most of a day: never sooner than its hours allow.
	return new Date(start.getTime() + Math.max(days * DAY + (rest / rate) * HOUR, (all / rate) * HOUR));
};

/** The same in the owner's words: "up to 450 an hour". */
export const paceOf = (l: Limits) => ({ perHour: l.perHour ? most(l.perHour) : 0, perDay: l.perDay ? most(l.perDay) : 0 });
