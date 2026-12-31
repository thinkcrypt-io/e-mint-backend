import MailAccount from '../../../models/tenancy/mailAccount.model.js';
import { CampaignRecipient, MarketingCampaign, MarketingContact } from '../../../models/tenancy/marketing.model.js';
import { count, settingsOf } from '../common.js';
import { usableMail } from '../mail.js';
import { carriesOn, claimNext, finish, isSending, listPeople, pause, settleStopped, tooManyFailed, wait, type Next } from '../running.js';
import { linkBase } from '../sms.js';
import { personOf } from '../who.js';
import { openLine, type Outcome } from './deliver.js';
import { MINUTE, roomOf } from './limits.js';
import { personalize, renderEmail, type Rendered } from './render.js';
import { fill } from './tags.js';
import type { Brand, EmailDoc } from './types.js';

/**
 * The next few emails of a campaign (docs/marketing/EMAIL_SMS.md E12, E14, §9). One at a time over one connection, each
 * written down as it goes, so a server that stops leaves at most one email nobody can be sure about.
 */

const BATCH = 25;
/** A batch stops taking people after this; the rest wait for the next one. Well under the lock and `LOST_MS` of engine.ts. */
const BATCH_MS = 40_000;
const MAX_TRIES = 8;
/** "You've sent enough" is asked again every hour, for a day. */
const LIMIT_TRIES = 26;
const LATER_TRIES = 3;
/** Refused this often in a row, it isn't about the people. */
const IN_A_ROW = 5;
const refusedInARow = new Map<string, number>();

/**
 * The same short links as in SMS, at the address that answers by itself: mintapp.site forwards to www, and an inbox's own Unsubscribe
 * button doesn't have to follow (RFC 8058). An SMS keeps the shorter one, where a person taps it.
 */
const mailBase = () => linkBase().replace(/^mintapp\.site\//, 'www.mintapp.site/');
const https = () => (/^(localhost|127\.)/.test(linkBase()) ? 'http' : 'https');
export const linkFor = (code: string, end: number | string = '') => `${https()}://${mailBase()}/${code}${end}`;

/** One click in the inbox's own Unsubscribe button (RFC 8058): Gmail and Yahoo ask it of anyone sending to many people. */
export const unsubscribeHeaders = (code: string) => ({ 'List-Unsubscribe': `<${linkFor(code)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });

/** One person's email. `links`: the campaign's, in the order they're counted in. */
export const letterFor = (c: { subject: string }, drawn: Rendered, links: string[], code: string, person: any) => {
	const mine = personalize(drawn, {
		person,
		unsubscribe: linkFor(code),
		link: (_n, url) => (links.includes(url) ? linkFor(code, links.indexOf(url) + 1) : url),
		open: linkFor(code, 'o'),
	});
	return { ...mine, subject: fill(c.subject, person, false), headers: unsubscribeHeaders(code) };
};

export const drawCampaign = (c: any, brand: Brand) => renderEmail(c.design as EmailDoc, brand, { subject: c.subject, preview: c.preview });

/** One batch of one campaign, in its project. False: nothing more to do now. */
export const sendMailBatch = async (id: any): Promise<boolean> => {
	const c: any = await MarketingCampaign.findOne({ _id: id, status: 'sending' }).lean();
	if (!c) return false;
	const s = await settingsOf();
	if (s?.status !== 'on') {
		await pause(c, 'Marketing was turned off.');
		return false;
	}
	const box = await usableMail(c.project);
	if (!box) {
		await pause(c, 'Your email account needs a test email before it can send. Open Marketing settings.');
		return false;
	}
	if (!c.listed) {
		await listPeople(c);
		return true;
	}
	const account = { account: box.cfg.accountId!, organization: c.organization };
	const room = await roomOf(account, box.limits);
	if (room.n < 1) {
		if (room.until) await wait(c, room.until, room.reason!, 0);
		return false;
	}
	const took = await claimNext(c, Math.min(BATCH, room.n));
	if (!took) {
		const later: any = await CampaignRecipient.findOne({ campaign: c._id, state: 'pending' }, { notBefore: 1 }).sort({ notBefore: 1 }).lean();
		if (later?.notBefore) await wait(c, later.notBefore, 'Some people’s mail servers asked us to try again later. It carries on by itself.', 0);
		else if (!later) await finish(c);
		return false;
	}
	if (!took.list.length) return true;
	if (!(await isSending(c))) {
		await took.unclaim(took.list.map(x => x.r._id));
		await settleStopped(c._id);
		return false;
	}

	const line = await openLine(box.cfg);
	if ('state' in line) {
		await took.unclaim(took.list.map(x => x.r._id));
		return stopFor(c, line, box.cfg);
	}
	const drawn = drawCampaign(c, c.brand);
	const links = (c.links || []).map((l: any) => l.url);
	const until = Date.now() + BATCH_MS;
	const tally = { emails: 0, mailFailed: 0, mailUnsure: 0 };
	const key = String(c._id);
	let end: Outcome | null = null;
	let next = 0;
	try {
		for (; next < took.list.length && !end && Date.now() < until && !line.broken(); next++) {
			const { r, p } = took.list[next];
			// Paused or stopped a moment ago: this one stays.
			if (!(await isSending(c))) break;
			const letter = letterFor(c, drawn, links, r.code, personOf(p));
			await CampaignRecipient.updateOne({ _id: r._id }, { $set: { leftAt: new Date() } });
			const out = await line.send({ to: r.to, ...letter });
			if (['limit', 'refused', 'unreached'].includes(out.state)) {
				end = out;
				break;
			}
			await writeDown(c, took.list[next], out, box.cfg.accountId!, tally);
			if (out.state === 'unsure') end = out;
			if (out.state === 'sent' || out.state === 'bounced') refusedInARow.delete(key);
			if (out.state === 'failed' && out.ours) {
				const times = (refusedInARow.get(key) || 0) + 1;
				refusedInARow.set(key, times);
				if (times >= IN_A_ROW) end = { state: 'refused', reason: `Your email server turned down ${times} emails in a row. ${out.reason}` };
			}
		}
	} finally {
		line.close();
		await took.unclaim(took.list.map(x => x.r._id));
		await count(s.business?.timeZone || 'UTC', tally);
	}
	if (!(await isSending(c))) {
		await settleStopped(c._id);
		return false;
	}
	if (end) {
		refusedInARow.delete(key);
		return stopFor(c, end, box.cfg);
	}
	if (tally.emails) await carriesOn(c);
	const after: any = await MarketingCampaign.findOne({ _id: c._id }, { counts: 1 }).lean();
	return !(await tooManyFailed(c, after.counts, 'protect your sending address'));
};

const writeDown = async (c: any, { r, p }: Next, out: Outcome, account: string, tally: { emails: number; mailFailed: number; mailUnsure: number }) => {
	const now = new Date();
	const set = (values: any) => CampaignRecipient.updateOne({ _id: r._id }, { $set: values, $unset: { claim: 1 } });
	const add = (what: string) => MarketingCampaign.updateOne({ _id: c._id }, { $inc: { [`counts.${what}`]: 1 } }, { timestamps: false });
	const tries = (r.tries || 0) + 1;
	if (out.state === 'sent') {
		await set({ state: 'sent', sentAt: now, account, gatewayId: out.id });
		await MarketingContact.updateOne({ _id: p._id }, { $set: { lastMailAt: now } }, { timestamps: false });
		await add('sent');
		tally.emails++;
	} else if (out.state === 'later' && tries < LATER_TRIES) await set({ state: 'pending', tries, notBefore: new Date(Date.now() + 15 * MINUTE() * tries) });
	else if (out.state === 'unsure') {
		await set({ state: 'unsure', reason: out.reason });
		await add('unsure');
		tally.mailUnsure++;
	} else {
		const reason = 'reason' in out ? out.reason : 'Their mail server kept asking us to try later.';
		await set({ state: 'failed', reason });
		await add('failed');
		tally.mailFailed++;
		if (out.state === 'bounced') await MarketingContact.updateOne({ _id: p._id, email: r.to, 'mail.can': 'yes' }, { $set: { mail: { can: 'bounced', at: now, how: 'server' } } });
	}
};

/** What a whole batch ran into: wait and try again, or ask the owner. */
const stopFor = async (c: any, end: Outcome, cfg: any): Promise<false> => {
	const tries = (c.tries || 0) + 1;
	const in_ = (minutes: number) => new Date(Date.now() + minutes * MINUTE());
	if (end.state === 'refused') {
		// The Email page says so too.
		await MailAccount.updateOne({ _id: cfg.accountId }, { $set: { lastError: end.reason, lastErrorAt: new Date() } });
		await pause(c, end.reason);
	} else if (end.state === 'limit') {
		if (tries >= LIMIT_TRIES) await pause(c, 'Your email account hasn’t let us send for a day. Check its limits with your provider, then carry on.');
		else await wait(c, in_(60), 'Your email account says it has sent enough for now. It tries again in an hour.', tries);
	} else if ('reason' in end) {
		// Not sure twice in a row: it stops rather than turn the whole list into "not sure".
		if (tries >= (end.state === 'unsure' ? 2 : MAX_TRIES)) await pause(c, `${end.reason} Try again when your email server works.`);
		else await wait(c, in_(Math.min(2 ** (tries - 1), 15)), `${end.reason} It tries again in a few minutes.`, tries);
	}
	return false;
};
