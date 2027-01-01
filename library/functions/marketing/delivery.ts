import { CampaignRecipient, MarketingCampaign } from '../../models/tenancy/marketing.model.js';
import { lastTo, spent } from './accounts.js';
import { comeBack, stopThem } from './consent.js';
import { count, settingsOf } from './common.js';
import { countryOfPlace } from './rules.js';
import { pause } from './running.js';
import type { Outcome, Reply } from './gateways/types.js';

/**
 * What a gateway tells us after it took an SMS (docs/marketing/EMAIL_SMS.md E17, §21): that it's on the phone, or why
 * not, and what someone answered. In the project's scope; the route checked that it's really the gateway.
 */

const zone = async () => (await settingsOf())?.business?.timeZone || 'UTC';

/** The gateway has it after all, so a "not sure" becomes sent. Once, whoever finds out. */
export const confirmTaken = async (r: any) => {
	const now = new Date();
	const done = await CampaignRecipient.updateOne({ _id: r._id, state: 'unsure' }, { $set: { state: 'sent', reason: '', sentAt: r.sentAt || now } });
	if (!done.modifiedCount) return;
	const c: any = await MarketingCampaign.findById(r.campaign, { routes: 1 }).lean();
	const route = c?.routes?.[countryOfPlace(r.place || 'BD')];
	const parts = r.parts || 1;
	const money = route ? spent(route.currency, parts * route.price) : {};
	await MarketingCampaign.updateOne({ _id: r.campaign }, { $inc: { 'counts.sent': 1, 'counts.unsure': -1, 'counts.parts': parts, ...money } }, { timestamps: false });
	await count(await zone(), { messages: 1, unsure: -1, parts, ...money });
};

/** A delivery report. They come in any order and more than once: the first that says how it ended counts. */
export const delivered = async (code: string, id: string, outcome: Outcome | null) => {
	if (!id) return;
	// It can come before our own "sent" is written down, or after the gateway's answer was lost.
	await CampaignRecipient.updateOne({ code, gatewayId: '', state: { $in: ['sending', 'unsure'] } }, { $set: { gatewayId: id } });
	const r: any = await CampaignRecipient.findOne({ code, gatewayId: id }).lean();
	if (!r) return;
	if (r.state === 'unsure') await confirmTaken(r);
	if (!outcome) return;
	const now = new Date();
	const ok = outcome.state === 'delivered';
	const first = await CampaignRecipient.updateOne({ _id: r._id, delivery: { $exists: false } }, { $set: ok ? { delivery: 'delivered', deliveredAt: now } : { delivery: 'undelivered', undelivered: outcome.message } });
	if (!first.modifiedCount) return;
	await MarketingCampaign.updateOne({ _id: r.campaign }, { $inc: { [`counts.${outcome.state}`]: 1 } }, { timestamps: false });
	await count(await zone(), { [outcome.state]: 1 });
	if (outcome.state !== 'undelivered') return;
	if (outcome.stopped) await stopThem({ mail: false, to: r.to, recipient: r }, 'reply');
	if (!outcome.fix) return;
	// Everyone else's would fail the same way — unless this one left before the owner fixed it and carried on.
	const c: any = await MarketingCampaign.findById(r.campaign, { design: 0 }).lean();
	if (c && !(c.resumedAt && new Date(r.sentAt || now) < new Date(c.resumedAt))) await pause(c, outcome.message);
};

/** Someone answered: STOP stops them, START brings back who had stopped themselves. Anything else isn't for us. */
export const answered = async ({ from, says }: Reply) => {
	if (!says) return;
	const who = { mail: false, to: from, recipient: await lastTo(from) };
	await (says === 'stop' ? stopThem(who, 'reply') : comeBack(who, 'reply'));
};
