import crypto from 'crypto';
import { CampaignRecipient, MarketingCampaign, MarketingContact } from '../../models/tenancy/marketing.model.js';
import { notifyTenant, projectHrefFor } from '../tenantNotify.function.js';
import { newCode } from './codes.js';
import { plural } from './common.js';
import { placeOf } from './rules.js';
import { isMail, reachCursor, whyNot } from './who.js';

/**
 * What sending SMS (engine.ts) and sending emails (email/batch.ts) share: the campaign's own state while it runs, its list
 * of people, and taking the next few of them so that nobody gets one twice (docs/marketing/EMAIL_SMS.md E14, E18).
 */

export const scopeOf = (c: any) => ({ organization: c.organization, project: c.project });

const tell = async (c: any, title: string, message = '') => {
	const people = [...new Map([c.sender, c.createdBy].filter(Boolean).map((u: any) => [String(u), u])).values()];
	const href = await projectHrefFor(c.project, `/marketing/campaigns/${c._id}`);
	await notifyTenant(people.map(recipient => ({ recipient, ...scopeOf(c), type: 'marketing', title, message, href })));
};

/** Stops taking batches until someone carries it on; says why, and tells who sent it. */
export const pause = async (c: any, reason: string) => {
	const p = await MarketingCampaign.updateOne({ _id: c._id, status: { $in: ['scheduled', 'sending'] } }, { $set: { status: 'paused', reason, retryAt: null } });
	if (p.modifiedCount) await tell(c, `“${c.name}” is paused`, reason);
};

export const wait = (c: any, until: Date, reason: string, tries = c.tries || 0) => MarketingCampaign.updateOne({ _id: c._id, status: 'sending' }, { $set: { retryAt: until, reason, tries } });

/** It goes on: what it waited for is over. */
export const carriesOn = async (c: any) => {
	if (c.tries || c.reason) await MarketingCampaign.updateOne({ _id: c._id, status: 'sending' }, { $set: { tries: 0, reason: '' } });
};

export const isSending = (c: any) => MarketingCampaign.exists({ _id: c._id, status: 'sending' });

export const listPeople = async (c: any) => {
	const mail = isMail(c);
	let rows: any[] = [];
	const put = async () => {
		if (!rows.length) return;
		const failed = await CampaignRecipient.insertMany(rows, { ordered: false }).then(
			() => [],
			(e: any) => {
				const errors: any[] = [].concat(e?.writeErrors || []);
				if (!errors.length || errors.some(x => (x.code ?? x.err?.code) !== 11000)) throw e;
				return errors;
			}
		);
		// Already listed before a crash: fine. A code someone else has: another one.
		const again = failed.filter(x => /code_1/.test(x.errmsg || x.err?.errmsg || '')).map(x => ({ ...rows[x.index ?? x.err?.index], code: newCode() }));
		if (again.length) await CampaignRecipient.insertMany(again, { ordered: false });
		rows = [];
	};
	for await (const p of await reachCursor(c)) {
		rows.push({ campaign: c._id, contact: p._id, name: p.name || '', to: mail ? p.email : p.phone, code: newCode(), ...(mail ? { channel: 'email' } : { place: placeOf(p.phone, p.country) }) });
		if (rows.length >= 500) await put();
	}
	await put();
	const people = await CampaignRecipient.countDocuments({ campaign: c._id });
	await MarketingCampaign.updateOne({ _id: c._id }, { $set: { listed: true, 'counts.people': people } });
};

/** Everyone still waiting is left out. */
export const skipRest = async (campaign: any, reason: string) => {
	const r = await CampaignRecipient.updateMany({ campaign, state: 'pending' }, { $set: { state: 'skipped', reason } });
	if (r.modifiedCount) await MarketingCampaign.updateOne({ _id: campaign }, { $inc: { 'counts.skipped': r.modifiedCount } });
};

/** A campaign stopped while a batch was out: those that came back waiting are left out too. */
export const settleStopped = async (id: any) => {
	if (await MarketingCampaign.exists({ _id: id, status: 'stopped' })) await skipRest(id, 'The campaign was stopped');
};

export type Next = { r: any; p: any };
export type Claimed = { claim: string; list: Next[]; unclaim: (ids: any[]) => Promise<any> };

/** Takes the next `n` (of those in `where`), and leaves out those who may no longer get it: that's asked now, not when it was scheduled. Null: nobody's waiting. */
export const claimNext = async (c: any, n: number, where: any = {}): Promise<Claimed | null> => {
	const claim = crypto.randomBytes(8).toString('hex');
	const next = await CampaignRecipient.find({ campaign: c._id, state: 'pending', ...where, ...(isMail(c) && { $or: [{ notBefore: null }, { notBefore: { $lte: new Date() } }] }) }, { _id: 1 })
		.sort({ _id: 1 })
		.limit(n)
		.lean();
	if (!next.length) return null;
	await CampaignRecipient.updateMany({ _id: { $in: next.map((r: any) => r._id) }, state: 'pending' }, { $set: { state: 'sending', claim, claimedAt: new Date() }, $unset: { leftAt: 1 } });
	const mine: any[] = await CampaignRecipient.find({ claim }).sort({ _id: 1 }).lean();
	const contacts = new Map((await MarketingContact.find({ _id: { $in: mine.map(r => r.contact) } }).lean()).map((p: any) => [String(p._id), p]));
	const list: Next[] = [];
	const out: Leave[] = [];
	for (const r of mine) {
		const p = contacts.get(String(r.contact));
		const reason = whyNot(c, p, r.to);
		if (reason) out.push({ id: r._id, reason });
		else list.push({ r, p });
	}
	await leaveOut(c, out);
	return { claim, list, unclaim: ids => CampaignRecipient.updateMany({ _id: { $in: ids }, claim }, { $set: { state: 'pending' }, $unset: { claim: 1, claimedAt: 1, leftAt: 1 } }) };
};

type Leave = { id: any; reason: string };
export const leaveOut = async (c: any, list: Leave[]) => {
	if (!list.length) return;
	for (const reason of new Set(list.map(x => x.reason))) await CampaignRecipient.updateMany({ _id: { $in: list.filter(x => x.reason === reason).map(x => x.id) } }, { $set: { state: 'skipped', reason }, $unset: { claim: 1 } });
	await MarketingCampaign.updateOne({ _id: c._id }, { $inc: { 'counts.skipped': list.length } });
};

/** Nobody is waiting any more: it's done, unless some are still out with a server that stopped (the sweep settles them first). */
export const finish = async (c: any) => {
	if (await CampaignRecipient.exists({ campaign: c._id, state: { $in: ['sending', 'pending'] } })) return;
	const done: any = await MarketingCampaign.findOneAndUpdate({ _id: c._id, status: 'sending' }, { $set: { status: 'sent', finishedAt: new Date(), reason: '', retryAt: null } }, { new: true, projection: { design: 0 } }).lean();
	const n = done?.counts;
	if (done) await tell(done, `“${done.name}” is sent`, [plural(n?.sent || 0, 'person', 'people'), n?.failed ? `${plural(n.failed, 'person', 'people')} couldn’t get it` : ''].filter(Boolean).join(', '));
};

/** A tenth failing, from the 200th on, means something's wrong with the list or the account (E18). True: it was paused. */
export const tooManyFailed = async (c: any, n: any, why: string) => {
	const first = n.sent + n.failed + n.unsure;
	const bad = n.failed + n.unsure + (n.undelivered || 0);
	if (c.checked || first < 200 || bad / first < 0.1 || !(await CampaignRecipient.exists({ campaign: c._id, state: 'pending' }))) return false;
	// Once: carried on after looking, it doesn't stop for this again.
	await MarketingCampaign.updateOne({ _id: c._id }, { $set: { checked: true } });
	await pause(c, `${plural(bad, isMail(c) ? 'email' : 'message')} of the first ${first} failed, so it stopped to ${why}. Look at why, then carry on or stop it.`);
	return true;
};
