import os from 'os';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { CampaignRecipient, MarketingCampaign, MarketingContact } from '../../models/tenancy/marketing.model.js';
import { runInScope, runUnscoped } from '../tenantScope.function.js';
import { count, inHours, hoursText, nextOpen, partsThisMonth, plural, settingsOf } from './common.js';
import { rulesOf } from './campaigns.js';
import { sendMailBatch } from './email/batch.js';
import { carriesOn, claimNext, finish, isSending, leaveOut, listPeople, pause, scopeOf, settleStopped, tooManyFailed, wait } from './running.js';
import { usableSms } from './setup.js';
import type { SmsGateway, Conn, SendResult } from './gateways/types.js';
import { MAX_PARTS, compose, measure } from './sms.js';
import { syncDueSources } from './sources.js';
import { personOf } from './who.js';

/**
 * What sends campaigns (docs/marketing/EMAIL_SMS.md E14, E16, E18). A tick every 15 seconds, on one server at a time
 * (a lock in `locks`); SMS and email each have their own, so a slow email server never holds up an SMS:
 *   1. a scheduled campaign whose time has come lists its people — one CampaignRecipient each, unique, so listing
 *      again after a crash adds nobody twice;
 *   2. each sending campaign takes turns, a batch at a time: claimed (pending → sending) before the request leaves,
 *      whether they may still be messaged checked then, and what came of it written down.
 * Nobody gets one twice: a batch the gateway never answered, or a server died on, is "not sure" and stays so.
 * It waits outside the sending hours, pauses itself when the owner has to fix something (balance, sender) or a tenth
 * fail (from the 200th on), and says why in words. SMS batches are here, email's in email/batch.ts.
 */

const TICK_MS = () => Number(process.env.SMS_TICK_MS) || 15_000;
/** A tick stops taking batches after this; the next one goes on. */
const WORK_MS = 45_000;
/** Between batches of one campaign, so the gateway isn't flooded. */
const PACE_MS = () => (process.env.NODE_ENV !== 'production' && process.env.SMS_PACE_MS !== undefined ? Number(process.env.SMS_PACE_MS) : 1000);
/** Claimed this long ago and never finished: the server stopped mid-way. */
const LOST_MS = () => (process.env.NODE_ENV !== 'production' && Number(process.env.SMS_LOST_MS)) || 5 * 60_000;
const MAX_TRIES = 8;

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
	const took = await claimNext(c, g.batch);
	if (!took) {
		await finish(c);
		return false;
	}
	const { unclaim } = took;
	const skipped: { id: any; reason: string }[] = [];
	const ready: Ready[] = [];
	const links = (c.links || []).map((l: any) => l.url);
	for (const { r, p } of took.list) {
		const text = compose({ text: c.text, links, stopWord: rules.stopWord, code: r.code, person: personOf(p) });
		const parts = measure(text).parts;
		if (parts > MAX_PARTS) skipped.push({ id: r._id, reason: `With their details in it, the message is over ${MAX_PARTS} SMS` });
		else ready.push({ id: r._id, contact: p._id, to: r.to, text, parts });
	}
	await leaveOut(c, skipped);
	if (!ready.length) return true;

	const batchParts = ready.reduce((n, r) => n + r.parts, 0);
	if (rules.monthlyLimit && (await partsThisMonth(tz)) + batchParts > rules.monthlyLimit) {
		await unclaim(ready.map(r => r.id));
		await pause(c, `Your limit of ${plural(rules.monthlyLimit, 'SMS', 'SMS')} a month is reached. Raise it in Marketing settings, then carry on.`);
		return false;
	}
	// Cancelled or paused while this batch was made: it doesn't leave.
	if (!(await isSending(c))) {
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
	await carriesOn(c);
	return !(await tooManyFailed(c, after.counts, 'save your money'));
};

/**
 * Batches a server took and never came back from: they may have gone out, so they're "not sure" for good — but an email
 * that hadn't begun to leave (they go one at a time) waits its turn again.
 */
const sweepLost = async () => {
	const old = () => ({ state: 'sending', claimedAt: { $lt: new Date(Date.now() - LOST_MS()) } });
	const lost: any[] = await runUnscoped(() =>
		CampaignRecipient.aggregate([{ $match: { claim: { $type: 'string' }, ...old() } }, { $group: { _id: { campaign: '$campaign', organization: '$organization', project: '$project', channel: '$channel' } } }])
	);
	for (const { _id: l } of lost)
		await runInScope(scopeOf(l), async () => {
			const mail = l.channel === 'email';
			if (mail) {
				await CampaignRecipient.updateMany({ campaign: l.campaign, ...old(), leftAt: { $exists: false } }, { $set: { state: 'pending' }, $unset: { claim: 1, claimedAt: 1 } });
				await settleStopped(l.campaign);
			}
			const r = await CampaignRecipient.updateMany({ campaign: l.campaign, ...old() }, { $set: { state: 'unsure', reason: 'Our server stopped while sending it, so we can’t tell if it went out.' }, $unset: { claim: 1 } });
			if (!r.modifiedCount) return;
			await MarketingCampaign.updateOne({ _id: l.campaign }, { $inc: { 'counts.unsure': r.modifiedCount } });
			await count((await settingsOf())?.business?.timeZone || 'UTC', { [mail ? 'mailUnsure' : 'unsure']: r.modifiedCount });
		});
};

/* ---------------------------------------------------------- the tick */

type Channel = 'sms' | 'email';
const lockOf = (channel: Channel) => `marketing-${channel}`;
const me = `${os.hostname()}:${process.pid}:${crypto.randomBytes(4).toString('hex')}`;

/** Whether this server runs it: it holds the lock, or takes it once it's run out. Longer than any one batch takes. */
const lead = async (channel: Channel) => {
	const now = new Date();
	try {
		await mongoose.connection
			.collection<any>('locks')
			.updateOne({ _id: lockOf(channel), $or: [{ until: { $lt: now } }, { holder: me }] }, { $set: { holder: me, until: new Date(now.getTime() + 4 * 60_000) } }, { upsert: true });
		return true;
	} catch (e: any) {
		if (e?.code === 11000) return false;
		throw e;
	}
};
const release = (channel: Channel) => mongoose.connection.collection<any>('locks').deleteOne({ _id: lockOf(channel), holder: me });

/** Emails of different projects go through different servers, so some go side by side. One project's never do: they share its limits. */
const SIDE_BY_SIDE = 4;
const roundsOf = (channel: Channel, turn: any[]) => {
	const rounds: any[][] = [];
	for (const c of turn) {
		const room = channel === 'email' && rounds.find(r => r.length < SIDE_BY_SIDE && !r.some(x => String(x.project) === String(c.project)));
		if (room) room.push(c);
		else rounds.push([c]);
	}
	return rounds;
};

const running = new Set<Channel>();

const tick = async (channel: Channel) => {
	if (running.has(channel) || mongoose.connection.readyState !== 1) return;
	running.add(channel);
	let led = false;
	try {
		led = await lead(channel);
		if (!led) return;
		if (channel === 'sms') await sweepLost();
		const batch = channel === 'sms' ? sendBatch : sendMailBatch;
		const now = new Date();
		const started: any[] = await runUnscoped(() => MarketingCampaign.find({ channel, status: 'scheduled', sendAt: { $lte: now } }, { organization: 1, project: 1 }).sort({ sendAt: 1 }).limit(50).lean());
		for (const c of started) await runInScope(scopeOf(c), () => MarketingCampaign.updateOne({ _id: c._id, status: 'scheduled', sendAt: { $lte: now } }, { $set: { status: 'sending', startedAt: now, retryAt: null } }));
		let turn: any[] = await runUnscoped(() =>
			MarketingCampaign.find({ channel, status: 'sending', $or: [{ retryAt: null }, { retryAt: { $lte: now } }] }, { organization: 1, project: 1 })
				.sort({ startedAt: 1 })
				.limit(50)
				.lean()
		);
		const until = Date.now() + WORK_MS;
		while (turn.length && Date.now() < until) {
			const more: any[] = [];
			for (const round of roundsOf(channel, turn)) {
				if (Date.now() >= until || !(await lead(channel))) break;
				const goOn = await Promise.all(
					round.map(c =>
						runInScope(scopeOf(c), () => batch(c._id)).catch((e: any) => {
							console.error(`marketing ${channel}:`, e?.message);
							return false;
						})
					)
				);
				more.push(...round.filter((_c, i) => goOn[i]));
			}
			turn = more;
			if (turn.length) await new Promise(r => setTimeout(r, PACE_MS()));
		}
		if (channel === 'sms') await syncDueSources();
	} catch (e: any) {
		console.error(`marketing ${channel} tick:`, e?.message);
	} finally {
		if (led) await release(channel).catch(() => null);
		running.delete(channel);
	}
};

/** From boot, every 15 seconds (SMS_TICK_MS for tests). */
export const scheduleMarketing = () => {
	for (const channel of ['sms', 'email'] as const) setInterval(() => void tick(channel), TICK_MS()).unref();
};
