import { CampaignRecipient, MarketingCampaign } from '../../../models/tenancy/marketing.model.js';
import { sendOrgMail } from '../../mail.function.js';
import { checkDomain } from '../../mailDomain.function.js';
import { isPersonal } from '../../mailProviders.function.js';
import { TenancyError } from '../../tenancy.function.js';
import { newCode } from '../codes.js';
import { allowTest, settingsOf } from '../common.js';
import { addressOf, usableMail } from '../mail.js';
import { channelsOf } from '../setup.js';
import type { Problem } from '../campaigns.js';
import { firstPerson, whoOf } from '../who.js';
import { drawCampaign, linkFor, unsubscribeHeaders } from './batch.js';
import { brandOf } from './brand.js';
import { checkEmail } from './checks.js';
import { mailEndsAt, paceOf } from './limits.js';
import { personalize, renderEmail } from './render.js';
import { SAMPLE_CODE } from '../sms.js';
import { fill } from './tags.js';
import type { EmailDoc } from './types.js';

/** What an email campaign has of its own up to the moment it starts (docs/marketing/EMAIL_SMS.md ES-13): its check, its test, what it looks like. */

export const NO_MAIL = 'Your email account needs a test email before it can send. Open Marketing settings.';

/** The domain's records don't change by the minute, and this is asked each time the last step opens. */
const domains = new Map<string, { at: number; seen: { ready: boolean; summary: string } | null }>();
const KEEP = 10 * 60_000;
const domainOf = async (address: string, host: string) => {
	const key = `${address.split('@')[1]}|${host}`;
	const was = domains.get(key);
	if (was && Date.now() - was.at < KEEP) return was.seen;
	const d = await Promise.race([checkDomain(address, host), new Promise<null>(r => setTimeout(() => r(null), 4000))]).catch(() => null);
	const seen = d && { ready: d.ready, summary: d.summary };
	if (domains.size > 1000) domains.clear();
	if (seen) domains.set(key, { at: Date.now(), seen });
	return seen;
};

/** People other campaigns still have to email before this one ends. */
const aheadOf = async (c: any, start: Date) => {
	const rows: any[] = await MarketingCampaign.find({ _id: { $ne: c._id }, channel: 'email', $or: [{ status: 'sending' }, { status: 'scheduled', sendAt: { $lte: start } }] }, { counts: 1, estimate: 1, listed: 1 }).lean();
	return rows.reduce((n, r) => n + Math.max(0, r.listed ? r.counts.people - r.counts.sent - r.counts.failed - r.counts.unsure - r.counts.skipped : r.estimate?.people || 0), 0);
};

const MANY = 500;
const KNOWN = 200;

/** GET /campaigns/:id/check for an email: who, how it reads, when the last one is out, and what's in the way. */
export const checkMailCampaign = async (c: any, project: any, at: Date | null, undo: number) => {
	const s = await settingsOf();
	const timeZone = s?.business?.timeZone || 'UTC';
	const sendAt = at ? new Date(at) : new Date(Date.now() + undo);
	const [who, box, brand] = await Promise.all([whoOf(c, sendAt.getTime()), usableMail(project._id), brandOf(project)]);
	const problems: Problem[] = [];
	const notes: string[] = [];

	if (!channelsOf(s).email) problems.push({ step: 'setup', text: 'Email isn’t turned on. Add it in Marketing settings.' });
	else if (!box) problems.push({ step: 'setup', text: NO_MAIL });
	if (!c.everyone && !c.groups?.length) problems.push({ step: 'who', text: 'Choose who gets it.' });
	else if (!who.reach) problems.push({ step: 'who', text: who.total ? 'Nobody here can get an email right now.' : 'There’s nobody in these groups yet.' });
	if (at && sendAt.getTime() < Date.now() - 60_000) problems.push({ step: 'when', text: 'That time has passed. Pick another.' });

	const drawn = c.design && drawCampaign(c, brand);
	const html = drawn && personalize(drawn, { unsubscribe: linkFor(SAMPLE_CODE), link: () => linkFor(SAMPLE_CODE, 10), open: linkFor(SAMPLE_CODE, 'o') }).html;
	const checks = drawn ? checkEmail(c.design as EmailDoc, { brand, subject: c.subject || '', preview: c.preview, details: s?.details, html }) : [];
	if (!drawn) problems.push({ step: 'message', text: 'Design the email.' });
	for (const x of checks) if (x.stop) problems.push({ step: 'message', text: x.text, ...(x.block && { block: x.block }) });

	let endsAt = sendAt;
	if (box) {
		const account = { account: box.cfg.accountId!, organization: project.organization };
		const [ahead, sent, domain] = await Promise.all([
			aheadOf(c, sendAt),
			CampaignRecipient.countDocuments({ account: account.account, sentAt: { $type: 'date' } }).limit(KNOWN),
			isPersonal(box.cfg.fromAddress.split('@')[1]) ? null : domainOf(box.cfg.fromAddress, box.cfg.host),
		]);
		endsAt = await mailEndsAt(sendAt, who.reach, account, box.limits, ahead);
		if (isPersonal(box.cfg.fromAddress.split('@')[1])) notes.push(`${box.cfg.fromAddress} is a personal address. Offers from one often land in spam. Use an address on your own domain, like hello@yourshop.com.`);
		else if (domain && !domain.ready) notes.push(`${domain.summary}, so emails may land in spam. Marketing settings shows what to add.`);
		if (who.reach > MANY && sent < KNOWN) notes.push(`This address hasn’t sent to many people yet. Start with a group of about ${KNOWN}, then more each day: inboxes trust an address that grows slowly.`);
	}
	return {
		who,
		mail: {
			from: box ? { name: box.cfg.fromName || '', address: box.cfg.fromAddress } : null,
			pace: box ? paceOf(box.limits) : null,
			/** Advice about the email: it can go out as it is. */
			advice: checks.filter(x => !x.stop),
			links: drawn ? drawn.links.length : 0,
		},
		when: { now: !at, sendAt, moved: false, hours: '', endsAt, timeZone },
		problems,
		notes,
	};
};

/** What the campaign keeps as it's sent off: its links in order, and the look and the sender it was checked with. */
export const readyToSend = async (c: any, project: any) => {
	const [brand, box] = await Promise.all([brandOf(project), usableMail(project._id)]);
	return { brand, from: { name: box!.cfg.fromName || '', address: box!.cfg.fromAddress }, links: drawCampaign(c, brand).links.map(url => ({ url })) };
};

/** GET /campaigns/:id/email — the email as the first person gets it; after it was sent, as it went out. */
export const showMail = async (c: any, project: any) => {
	if (!c.design) throw new TenancyError(404, 'This email has no design yet.');
	const [brand, person] = await Promise.all([c.brand || brandOf(project), c.status === 'draft' ? firstPerson(c) : null]);
	const who = person || {};
	const { html } = personalize(renderEmail(c.design as EmailDoc, brand, { subject: c.subject, preview: c.preview }), { person: who, unsubscribe: linkFor(SAMPLE_CODE) });
	return { subject: fill(c.subject || '', who, false), preview: fill(c.preview || '', who, false), html, for: person?.name || '' };
};

/** POST /campaigns/:id/test — to one address, as the first person would get it. Its links go straight there, and unsubscribing changes nothing. */
export const testMailCampaign = async (req: any, c: any, body: any) => {
	const to = addressOf(body?.to);
	const s = await settingsOf();
	if (!c.design) throw new TenancyError(400, 'Design the email first.');
	if (!s?.mail?.account) throw new TenancyError(409, 'Choose the email account campaigns go out through first, in Marketing settings.', 'mail_not_connected');
	const brand = await brandOf(req.project);
	const empty = checkEmail(c.design as EmailDoc, { brand, subject: c.subject || '' }).find(x => x.code === 'empty');
	if (empty) throw new TenancyError(400, empty.text);
	allowTest(String(req.project._id));
	const code = c.testCode || newCode();
	if (!c.testCode) await MarketingCampaign.updateOne({ _id: c._id }, { $set: { testCode: code } }, { timestamps: false });
	const person = (await firstPerson(c)) || { name: req.user?.name || '' };
	const mail = personalize(drawCampaign(c, brand), { person, unsubscribe: linkFor(code) });
	await sendOrgMail(
		{ to, subject: `Test: ${fill(c.subject || '', person, false) || brand.name}`, text: mail.text, html: mail.html, headers: unsubscribeHeaders(code) },
		{ organization: req.project.organization, project: req.project._id, account: String(s.mail.account), kind: 'test', sentBy: req.user?._id }
	);
	return { ok: true, message: `Sent to ${to}. Look in your inbox, and in the spam folder if it isn’t there.` };
};
