import os from 'os';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { CampaignRecipient, MarketingCampaign, MarketingContact } from '../../models/tenancy/marketing.model.js';
import { runInScope, runUnscoped } from '../tenantScope.function.js';
import { countryByCode } from '../countries.function.js';
import { coverage, currencyOf, hookUrl, priceIn, spent, stopIn, type Account, type Coverage } from './accounts.js';
import { count, hoursText, partsThisMonth, plural, rulesOf, settingsOf } from './common.js';
import { stopThem } from './consent.js';
import { confirmTaken } from './delivery.js';
import { sendMailBatch } from './email/batch.js';
import { carriesOn, claimNext, finish, isSending, leaveOut, listPeople, pause, scopeOf, settleStopped, tooManyFailed, wait } from './running.js';
import type { SendResult } from './gateways/types.js';
import { countryOfPlace, isOpen, nextCloseIn, nextOpenIn, placesIn, type Clock } from './rules.js';
import { MAX_PARTS, compose, measure } from './sms.js';
import { NO_SMS, clockOf, neverOpen, paceOf } from './smsCampaign.js';
import { syncDueSources } from './sources.js';
import { personOf } from './who.js';

/**
 * What sends campaigns (docs/marketing/EMAIL_SMS.md E14, E16, E18). A tick every 15 seconds, on one server at a time
 * (a lock in `locks`); SMS and email each have their own, so a slow email server never holds up an SMS:
 *   1. a scheduled campaign whose time has come lists its people — one CampaignRecipient each, unique, so listing
 *      again after a crash adds nobody twice;
 *   2. each sending campaign takes turns, a batch at a time through each gateway its people's countries go through: claimed (pending → sending) before the request leaves,
 *      whether they may still be messaged checked then, and what came of it written down.
 * Nobody gets one twice: a batch the gateway never answered, or a server died on, is "not sure" and stays so.
 * It waits while it's night where the rest of its people are (rules.ts), pauses itself when the owner has to fix something (balance, sender) or a tenth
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

type Out = { id: any; state: 'sent' | 'failed' | 'unsure' | 'pending' | 'stopped'; reason?: string; parts?: number; gatewayId?: string };
type Ready = { id: any; contact: any; to: string; text: string; parts: number; country: string; report: string; validFor?: number };

const outOf = (m: Ready, r: SendResult): Out => {
	if (r.state === 'sent') return { id: m.id, state: 'sent', parts: m.parts, gatewayId: r.id };
	if (r.state === 'unsure') return { id: m.id, state: 'unsure', reason: r.message, parts: m.parts };
	// The owner has something to fix, or it never left: nobody got it, they wait their turn again.
	if (r.state === 'unreached' || r.fix) return { id: m.id, state: 'pending' };
	return { id: m.id, state: r.stopped ? 'stopped' : 'failed', reason: r.message };
};

/** Sends them: one request for all, halving a batch the gateway refuses over a number until it's found, or one each. */
const deliver = async (a: Account, list: Ready[]): Promise<{ outs: Out[]; last: SendResult }> => {
	const message = (m: Ready) => ({ to: m.to, text: m.text, report: m.report, validFor: m.validFor });
	if (a.gateway.sendOne) {
		const rs = await Promise.all(list.map(m => a.gateway.sendOne!(a.conn, message(m))));
		const fix = rs.find(r => r.state === 'refused' && r.fix);
		const quiet = rs.every(r => r.state === 'unsure' || r.state === 'unreached') && (rs.find(r => r.state === 'unsure') || rs[0]);
		// It can't say whose fault a no is, and everyone got one: most likely the account's. They stay "didn't go": its yes may just read differently now, and nobody gets one twice.
		const no = a.gateway.vague && list.length > 2 && rs.every(r => r.state === 'refused') && rs[0];
		const all: SendResult | null = no && no.state === 'refused' ? { ...no, fix: true, message: `Nobody in the last ${list.length} got it. ${no.message} Put it right, then carry on.` } : null;
		return { outs: list.map((m, i) => outOf(m, rs[i])), last: fix || all || quiet || { state: 'sent', id: '' } };
	}
	const r = await a.gateway.send!(a.conn, list.map(message));
	if (r.state === 'refused' && r.number && list.length > 1) {
		const half = Math.ceil(list.length / 2);
		const first = await deliver(a, list.slice(0, half));
		const rest = first.last.state === 'refused' && first.last.fix ? null : await deliver(a, list.slice(half));
		return rest ? { outs: [...first.outs, ...rest.outs], last: rest.last } : { outs: [...first.outs, ...list.slice(half).map(m => ({ id: m.id, state: 'pending' as const }))], last: first.last };
	}
	return { outs: list.map(m => outOf(m, r)), last: r };
};

/** Before ES-15 everyone was in Bangladesh, and nobody's place was written down. */
const inPlaces = (places: string[]) => ({ place: { $in: [...places, ...(places.includes('BD') ? [null] : [])] } });

/** One round of one campaign, in its project: a batch through each gateway its people need. False: nothing more to do now. */
const sendBatch = async (id: any): Promise<boolean> => {
	const c: any = await MarketingCampaign.findOne({ _id: id, status: 'sending' }).lean();
	if (!c) return false;
	const s = await settingsOf();
	if (s?.status !== 'on') {
		await pause(c, 'Marketing was turned off.');
		return false;
	}
	const cover = await coverage(s);
	if (!cover.accounts.some(a => a.tested)) {
		await pause(c, NO_SMS);
		return false;
	}
	if (!c.listed) {
		await listPeople(c);
		return true;
	}
	const clock = clockOf(s, cover);
	let some = false;
	for (const a of cover.accounts) {
		const open = a.doc.countries.flatMap(placesIn).filter((p: string) => isOpen(Date.now(), p, clock));
		if (!open.length) continue;
		if (!a.tested) {
			if (!(await CampaignRecipient.exists({ campaign: c._id, state: 'pending', ...inPlaces(open) }))) continue;
			await pause(c, `${a.gateway.name} needs a test SMS before it can send. Open Marketing settings.`);
			return false;
		}
		const went = await batchThrough(a, c, clock, open);
		if (went === 'stop') return false;
		if (went === 'some') some = true;
	}
	return some || nobodyNow(c, cover, clock);
};

/** Nobody could get it right now: it's done, or it waits until it's day where the rest are. */
const nobodyNow = async (c: any, cover: Coverage, clock: Clock) => {
	const left = { campaign: c._id, state: 'pending' };
	if (!(await CampaignRecipient.exists(left))) {
		await finish(c);
		return false;
	}
	const places: string[] = await CampaignRecipient.distinct('place', left);
	if (await CampaignRecipient.exists({ ...left, place: null })) places.push('BD');
	const gone = places.filter(p => !cover.of(countryOfPlace(p)));
	if (gone.length) {
		const list = await CampaignRecipient.find({ ...left, ...inPlaces(gone) }, { _id: 1 }).limit(5000).lean();
		await leaveOut(c, list.map((r: any) => ({ id: r._id, reason: 'You don’t send SMS to their country any more' })));
		return true;
	}
	const opens = places.map(p => ({ p, at: nextOpenIn(Date.now(), p, clock) })).filter(o => o.at) as { p: string; at: Date }[];
	if (!opens.length) {
		await pause(c, neverOpen(countryOfPlace(places[0])));
		return false;
	}
	const next = opens.sort((a, b) => a.at.getTime() - b.at.getTime())[0];
	const country = countryOfPlace(next.p);
	await wait(c, next.at, country === cover.home ? `SMS go out from ${hoursText(clock.rules)}. It carries on then.` : `It’s too early or too late for an SMS in ${countryByCode(country)?.name || country}. It carries on when they may get one.`);
	return false;
};

/** A batch through one gateway, for people in places that are open. */
const batchThrough = async (a: Account, c: any, clock: Clock, open: string[]): Promise<'some' | 'none' | 'stop'> => {
	const tz = clock.timeZone;
	const rules = rulesOf({ rules: clock.rules });
	const took = await claimNext(c, paceOf(a).batch, inPlaces(open));
	if (!took) return 'none';
	const { unclaim } = took;
	const skipped: { id: any; reason: string }[] = [];
	const ready: Ready[] = [];
	const links = (c.links || []).map((l: any) => l.url);
	const closes = new Map(open.map(p => [p, nextCloseIn(Date.now(), p, clock)]));
	for (const { r, p } of took.list) {
		const place = r.place || 'BD';
		const country = countryOfPlace(place);
		const text = compose({ text: c.text, links, stopWord: rules.stopWord, code: r.code, person: personOf(p), stop: stopIn(a, country) });
		const parts = measure(text).parts;
		const close = closes.get(place);
		if (parts > MAX_PARTS) skipped.push({ id: r._id, reason: `With their details in it, the message is over ${MAX_PARTS} SMS` });
		else ready.push({ id: r._id, contact: p._id, to: r.to, text, parts, country, report: a.gateway.hooks ? hookUrl(a.doc, 'status', r.code) : '', ...(close && { validFor: (close.getTime() - Date.now()) / 1000 }) });
	}
	await leaveOut(c, skipped);
	if (!ready.length) return 'some';

	const batchParts = ready.reduce((n, r) => n + r.parts, 0);
	if (rules.monthlyLimit && (await partsThisMonth(tz)) + batchParts > rules.monthlyLimit) {
		await unclaim(ready.map(r => r.id));
		await pause(c, `Your limit of ${plural(rules.monthlyLimit, 'SMS', 'SMS')} a month is reached. Raise it in Marketing settings, then carry on.`);
		return 'stop';
	}
	// Cancelled or paused while this batch was made: it doesn't leave.
	if (!(await isSending(c))) {
		await unclaim(ready.map(r => r.id));
		await settleStopped(c._id);
		return 'stop';
	}

	const { outs, last } = await deliver(a, ready);
	const now = new Date();
	const by = (state: Out['state']) => outs.filter(o => o.state === state);
	const [sent, failed, unsure, back, stopped] = [by('sent'), by('failed'), by('unsure'), by('pending'), by('stopped')];
	const of = new Map(ready.map(r => [String(r.id), r]));
	if (sent.length) {
		// One write per size and gateway id: people of a batch sent in one request mostly share both.
		const keys = [...new Set(sent.map(o => `${o.parts}|${o.gatewayId}`))];
		await Promise.all(
			keys.map(key => {
				const list = sent.filter(o => `${o.parts}|${o.gatewayId}` === key);
				return CampaignRecipient.updateMany({ _id: { $in: list.map(o => o.id) } }, { $set: { state: 'sent', sentAt: now, parts: list[0].parts, gateway: a.gateway.id, gatewayId: list[0].gatewayId || '' }, $unset: { claim: 1 } });
			})
		);
		await MarketingContact.updateMany({ _id: { $in: sent.map(o => of.get(String(o.id))!.contact) } }, { $set: { lastSmsAt: now } }, { timestamps: false });
	}
	for (const o of failed) await CampaignRecipient.updateOne({ _id: o.id }, { $set: { state: 'failed', reason: o.reason || '' }, $unset: { claim: 1 } });
	for (const o of unsure) await CampaignRecipient.updateOne({ _id: o.id }, { $set: { state: 'unsure', reason: o.reason || '', parts: o.parts, gateway: a.gateway.id }, $unset: { claim: 1 } });
	if (back.length) await unclaim(back.map(o => o.id));
	// They answered STOP, and the gateway knew before we did.
	await leaveOut(c, stopped.map(o => ({ id: o.id, reason: 'They stopped your messages' })));
	for (const o of stopped) await stopThem({ mail: false, to: of.get(String(o.id))!.to }, 'reply');

	// The price it was sent off with; a campaign from before ES-15 has one for everyone.
	const priceOf = (country: string) => (c.routes ? (c.routes[country]?.price ?? priceIn(a, country)) : c.price || 0);
	const parts = sent.reduce((n, o) => n + (o.parts || 0), 0);
	const money = spent(currencyOf(a), sent.reduce((n, o) => n + (o.parts || 0) * priceOf(of.get(String(o.id))!.country), 0));
	const after: any = await MarketingCampaign.findOneAndUpdate({ _id: c._id }, { $inc: { 'counts.sent': sent.length, 'counts.failed': failed.length, 'counts.unsure': unsure.length, 'counts.parts': parts, ...money } }, { new: true }).lean();
	await count(tz, { messages: sent.length, parts, ...money, failed: failed.length, unsure: unsure.length });
	// A delivery report came for one whose answer we lost: it did go out.
	if (unsure.length && a.gateway.hooks) for (const r of await CampaignRecipient.find({ _id: { $in: unsure.map(o => o.id) }, gatewayId: { $nin: ['', null] } }).lean()) await confirmTaken(r);

	if (after?.status !== 'sending') {
		await settleStopped(c._id);
		return 'stop';
	}
	if (last.state === 'refused' && last.fix) {
		await pause(c, last.message);
		return 'stop';
	}
	if (last.state === 'unreached' || last.state === 'unsure') {
		const tries = (c.tries || 0) + 1;
		// Not sure twice in a row: it stops rather than turn the whole list into "not sure".
		if (tries >= (last.state === 'unsure' ? 2 : MAX_TRIES)) await pause(c, `${last.message} Try again when ${a.gateway.name} works.`);
		else await wait(c, new Date(Date.now() + Math.min(2 ** (tries - 1), 15) * 60_000), `${last.message} It tries again in a few minutes.`, tries);
		return 'stop';
	}
	await carriesOn(c);
	return (await tooManyFailed(c, after.counts, 'save your money')) ? 'stop' : 'some';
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
			if (!mail) for (const x of await CampaignRecipient.find({ campaign: l.campaign, state: 'unsure', gatewayId: { $nin: ['', null] } }).limit(100).lean()) await confirmTaken(x);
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
