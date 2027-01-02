import { CampaignRecipient, DAY_KEYS, MarketingCampaign, MarketingContact, MarketingDay } from '../../models/tenancy/marketing.model.js';
import { addDays, dayKey, settingsOn } from './common.js';
import { balanceOf, coverage, currencyOf, priceIn } from './accounts.js';
import { LIGHT, campaignView, moneyOf } from './campaigns.js';
import { listGroups } from './contacts.js';
import { usableMail } from './mail.js';
import { channelsOf } from './setup.js';

/** The Marketing dashboard (docs/marketing/EMAIL_SMS.md §6, ES-08), from the daily totals, never by counting messages. */

const sum = (rows: any[]) => Object.fromEntries(DAY_KEYS.map(k => [k, Math.round(rows.reduce((n, r) => n + (r[k] || 0), 0) * 100) / 100]));

/** What was spent, by currency. Before ES-15 it was all taka. */
const spentIn = (rows: any[]) => {
	const by: Record<string, number> = {};
	for (const r of rows) for (const [k, n] of [['BDT', r.cost || 0], ...Object.entries(r.spent || {})] as [string, number][]) if (n) by[k] = (by[k] || 0) + n;
	return moneyOf(by);
};

/** GET /dashboard?days=7|30|90 */
export const dashboard = async (project: any, q: any) => {
	const s = await settingsOn();
	const tz = s.business?.timeZone || 'UTC';
	const days = [7, 30, 90].includes(Number(q?.days)) ? Number(q.days) : 30;
	const channels = channelsOf(s);
	const today = dayKey(Date.now(), tz);
	const from = addDays(today, 1 - days);
	const earlier = addDays(from, -days);
	const recent = { status: { $in: ['sent', 'sending', 'paused', 'stopped'] }, startedAt: { $exists: true, $ne: null } };
	const [rows, reach, mailReach, contacts, open, last, drafts, cover, mailbox, ever, groups] = await Promise.all([
		MarketingDay.find({ day: { $gte: earlier, $lte: today } }).sort({ day: 1 }).lean(),
		MarketingContact.countDocuments({ deleted: { $ne: true }, 'sms.can': 'yes', phone: { $exists: true } }),
		MarketingContact.countDocuments({ deleted: { $ne: true }, 'mail.can': 'yes', email: { $exists: true } }),
		MarketingContact.countDocuments({ deleted: { $ne: true } }),
		MarketingCampaign.find({ status: { $in: ['sending', 'scheduled', 'paused'] } }, LIGHT).sort({ sendAt: 1 }).limit(6).lean(),
		MarketingCampaign.find(recent, LIGHT).sort({ startedAt: -1 }).limit(5).lean(),
		MarketingCampaign.find({ status: 'draft', askedBy: { $nin: ['', null] } }, LIGHT).sort({ askedAt: -1 }).limit(5).lean(),
		coverage(s),
		channels.email ? usableMail(project._id) : null,
		MarketingCampaign.exists({ status: { $ne: 'draft' } }),
		listGroups(),
	]);
	const accounts = cover.accounts.filter(a => a.doc.countries.length);
	const balances = channels.sms ? await Promise.all(accounts.map(a => balanceOf(a))) : [];
	const by = new Map(rows.map((r: any) => [r.day, r]));
	const series = Array.from({ length: days }, (_, i) => {
		const day = addDays(from, i);
		const r: any = by.get(day);
		return { day, messages: r?.messages || 0, clicked: r?.clicked || 0, emails: r?.emails || 0, opened: r?.opened || 0, mailClicked: r?.mailClicked || 0 };
	});

	const attention: { kind: string; text: string; href: string; action: string }[] = [];
	const { sms } = channels;
	const untested = accounts.find(a => !a.tested);
	if (sms && (untested || !accounts.length)) attention.push({ kind: 'sms', text: `${untested && accounts.length > 1 ? untested.gateway.name : 'Your SMS account'} needs a test SMS before it can send.`, href: '/marketing/settings', action: 'Open settings' });
	if (channels.email && !mailbox) attention.push({ kind: 'email', text: 'Your email account needs a test email before it can send.', href: '/marketing/settings', action: 'Open settings' });
	for (const [i, a] of accounts.entries()) {
		const amount = balances[i]?.amount;
		if (typeof amount !== 'number') continue;
		// What's scheduled costs through this account; campaigns from before ES-16 only know it by currency.
		const waiting = open.reduce((n: number, c: any) => n + (c.status === 'scheduled' ? (c.estimate?.through?.map((x: any) => ({ amount: x.cost, currency: x.gateway === a.gateway.id ? currencyOf(a) : '' })) || c.estimate?.costs || [{ currency: c.currency, amount: c.estimate?.cost || 0 }]).filter((x: any) => x.currency === currencyOf(a)).reduce((m: number, x: any) => m + x.amount, 0) : 0), 0);
		if (amount >= waiting && amount >= 50 * Math.max(0, ...a.doc.countries.map((x: string) => priceIn(a, x)))) continue;
		const which = accounts.length > 1 ? `${a.gateway.name} balance` : 'SMS balance';
		attention.push({ kind: 'balance', text: waiting > amount ? `Your ${which} is lower than what’s scheduled needs.` : `Your ${which} is almost empty.`, href: '/marketing/settings', action: 'See balance' });
	}
	for (const c of open as any[]) if (c.status === 'paused') attention.push({ kind: 'paused', text: `“${c.name}” is paused. ${c.reason}`, href: `/marketing/campaigns/${c._id}`, action: 'Open' });
	for (const c of drafts as any[]) attention.push({ kind: 'asked', text: `${c.askedBy} asks you to send “${c.name}”.`, href: `/marketing/campaigns/${c._id}`, action: 'Open' });

	// The links people opened most, over the last campaigns.
	const links = (last as any[]).flatMap(c => (c.links || []).filter((l: any) => l.people).map((l: any) => ({ url: l.url, people: l.people, campaign: c.name, id: String(c._id) })));
	const ids = (last as any[]).map(c => c._id);
	// Which groups react: of the people the last campaigns reached, how many in each group opened a link.
	const reacted = ids.length
		? await CampaignRecipient.aggregate([
				{ $match: { campaign: { $in: ids }, state: 'sent' } },
				{ $sort: { _id: -1 } },
				{ $limit: 5000 },
				{ $lookup: { from: 'marketingcontacts', localField: 'contact', foreignField: '_id', as: 'c', pipeline: [{ $project: { groups: 1 } }] } },
				{ $unwind: '$c' },
				{ $unwind: '$c.groups' },
				{ $group: { _id: '$c.groups', sent: { $sum: 1 }, clicked: { $sum: { $cond: [{ $gt: ['$clickedAt', null] }, 1, 0] } } } },
		  ])
		: [];
	const totals = (list: any[]) => {
		const costs = spentIn(list);
		return { ...sum(list), cost: costs[0]?.amount || 0, costs };
	};
	const now = totals(rows.filter((r: any) => r.day >= from));
	const before = totals(rows.filter((r: any) => r.day < from));
	const named = new Map(groups.doc.map((g: any) => [g._id, g.name]));
	return {
		days,
		timeZone: tz,
		// The first of `costs`, for the panel from before ES-15.
		currency: now.costs[0]?.currency || (accounts[0] ? currencyOf(accounts[0]) : ''),
		channels,
		/** People who can get an SMS, and an email. */
		reach,
		mailReach,
		contacts,
		now,
		before,
		series,
		balance: balances[0] || null,
		balances,
		attention: attention.slice(0, 6),
		open: open.map(campaignView),
		last: last.map(campaignView),
		links: links.sort((a, b) => b.people - a.people).slice(0, 5),
		groups: reacted
			.filter((r: any) => named.has(String(r._id)) && r.sent >= 10)
			.map((r: any) => ({ _id: String(r._id), name: named.get(String(r._id)), sent: r.sent, clicked: r.clicked }))
			.sort((a: any, b: any) => b.clicked / b.sent - a.clicked / a.sent)
			.slice(0, 5),
		/** Nothing sent yet: the page shows the two things to do instead of zeros. */
		fresh: !ever,
	};
};
