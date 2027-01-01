import { CampaignRecipient, MarketingCampaign, MarketingContact } from '../../models/tenancy/marketing.model.js';
import { count, settingsOf } from './common.js';

/**
 * Someone stopping the messages, or coming back (docs/marketing/EMAIL_SMS.md E15): with the link's page, the inbox's own
 * button, or by answering STOP. In the project's scope. `recipient`: the message it's about, when we know it.
 */
export type Who = { mail: boolean; to: string; recipient?: any };

/** How they stopped themselves: what START may undo. Someone the business switched off stays off. */
const THEIRS = ['link', 'inbox', 'reply'];

/** Whoever has that number or address now, and what they said about its messages. */
export const consentOf = (w: Who): Promise<any> => MarketingContact.findOne(w.mail ? { email: w.to } : { phone: w.to }, { sms: 1, mail: 1 }).lean() as any;

export const comeBack = async (w: Who, how: string) => {
	const key = w.mail ? 'mail' : 'sms';
	const was = await consentOf(w);
	if (was?.[key]?.can === 'off' && (how !== 'reply' || THEIRS.includes(was[key].how))) await MarketingContact.updateOne({ _id: was._id }, { $set: { [key]: { can: 'yes', at: new Date(), how } } });
};

export const stopThem = async (w: Who, how: string) => {
	const now = new Date();
	const key = w.mail ? 'mail' : 'sms';
	const was = await consentOf(w);
	if (was?.[key]?.can === 'off') return;
	const off = { can: 'off', at: now, how };
	// Deleted since: kept as a number or address not to message, out of sight.
	if (was) await MarketingContact.updateOne({ _id: was._id }, { $set: { [key]: off } });
	else await MarketingContact.create({ ...(w.mail ? { email: w.to } : { phone: w.to }), sms: { can: 'none' }, mail: { can: 'none' }, [key]: off, deleted: true, source: { how: 'link' } });
	if (!w.recipient) return;
	// Counted once per message, however often they change their mind.
	const first = await CampaignRecipient.updateOne({ _id: w.recipient._id, stoppedAt: { $exists: false } }, { $set: { stoppedAt: now } });
	if (!first.modifiedCount) return;
	await MarketingCampaign.updateOne({ _id: w.recipient.campaign }, { $inc: { 'counts.stopped': 1 } }, { timestamps: false });
	await count((await settingsOf())?.business?.timeZone || 'UTC', w.mail ? { unsubscribed: 1 } : { stopped: 1 });
};
