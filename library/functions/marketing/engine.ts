import os from 'os';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { CampaignRecipient, MarketingCampaign, MarketingContact } from '../../models/tenancy/marketing.model.js';
import { runInScope, runUnscoped } from '../tenantScope.function.js';
import { notifyTenant, projectHrefFor } from '../tenantNotify.function.js';
import { count, inHours, hoursText, nextOpen, partsThisMonth, plural, settingsOf } from './common.js';
import { newCode, personOf, reachCursor, rulesOf } from './campaigns.js';
import { usableSms } from './setup.js';
import type { SmsGateway, Conn, SendResult } from './gateways/types.js';
import { MAX_PARTS, compose, measure } from './sms.js';
import { syncDueSources } from './sources.js';

/**
 * What sends campaigns (docs/marketing/EMAIL_SMS.md E14, E16, E18). A tick every 15 seconds, on one server at a time
 * (a lock in `locks`):
 *   1. a scheduled campaign whose time has come lists its people — one CampaignRecipient each, unique, so listing
 *      again after a crash adds nobody twice;
 *   2. each sending campaign takes turns, a batch at a time: claimed (pending → sending) before the request leaves,
 *      whether they may still be messaged checked then, and what came of it written down.
 * Nobody gets one twice: a batch the gateway never answered, or a server died on, is "not sure" and stays so.
 * It waits outside the sending hours, pauses itself when the owner has to fix something (balance, sender) or a tenth
 * fail (from the 200th on), and says why in words.
 */

const TICK_MS = () => Number(process.env.SMS_TICK_MS) || 15_000;
/** A tick stops taking batches after this; the next one goes on. */
const WORK_MS = 45_000;
/** Between batches of one campaign, so the gateway isn't flooded. */
const PACE_MS = () => (process.env.NODE_ENV !== 'production' && process.env.SMS_PACE_MS !== undefined ? Number(process.env.SMS_PACE_MS) : 1000);
/** Claimed this long ago and never finished: the server stopped mid-way. */
const LOST_MS = () => (process.env.NODE_ENV !== 'production' && Number(process.env.SMS_LOST_MS)) || 5 * 60_000;
const MAX_TRIES = 8;
const DAY = 24 * 60 * 60_000;

const scopeOf = (c: any) => ({ organization: c.organization, project: c.project });

/* -------------------------------------------------- telling the sender */

const tell = async (c: any, title: string, message = '') => {
	const people = [...new Map([c.sender, c.createdBy].filter(Boolean).map((u: any) => [String(u), u])).values()];
	const href = await projectHrefFor(c.project, `/marketing/campaigns/${c._id}`);
	await notifyTenant(people.map(recipient => ({ recipient, ...scopeOf(c), type: 'marketing', title, message, href })));
};

/** Stops taking batches until someone carries it on; says why, and tells who sent it. */
const pause = async (c: any, reason: string) => {
	const p = await MarketingCampaign.updateOne({ _id: c._id, status: { $in: ['scheduled', 'sending'] } }, { $set: { status: 'paused', reason, retryAt: null } });
	if (p.modifiedCount) await tell(c, `“${c.name}” is paused`, reason);
};

const wait = (c: any, until: Date, reason: string, tries = c.tries || 0) => MarketingCampaign.updateOne({ _id: c._id, status: 'sending' }, { $set: { retryAt: until, reason, tries } });

/* --------------------------------------------------- 1. listing (E4) */

const listPeople = async (c: any) => {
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
		rows.push({ campaign: c._id, contact: p._id, name: p.name || '', to: p.phone, code: newCode() });
		if (rows.length >= 500) await put();
	}
	await put();
	const people = await CampaignRecipient.countDocuments({ campaign: c._id });
	await MarketingCampaign.updateOne({ _id: c._id }, { $set: { listed: true, 'counts.people': people } });
};

/* ---------------------------------------------------- 2. one batch */

type Out = { id: any; state: 'sent' | 'failed' | 'unsure' | 'pending'; reason?: string; parts?: number; gatewayId?: string };
type Ready = { id: any; contact: any; to: string; text: string; parts: number };

/** Sends them, halving a batch the gateway refuses over a number until it's found. */
const deliver = async (g: SmsGateway, conn: Conn, list: Ready[]): Promise<{ outs: Out[]; last: SendResult }> => {
	const r = await g.send!(conn, list.map(m => ({ to: m.to, text: m.text })));
	if (r.state === 'refused' && r.number && list.length > 1) {
		const half = Math.ceil(list.length / 2);
		const a = await deliver(g, conn, list.slice(0, half));
		const b = a.last.state === 'refused' && a.last.fix ? null : await deliver(g, conn, list.slice(half));
		return b ? { outs: [...a.outs, ...b.outs], last: b.last } : { outs: [...a.outs, ...list.slice(half).map(m => ({ id: m.id, state: 'pending' as const }))], last: a.last };
	}
	const outs = list.map((m): Out => {
		if (r.state === 'sent') return { id: m.id, state: 'sent', parts: m.parts, gatewayId: r.id };
		if (r.state === 'unsure') return { id: m.id, state: 'unsure', reason: r.message };
		// The owner has something to fix, or it never left: nobody got it, they wait their turn again.
		if (r.state === 'unreached' || r.fix) return { id: m.id, state: 'pending' };
		return { id: m.id, state: 'failed', reason: r.message };
	});
	return { outs, last: r };
};

/** One batch of one campaign, in its project. False: nothing more to do now. */
const sendBatch = async (id: any): Promise<boolean> => {
	const c: any = await MarketingCampaign.findOne({ _id: id, status: 'sending' }).lean();
	if (!c) return false;
	const s = await settingsOf();
	if (s?.status !== 'on') {
		await pause(c, 'Marketing was turned off.');
		return false;
	}
	const tz = s.business?.timeZone || 'UTC';
	const rules = rulesOf(s);
	if (!inHours(Date.now(), rules, tz)) {
		await wait(c, nextOpen(Date.now(), rules, tz), `SMS go out from ${hoursText(rules)}. It carries on then.`);
		return false;
	}
	const sms = await usableSms();
	if (!sms) {
		await pause(c, 'Your SMS account needs a test SMS before it can send. Open Marketing settings.');
		return false;
	}
	if (!c.listed) {
		await listPeople(c);
		return true;
	}
	const g = sms.gateway;
	const claim = crypto.randomBytes(8).toString('hex');
	const next = await CampaignRecipient.find({ campaign: c._id, state: 'pending' }, { _id: 1 }).sort({ _id: 1 }).limit(g.batch).lean();
	if (!next.length) {
		// Some may still be out with a server that stopped; the sweep settles them first.
		if (await CampaignRecipient.exists({ campaign: c._id, state: 'sending' })) return false;
		const done: any = await MarketingCampaign.findOneAndUpdate({ _id: c._id, status: 'sending' }, { $set: { status: 'sent', finishedAt: new Date(), reason: '', retryAt: null } }, { new: true }).lean();
		if (done) await tell(done, `“${done.name}” is sent`, [plural(done.counts?.sent || 0, 'person', 'people'), done.counts?.failed ? `${plural(done.counts.failed, 'person', 'people')} couldn’t get it` : ''].filter(Boolean).join(', '));
		return false;
	}
	await CampaignRecipient.updateMany({ _id: { $in: next.map((r: any) => r._id) }, state: 'pending' }, { $set: { state: 'sending', claim, claimedAt: new Date() } });
	const mine: any[] = await CampaignRecipient.find({ claim }).lean();
	const contacts = new Map((await MarketingContact.find({ _id: { $in: mine.map(r => r.contact) } }).lean()).map((p: any) => [String(p._id), p]));

	// Whether they may still get it is asked now, not when it was scheduled.
	const skipped: { id: any; reason: string }[] = [];
	const ready: Ready[] = [];
	const links = (c.links || []).map((l: any) => l.url);
	for (const r of mine) {
		const p: any = contacts.get(String(r.contact));
		const no = !p || p.deleted ? 'They were deleted' : p.sms?.can === 'off' ? 'They stopped your messages' : p.sms?.can !== 'yes' ? 'They haven’t agreed to get messages' : p.phone !== r.to ? 'Their number changed' : c.skipRecent && p.lastSmsAt && Date.now() - new Date(p.lastSmsAt).getTime() < DAY ? 'They got an SMS in the last 24 hours' : '';
		if (no) {
			skipped.push({ id: r._id, reason: no });
			continue;
		}
		const text = compose({ text: c.text, links, stopWord: rules.stopWord, code: r.code, person: personOf(p) });
		const parts = measure(text).parts;
		if (parts > MAX_PARTS) skipped.push({ id: r._id, reason: `With their details in it, the message is over ${MAX_PARTS} SMS` });
		else ready.push({ id: r._id, contact: p._id, to: r.to, text, parts });
	}
	const unclaim = (ids: any[]) => CampaignRecipient.updateMany({ _id: { $in: ids }, claim }, { $set: { state: 'pending' }, $unset: { claim: 1, claimedAt: 1 } });
	for (const reason of new Set(skipped.map(x => x.reason))) await CampaignRecipient.updateMany({ _id: { $in: skipped.filter(x => x.reason === reason).map(x => x.id) } }, { $set: { state: 'skipped', reason }, $unset: { claim: 1 } });
	if (skipped.length) await MarketingCampaign.updateOne({ _id: c._id }, { $inc: { 'counts.skipped': skipped.length } });
	if (!ready.length) return true;

	const batchParts = ready.reduce((n, r) => n + r.parts, 0);
	if (rules.monthlyLimit && (await partsThisMonth(tz)) + batchParts > rules.monthlyLimit) {
		await unclaim(ready.map(r => r.id));
		await pause(c, `Your limit of ${plural(rules.monthlyLimit, 'SMS', 'SMS')} a month is reached. Raise it in Marketing settings, then carry on.`);
		return false;
	}
	// Cancelled or paused while this batch was made: it doesn't leave.
	if (!(await MarketingCampaign.exists({ _id: c._id, status: 'sending' }))) {
		await unclaim(ready.map(r => r.id));
		await settleStopped(c._id);
		return false;
	}

	const { outs, last } = await deliver(g, sms.conn, ready);
	const now = new Date();
	const by = (state: Out['state']) => outs.filter(o => o.state === state);
	const [sent, failed, unsure, back] = [by('sent'), by('failed'), by('unsure'), by('pending')];
	const partsOf = (list: Out[]) => list.reduce((n, o) => n + (o.parts || 0), 0);
	if (sent.length) {
		// One write per size and gateway id: people of a batch mostly share both.
		for (const key of new Set(sent.map(o => `${o.parts}|${o.gatewayId}`))) {
			const list = sent.filter(o => `${o.parts}|${o.gatewayId}` === key);
			await CampaignRecipient.updateMany({ _id: { $in: list.map(o => o.id) } }, { $set: { state: 'sent', sentAt: now, parts: list[0].parts, gatewayId: list[0].gatewayId || '' }, $unset: { claim: 1 } });
		}
		const ids = new Set(sent.map(o => String(o.id)));
		await MarketingContact.updateMany({ _id: { $in: ready.filter(r => ids.has(String(r.id))).map(r => r.contact) } }, { $set: { lastSmsAt: now } }, { timestamps: false });
	}
	for (const o of failed) await CampaignRecipient.updateOne({ _id: o.id }, { $set: { state: 'failed', reason: o.reason || '' }, $unset: { claim: 1 } });
	if (unsure.length) await CampaignRecipient.updateMany({ _id: { $in: unsure.map(o => o.id) } }, { $set: { state: 'unsure', reason: unsure[0].reason || '' }, $unset: { claim: 1 } });
	if (back.length) await unclaim(back.map(o => o.id));
	const parts = partsOf(sent);
	const after: any = await MarketingCampaign.findOneAndUpdate({ _id: c._id }, { $inc: { 'counts.sent': sent.length, 'counts.failed': failed.length, 'counts.unsure': unsure.length, 'counts.parts': parts } }, { new: true }).lean();
	await count(tz, { messages: sent.length, parts, cost: parts * (c.price || 0), failed: failed.length, unsure: unsure.length });

	if (after?.status !== 'sending') {
		await settleStopped(c._id);
		return false;
	}
	if (last.state === 'refused' && last.fix) {
		await pause(c, last.message);
		return false;
	}
	if (last.state === 'unreached' || last.state === 'unsure') {
		const tries = (c.tries || 0) + 1;
		// Not sure twice in a row: it stops rather than turn the whole list into "not sure".
		if (tries >= (last.state === 'unsure' ? 2 : MAX_TRIES)) await pause(c, `${last.message} Try again when ${g.name} works.`);
		else await wait(c, new Date(Date.now() + Math.min(2 ** (tries - 1), 15) * 60_000), `${last.message} It tries again in a few minutes.`, tries);
		return false;
	}
	if (c.tries || c.reason) await MarketingCampaign.updateOne({ _id: c._id, status: 'sending' }, { $set: { tries: 0, reason: '' } });
	// A tenth failing, from the 200th on, means something's wrong with the list or the account (E18).
	const n = after.counts;
	const first = n.sent + n.failed + n.unsure;
	if (!c.checked && first >= 200 && (n.failed + n.unsure) / first >= 0.1 && (await CampaignRecipient.exists({ campaign: c._id, state: 'pending' }))) {
		// Once: carried on after looking, it doesn't stop for this again.
		await MarketingCampaign.updateOne({ _id: c._id }, { $set: { checked: true } });
		await pause(c, `${plural(n.failed + n.unsure, 'message')} of the first ${first} failed, so it stopped to save your money. Look at why, then carry on or stop it.`);
		return false;
	}
	return true;
};

/** A campaign stopped while a batch was out: those that came back waiting are left out too. */
const settleStopped = async (id: any) => {
	if (!(await MarketingCampaign.exists({ _id: id, status: 'stopped' }))) return;
	const r = await CampaignRecipient.updateMany({ campaign: id, state: 'pending' }, { $set: { state: 'skipped', reason: 'The campaign was stopped' } });
	if (r.modifiedCount) await MarketingCampaign.updateOne({ _id: id }, { $inc: { 'counts.skipped': r.modifiedCount } });
};

/** Batches a server took and never came back from: they may have gone out, so they're "not sure" for good. */
const sweepLost = async () => {
	const lost: any[] = await runUnscoped(() =>
		CampaignRecipient.aggregate([{ $match: { claim: { $type: 'string' }, state: 'sending', claimedAt: { $lt: new Date(Date.now() - LOST_MS()) } } }, { $group: { _id: { campaign: '$campaign', organization: '$organization', project: '$project' } } }])
	);
	for (const l of lost)
		await runInScope({ organization: l._id.organization, project: l._id.project }, async () => {
			const r = await CampaignRecipient.updateMany(
				{ campaign: l._id.campaign, state: 'sending', claimedAt: { $lt: new Date(Date.now() - LOST_MS()) } },
				{ $set: { state: 'unsure', reason: 'Our server stopped while sending it, so we can’t tell if it went out.' }, $unset: { claim: 1 } }
			);
			await MarketingCampaign.updateOne({ _id: l._id.campaign }, { $inc: { 'counts.unsure': r.modifiedCount } });
			await count((await settingsOf())?.business?.timeZone || 'UTC', { unsure: r.modifiedCount });
		});
};

/* ---------------------------------------------------------- the tick */

const LOCK = 'marketing-sms';
const me = `${os.hostname()}:${process.pid}:${crypto.randomBytes(4).toString('hex')}`;

/** Whether this server runs it: it holds the lock, or takes it once it's run out. Longer than any one batch takes. */
const lead = async () => {
	const now = new Date();
	try {
		await mongoose.connection
			.collection<any>('locks')
			.updateOne({ _id: LOCK, $or: [{ until: { $lt: now } }, { holder: me }] }, { $set: { holder: me, until: new Date(now.getTime() + 4 * 60_000) } }, { upsert: true });
		return true;
	} catch (e: any) {
		if (e?.code === 11000) return false;
		throw e;
	}
};
const release = () => mongoose.connection.collection<any>('locks').deleteOne({ _id: LOCK, holder: me });

let running = false;

export const runMarketing = async () => {
	if (running || mongoose.connection.readyState !== 1) return;
	running = true;
	let led = false;
	try {
		led = await lead();
		if (!led) return;
		await sweepLost();
		const now = new Date();
		const started: any[] = await runUnscoped(() => MarketingCampaign.find({ status: 'scheduled', sendAt: { $lte: now } }, { organization: 1, project: 1 }).sort({ sendAt: 1 }).limit(50).lean());
		for (const c of started) await runInScope(scopeOf(c), () => MarketingCampaign.updateOne({ _id: c._id, status: 'scheduled', sendAt: { $lte: now } }, { $set: { status: 'sending', startedAt: now, retryAt: null } }));
		let turn: any[] = await runUnscoped(() =>
			MarketingCampaign.find({ status: 'sending', $or: [{ retryAt: null }, { retryAt: { $lte: now } }] }, { organization: 1, project: 1 })
				.sort({ startedAt: 1 })
				.limit(50)
				.lean()
		);
		const until = Date.now() + WORK_MS;
		while (turn.length && Date.now() < until) {
			const more: any[] = [];
			for (const c of turn) {
				if (Date.now() >= until || !(await lead())) break;
				const goOn = await runInScope(scopeOf(c), () => sendBatch(c._id)).catch((e: any) => {
					console.error('marketing sms:', e?.message);
					return false;
				});
				if (goOn) more.push(c);
			}
			turn = more;
			if (turn.length) await new Promise(r => setTimeout(r, PACE_MS()));
		}
		await syncDueSources();
	} catch (e: any) {
		console.error('marketing tick:', e?.message);
	} finally {
		if (led) await release().catch(() => null);
		running = false;
	}
};

/** From boot, every 15 seconds (SMS_TICK_MS for tests). */
export const scheduleMarketing = () => {
	setInterval(() => void runMarketing(), TICK_MS()).unref();
};
