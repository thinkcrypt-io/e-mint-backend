import { CampaignRecipient, DAY_KEYS, MarketingCampaign, MarketingContact, MarketingDay } from '../../models/tenancy/marketing.model.js';
import { addDays, dayKey, settingsOn } from './common.js';
import { LIGHT, campaignView } from './campaigns.js';
import { listGroups } from './contacts.js';
import { usableMail } from './mail.js';
import { balanceNow, channelsOf, connectionDoc, usableSms } from './setup.js';

/** The Marketing dashboard (docs/marketing/EMAIL_SMS.md §6, ES-08), from the daily totals, never by counting messages. */

const sum = (rows: any[]) => Object.fromEntries(DAY_KEYS.map(k => [k, Math.round(rows.reduce((n, r) => n + (r[k] || 0), 0) * 100) / 100]));

/** GET /dashboard?days=7|30|90 */
export const dashboard = async (project: any, q: any) => {
	const s = await settingsOn();
	const tz = s.business?.timeZone || 'UTC';
	const days = [7, 30, 90].includes(Number(q?.days)) ? Number(q.days) : 30;
	const channels = channelsOf(s);
	const today = dayKey(Date.now(), tz);
	const from = addDays(today, 1 - days);
	const before = addDays(from, -days);
	const recent = { status: { $in: ['sent', 'sending', 'paused', 'stopped'] }, startedAt: { $exists: true, $ne: null } };
	const [rows, reach, mailReach, contacts, open, last, drafts, conn, balance, usable, mailbox, ever, groups] = await Promise.all([
		MarketingDay.find({ day: { $gte: before, $lte: today } }).sort({ day: 1 }).lean(),
		MarketingContact.countDocuments({ deleted: { $ne: true }, 'sms.can': 'yes', phone: { $exists: true } }),
		MarketingContact.countDocuments({ deleted: { $ne: true }, 'mail.can': 'yes', email: { $exists: true } }),
		MarketingContact.countDocuments({ deleted: { $ne: true } }),
		MarketingCampaign.find({ status: { $in: ['sending', 'scheduled', 'paused'] } }, LIGHT).sort({ sendAt: 1 }).limit(6).lean(),
		MarketingCampaign.find(recent, LIGHT).sort({ startedAt: -1 }).limit(5).lean(),
		MarketingCampaign.find({ status: 'draft', askedBy: { $nin: ['', null] } }, LIGHT).sort({ askedAt: -1 }).limit(5).lean(),
		connectionDoc(),
		balanceNow(),
		usableSms(),
		channels.email ? usableMail(project._id) : null,
		MarketingCampaign.exists({ status: { $ne: 'draft' } }),
		listGroups(),
	]);
	const by = new Map(rows.map((r: any) => [r.day, r]));
	const series = Array.from({ length: days }, (_, i) => {
		const day = addDays(from, i);
		const r: any = by.get(day);
		return { day, messages: r?.messages || 0, clicked: r?.clicked || 0, emails: r?.emails || 0, opened: r?.opened || 0, mailClicked: r?.mailClicked || 0 };
	});

	const attention: { kind: string; text: string; href: string; action: string }[] = [];
	const { sms } = channels;
	if (sms && !usable) attention.push({ kind: 'sms', text: 'Your SMS account needs a test SMS before it can send.', href: '/marketing/settings', action: 'Open settings' });
	if (channels.email && !mailbox) attention.push({ kind: 'email', text: 'Your email account needs a test email before it can send.', href: '/marketing/settings', action: 'Open settings' });
	const waiting = open.reduce((n: number, c: any) => n + (c.status === 'scheduled' ? c.estimate?.cost || 0 : 0), 0);
	if (sms && balance && typeof balance.amount === 'number' && (balance.amount < waiting || balance.amount < 50 * (conn?.price || 0)))
		attention.push({ kind: 'balance', text: waiting > balance.amount ? 'Your SMS balance is lower than what’s scheduled needs.' : 'Your SMS balance is almost empty.', href: '/marketing/settings', action: 'See balance' });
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
	const named = new Map(groups.doc.map((g: any) => [g._id, g.name]));
	return {
		days,
		timeZone: tz,
		currency: conn?.currency || '',
		channels,
		/** People who can get an SMS, and an email. */
		reach,
		mailReach,
		contacts,
		now: sum(rows.filter((r: any) => r.day >= from)),
		before: sum(rows.filter((r: any) => r.day < from)),
		series,
		balance: balance ? { amount: balance.amount, error: balance.error, currency: balance.currency } : null,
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
