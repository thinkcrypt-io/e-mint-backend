import { CampaignRecipient, MarketingCampaign, MarketingTemplate } from '../../models/tenancy/marketing.model.js';
import { TenancyError, isId } from '../tenancy.function.js';
import { notifyTenant, projectAudience, projectHrefFor } from '../tenantNotify.function.js';
import { dayKey, hourOn, hoursText, nextOpen, partsThisMonth, plural, settingsOf, settingsOn, text } from './common.js';
import { newCode } from './codes.js';
import { escapeRe, groupIds } from './contacts.js';
import { NO_MAIL, checkMailCampaign, readyToSend, showMail, testMailCampaign } from './email/campaign.js';
import { checkDoc } from './email/validate.js';
import { usableMail } from './mail.js';
import { skipRest } from './running.js';
import { balanceNow, channelsOf, connectionDoc, keysOf, sendTest, usableSms } from './setup.js';
import { gatewayOf } from './gateways/index.js';
import { showPhone } from './phone.js';
import { MAX_LINKS, MAX_PARTS, SAMPLE_CODE, compose, hasTags, linksIn, measure, tagsIn } from './sms.js';
import { firstPerson, isMail, personOf, reachCursor, whoOf } from './who.js';

/**
 * Campaigns up to the moment they start (docs/marketing/EMAIL_SMS.md E4, E5, E11, E18): a draft in four steps — Who,
 * Message (or Email), When, Check and send — then scheduled, moved, cancelled, paused. What only an email has is in
 * email/campaign.ts; engine.ts does the sending.
 *
 *   draft → scheduled → sending ⇄ paused → sent
 *     ↑________|  (cancel before it starts; "now" waits a minute for it)      sending/paused → stopped
 */

const HOUR = 60 * 60 * 1000;
export const UNDO_MS = () => (process.env.NODE_ENV !== 'production' && Number(process.env.SMS_UNDO_MS)) || 60_000;
/** Over this many people, the number has to be typed (E18). */
export const TYPE_OVER = 1000;
/** About what one batch takes, for "it ends at". */
const BATCH_SECONDS = 5;

/**
 * The blanks of the panel's ready-made messages (marketing/_lib/starters.ts), and any [20]: left in, a customer would
 * read "10% off at [shop name]". Other brackets are the writer's own ("[HINT] Sale today") and go out as they are.
 */
const BLANKS = new Set(['shop name', 'code', 'date', 'link', 'friday', '10 pm', 'what is new', 'দোকানের নাম', 'তারিখ', 'লিংক', 'শুক্রবার'].map(w => w.normalize('NFC')));
const blankIn = (text: string) =>
	(text.match(/\[[^\[\]\n]{1,40}\]/g) || []).find(b => {
		const word = b.slice(1, -1).trim().normalize('NFC');
		return BLANKS.has(word.toLowerCase()) || /^[\d০-৯]+$/.test(word);
	});
const RULES = { from: 9, to: 21, skipRecent: true, monthlyLimit: 0, stopWord: 'Stop' };
export const rulesOf = (s: any) => ({ ...RULES, ...(s?.rules || {}) });

/* ---------------------------------------------------------- reading */

export const campaignView = (c: any) => ({
	_id: String(c._id),
	channel: c.channel,
	name: c.name || '',
	status: c.status,
	everyone: !!c.everyone,
	groups: (c.groups || []).map(String),
	exclude: (c.exclude || []).map(String),
	text: c.text || '',
	...(isMail(c) && { subject: c.subject || '', preview: c.preview || '', rev: c.rev || 0, from: c.from || null }),
	at: c.at || null,
	skipRecent: c.skipRecent !== false,
	sendAt: c.sendAt || null,
	startedAt: c.startedAt || null,
	finishedAt: c.finishedAt || null,
	reason: c.reason || '',
	waiting: c.status === 'sending' && c.retryAt && new Date(c.retryAt).getTime() > Date.now() ? c.retryAt : null,
	counts: { people: 0, sent: 0, failed: 0, unsure: 0, skipped: 0, parts: 0, opened: 0, clicked: 0, clicks: 0, stopped: 0, ...(c.counts || {}) },
	estimate: c.estimate || null,
	price: c.price || 0,
	currency: c.currency || '',
	cost: Math.round((c.counts?.parts || 0) * (c.price || 0) * 100) / 100,
	askedBy: c.status === 'draft' ? c.askedBy || '' : '',
	createdByName: c.createdByName || '',
	scheduledBy: c.scheduledBy || '',
	createdAt: c.createdAt,
	updatedAt: c.updatedAt,
});

/** Without the email itself, which lists have no use for. */
export const LIGHT = { design: 0, brand: 0 };

/** One campaign, with the design of its email. */
export const oneCampaign = (c: any) => ({ ...campaignView(c), ...(isMail(c) && { design: c.design || null }) });

export const campaignOf = async (id: any): Promise<any> => {
	const c = isId(id) && (await MarketingCampaign.findById(id).lean());
	if (!c) throw new TenancyError(404, 'This campaign isn’t here any more.');
	return c;
};

/** GET /campaigns?status&channel&search&page&limit */
export const listCampaigns = async (q: any) => {
	const limit = Math.min(100, Math.max(1, Number(q?.limit) || 25));
	const page = Math.max(1, Number(q?.page) || 1);
	const search = text(q?.search, 80);
	const filter: any = { ...(['draft', 'scheduled', 'sending', 'paused', 'sent', 'stopped'].includes(q?.status) && { status: q.status }), ...(['sms', 'email'].includes(q?.channel) && { channel: q.channel }), ...(search && { name: { $regex: escapeRe(search), $options: 'i' } }) };
	const [rows, total] = await Promise.all([
		MarketingCampaign.find(filter, LIGHT)
			.sort({ createdAt: -1 })
			.skip((page - 1) * limit)
			.limit(limit)
			.lean(),
		MarketingCampaign.countDocuments(filter),
	]);
	return { doc: rows.map(campaignView), total, page, limit };
};

/* ------------------------------------------------- check and send */

/** `block`: the part of the email it's about. */
export type Problem = { step: 'who' | 'message' | 'when' | 'setup'; text: string; block?: string };

/** When it starts, and when the last one is out, sending only in the hours allowed. */
const finishAt = (start: Date, people: number, batch: number, hours: any, tz: string) => {
	let left = Math.ceil(people / Math.max(1, batch)) * BATCH_SECONDS * 1000;
	let at = nextOpen(start, hours, tz);
	for (let i = 0; i < 60; i++) {
		const close = hourOn(dayKey(at, tz), hours.to, tz).getTime();
		if (at.getTime() + left <= close) return new Date(at.getTime() + left);
		left -= Math.max(0, close - at.getTime());
		at = nextOpen(close, hours, tz);
	}
	return at;
};

/** Everything the last step shows. */
export const checkCampaign = async (c: any, project: any, at: Date | null = c.at) => {
	const check = isMail(c) ? await checkMailCampaign(c, project, at, UNDO_MS()) : await checkSms(c, at);
	return { ...check, typeNumber: check.who.reach > TYPE_OVER };
};

/** Who, how many SMS exactly, about what it costs, when it ends, and what's in the way. */
const checkSms = async (c: any, at: Date | null) => {
	const s = await settingsOf();
	const tz = s?.business?.timeZone || 'UTC';
	const rules = rulesOf(s);
	const conn = await connectionDoc();
	const gateway = gatewayOf(conn?.gateway);
	const problems: Problem[] = [];
	const notes: string[] = [];
	const body = String(c.text || '').trim();
	const links = linksIn(body);
	const wanted = at ? new Date(at) : new Date(Date.now() + UNDO_MS());
	const sendAt = nextOpen(wanted, rules, tz);
	const who = await whoOf(c, sendAt.getTime());

	if (!channelsOf(s).sms) problems.push({ step: 'setup', text: 'SMS isn’t turned on. Add it in Marketing settings.' });
	else if (!(await usableSms())) problems.push({ step: 'setup', text: 'Your SMS account needs a test SMS before it can send. Open Marketing settings.' });
	if (!c.everyone && !c.groups?.length) problems.push({ step: 'who', text: 'Choose who gets it.' });
	else if (!who.reach) problems.push({ step: 'who', text: who.total ? 'Nobody here can get an SMS right now.' : 'There’s nobody in these groups yet.' });
	if (!body) problems.push({ step: 'message', text: 'Write the message.' });
	if (links.length > MAX_LINKS) problems.push({ step: 'message', text: `A message can have ${MAX_LINKS} links.` });
	const blank = blankIn(body);
	if (blank) problems.push({ step: 'message', text: `${blank} is still in the message. Write your own words there.` });
	const brand = gateway && body && gateway.textProblem?.(keysOf(gateway, conn), body);
	if (brand) problems.push({ step: 'message', text: brand });
	const known = new Set(['name', 'firstName', 'phone', 'email', ...(s?.details || []).map((d: any) => d.key)]);
	const unknown = tagsIn(body).filter(t => !known.has(t));
	if (unknown.length) problems.push({ step: 'message', text: `Your contacts have no “${unknown[0]}”. Take it out, or pick a detail from the list.` });
	if (at && new Date(at).getTime() < Date.now() - 60_000) problems.push({ step: 'when', text: 'That time has passed. Pick another.' });

	// One message counted for everyone, or each person's own when it has their details in it.
	const size = (person: any) => measure(compose({ text: body, links, stopWord: rules.stopWord, code: SAMPLE_CODE, person })).parts;
	let parts = 0;
	let most = body ? size({ name: '' }) : 0;
	let over = 0;
	if (body && who.reach) {
		if (hasTags(body)) {
			most = 0;
			for await (const p of await reachCursor(c, sendAt.getTime())) {
				const n = size(personOf(p));
				most = Math.max(most, n);
				if (n > MAX_PARTS) over++;
				else parts += n;
			}
		} else if (most > MAX_PARTS) over = who.reach;
		else parts = most * who.reach;
	}
	if ((over && over === who.reach) || (!who.reach && most > MAX_PARTS)) problems.push({ step: 'message', text: `This is too long: it would be sent as ${most} SMS each, and the most is ${MAX_PARTS}.` });
	else if (over) notes.push(`${plural(over, 'person', 'people')} won’t get it: with their details in it, the message is over ${MAX_PARTS} SMS.`);

	const price = conn?.price || 0;
	const cost = Math.round(parts * price * 100) / 100;
	const balance = conn && gateway?.ready ? await balanceNow() : null;
	const enough = balance?.amount === null || balance?.amount === undefined || !cost ? null : balance.amount >= cost;
	const used = rules.monthlyLimit ? await partsThisMonth(tz) : 0;
	if (rules.monthlyLimit && parts && used + parts > rules.monthlyLimit)
		problems.push({ step: 'setup', text: `This goes over your limit of ${plural(rules.monthlyLimit, 'SMS', 'SMS')} a month: ${used.toLocaleString('en-US')} are used. Raise it in Marketing settings, or send to fewer people.` });
	return {
		who,
		sms: { parts, most, over, price, cost, currency: conn?.currency || '', balance: balance ? { amount: balance.amount, error: balance.error } : null, enough },
		when: {
			now: !at,
			sendAt,
			/** It was moved into the sending hours. */
			moved: sendAt.getTime() !== wanted.getTime(),
			hours: hoursText(rules),
			endsAt: finishAt(sendAt, who.reach, gateway?.batch || 100, rules, tz),
			timeZone: tz,
		},
		problems,
		notes,
	};
};

/* ----------------------------------------------------- the draft (E5) */

const fallbackName = (c: any) => {
	const words = String((isMail(c) ? c.subject : c.text) || '')
		.replace(/\{\{[^{}]*\}\}|https?:\/\/\S+/g, '')
		.replace(/\s+/g, ' ')
		.replace(/ ([,.!?।])/g, '$1')
		.trim();
	return words ? (words.length > 40 ? `${words.slice(0, 40).replace(/\s\S*$/, '')}…` : words) : isMail(c) ? 'Email campaign' : 'SMS campaign';
};

const patchOf = async (body: any, mail: boolean) => {
	const set: any = {};
	if (body?.name !== undefined) set.name = text(body.name, 120);
	if (mail) {
		if (body?.subject !== undefined) set.subject = text(body.subject, 200);
		if (body?.preview !== undefined) set.preview = text(body.preview, 200);
		if (body?.design !== undefined) set.design = checkDoc(body.design);
	} else if (body?.text !== undefined) {
		const t = String(body.text ?? '');
		if (t.length > 2000) throw new TenancyError(400, 'The message is too long.');
		set.text = t;
	}
	if (body?.everyone !== undefined) set.everyone = body.everyone === true;
	if (body?.groups !== undefined) set.groups = await groupIds(body.groups);
	if (body?.exclude !== undefined) set.exclude = await groupIds(body.exclude);
	if (body?.skipRecent !== undefined) set.skipRecent = body.skipRecent !== false;
	if (body?.at !== undefined) set.at = dateOf(body.at);
	return set;
};

const dateOf = (v: any): Date | null => {
	if (v === null || v === '') return null;
	const d = new Date(v);
	if (isNaN(d.getTime())) throw new TenancyError(400, 'Pick a date and a time.');
	if (d.getTime() > Date.now() + 366 * 24 * HOUR) throw new TenancyError(400, 'Pick a time in the next year.');
	return d;
};

/** POST /campaigns — { channel }: a new draft, or a copy of another (`copyOf`: the message and the people, no date). */
export const createCampaign = async (req: any, body: any) => {
	const s = await settingsOn();
	const from = body?.copyOf ? await campaignOf(body.copyOf) : null;
	const channel = from ? from.channel : body?.channel === 'email' ? 'email' : 'sms';
	if (!channelsOf(s)[channel as 'sms' | 'email']) throw new TenancyError(409, channel === 'email' ? 'This project doesn’t send emails. Add email in Marketing settings.' : 'This project doesn’t send SMS. Add SMS in Marketing settings.', 'channel_off');
	const set = await patchOf(body, channel === 'email');
	const c = await MarketingCampaign.create({
		skipRecent: rulesOf(s).skipRecent,
		...(from && {
			name: text(`${from.name} (copy)`, 120),
			text: from.text,
			...(isMail(from) && { subject: from.subject, preview: from.preview, ...(from.design && { design: from.design }) }),
			everyone: from.everyone,
			// Groups deleted since are left behind.
			groups: await alive(from.groups),
			exclude: await alive(from.exclude),
			skipRecent: from.skipRecent,
		}),
		...set,
		channel,
		...(channel === 'email' && { rev: 1, mailBy: req.user?.name || '' }),
		createdBy: req.user?._id,
		createdByName: req.user?.name || '',
	});
	return oneCampaign(c.toObject());
};

const alive = async (ids: any[]) => {
	const out = [];
	for (const id of ids || []) out.push(...(await groupIds([id]).catch(() => [])));
	return out;
};

/**
 * PUT /campaigns/:id — saves as they type. Only a draft changes. An email's subject, preview and design come with the
 * `rev` they were opened with: changed by someone else meanwhile, nothing is saved (as with saved emails).
 */
export const saveCampaign = async (req: any, id: any, body: any) => {
	const c = await campaignOf(id);
	if (c.status !== 'draft') throw new TenancyError(409, c.status === 'scheduled' ? 'It’s scheduled. Cancel the sending first, then change it.' : 'It has started, so it can’t change any more. Copy it to send a new one.', 'not_draft');
	const set = await patchOf(body, isMail(c));
	const mail = isMail(c) && ['subject', 'preview', 'design'].some(k => k in set);
	const rev = c.rev || 0;
	const same = !mail || Number(body?.rev) === rev;
	// What a manager was asked to send isn't this any more.
	const saved =
		same &&
		(await MarketingCampaign.findOneAndUpdate({ _id: c._id, status: 'draft', ...(mail && { rev }) }, { $set: { ...set, askedBy: '', ...(mail && { mailBy: req.user?.name || '' }) }, ...(mail && { $inc: { rev: 1 } }) }, { new: true }).lean());
	if (saved) return oneCampaign(saved);
	const now = await campaignOf(id);
	if (now.status !== 'draft') throw new TenancyError(409, 'It was scheduled meanwhile. Open it again.', 'not_draft');
	throw Object.assign(new TenancyError(409, `${now.mailBy || 'Someone'} changed this email while you had it open.`, 'changed'), { extra: { by: now.mailBy } });
};

export const deleteCampaign = async (id: any) => {
	const c = await campaignOf(id);
	if (c.status !== 'draft') throw new TenancyError(409, 'Only drafts can be deleted. A sent campaign is kept, so its links keep working.');
	await MarketingCampaign.deleteOne({ _id: c._id, status: 'draft' });
	return { ok: true };
};

/* --------------------------------------------------------- sending it */

/** POST /campaigns/:id/send — { at: null | date, people? }: checked once more, then scheduled. "Now" is a minute from now. */
export const sendCampaign = async (req: any, id: any, body: any) => {
	await settingsOn();
	const c = await campaignOf(id);
	if (c.status !== 'draft') throw new TenancyError(409, 'It’s already scheduled or sent.', 'not_draft');
	const at = body?.at === undefined ? c.at : dateOf(body.at);
	const check = await checkCampaign(c, req.project, at);
	if (check.problems.length) throw new TenancyError(409, check.problems[0].text, 'not_ready');
	if (check.typeNumber && Number(body?.people) !== check.who.reach) throw new TenancyError(409, `This goes to ${plural(check.who.reach, 'person', 'people')}. Type that number to send it.`, 'type_number');
	const sms = 'sms' in check ? check.sms : null;
	const own = sms ? { links: linksIn(c.text).map(url => ({ url })), price: sms.price, currency: sms.currency } : await readyToSend(c, req.project);
	const saved = await MarketingCampaign.findOneAndUpdate(
		{ _id: c._id, status: 'draft', updatedAt: c.updatedAt },
		{
			$set: {
				status: 'scheduled',
				name: c.name || fallbackName(c),
				at,
				sendAt: check.when.sendAt,
				retryAt: null,
				tries: 0,
				reason: '',
				listed: false,
				checked: false,
				...own,
				estimate: { people: check.who.reach, parts: sms?.parts || 0, cost: sms?.cost || 0, endsAt: check.when.endsAt },
				scheduledBy: req.user?.name || '',
				sender: req.user?._id,
				askedBy: '',
			},
		},
		{ new: true }
	).lean();
	if (!saved) throw new TenancyError(409, 'It was changed meanwhile. Look at it once more, then send it.', 'changed');
	return campaignView(saved);
};

const NOT_STARTED = { status: 'scheduled' };

/** POST /campaigns/:id/move — { at }: another time, until it starts. */
export const moveCampaign = async (id: any, body: any) => {
	const c = await campaignOf(id);
	const at = dateOf(body?.at);
	if (!at || at.getTime() < Date.now()) throw new TenancyError(400, 'Pick a time that hasn’t passed.');
	if (c.status === 'draft') return campaignView(await MarketingCampaign.findOneAndUpdate({ _id: c._id }, { $set: { at } }, { new: true }).lean());
	const s = await settingsOf();
	// Only SMS keep to the sending hours: an email waits quietly in the inbox.
	const sendAt = isMail(c) ? at : nextOpen(at, rulesOf(s), s?.business?.timeZone || 'UTC');
	const moved = await MarketingCampaign.findOneAndUpdate({ _id: c._id, ...NOT_STARTED }, { $set: { at, sendAt } }, { new: true }).lean();
	if (!moved) throw new TenancyError(409, 'It has started, so it can’t move any more.');
	return campaignView(moved);
};

/** POST /campaigns/:id/cancel — before it starts: a draft again (Undo). While it runs: no more go out. */
export const cancelCampaign = async (req: any, id: any) => {
	const c = await campaignOf(id);
	const back = await MarketingCampaign.findOneAndUpdate({ _id: c._id, startedAt: null, status: { $in: ['scheduled', 'paused'] } }, { $set: { status: 'draft', sendAt: null, estimate: null, reason: '' } }, { new: true }).lean();
	if (back) return campaignView(back);
	const stopped = await MarketingCampaign.findOneAndUpdate(
		{ _id: c._id, status: { $in: ['sending', 'paused'] } },
		{ $set: { status: 'stopped', finishedAt: new Date(), retryAt: null, reason: `${req.user?.name || 'Someone'} stopped it.` } },
		{ new: true }
	).lean();
	if (!stopped) throw new TenancyError(409, 'It isn’t waiting or sending any more.');
	await skipRest(c._id, 'The campaign was stopped');
	return campaignView(await campaignOf(id));
};

export const pauseCampaign = async (req: any, id: any) => {
	const c = await campaignOf(id);
	const p = await MarketingCampaign.findOneAndUpdate({ _id: c._id, status: { $in: ['scheduled', 'sending'] } }, { $set: { status: 'paused', reason: `${req.user?.name || 'Someone'} paused it.` } }, { new: true }).lean();
	if (!p) throw new TenancyError(409, 'It isn’t waiting or sending any more.');
	return campaignView(p);
};

export const resumeCampaign = async (id: any) => {
	await settingsOn();
	const c = await campaignOf(id);
	if (c.status !== 'paused') throw new TenancyError(409, 'It isn’t paused.');
	if (isMail(c)) {
		if (!(await usableMail(c.project))) throw new TenancyError(409, NO_MAIL, 'mail_not_ready');
	} else if (!(await usableSms())) throw new TenancyError(409, 'Your SMS account needs a test SMS first. Open Marketing settings.', 'sms_not_ready');
	// Not started and its time is still ahead: back to waiting. Otherwise it goes on now.
	const p = await MarketingCampaign.findOneAndUpdate({ _id: c._id, status: 'paused' }, { $set: { status: c.startedAt ? 'sending' : 'scheduled', reason: '', retryAt: null, tries: 0 } }, { new: true }).lean();
	if (!p) throw new TenancyError(409, 'It isn’t paused.');
	return campaignView(p);
};

/** GET /campaigns/:id/email */
export const showEmail = async (req: any, id: any) => showMail(await campaignOf(id), req.project);

/** POST /campaigns/:id/test — { to }: the message as it's saved, to one number or address, as the first person would get it. */
export const testCampaign = async (req: any, id: any, body: any) => {
	const c = await campaignOf(id);
	if (isMail(c)) return testMailCampaign(req, c, body);
	const s = await settingsOf();
	const message = String(c.text || '').trim();
	if (!message) throw new TenancyError(400, 'Write the message first.');
	let code = c.testCode;
	if (!code) {
		code = newCode();
		await MarketingCampaign.updateOne({ _id: c._id }, { $set: { testCode: code } }, { timestamps: false });
	}
	const person = await firstPerson(c);
	const sms = compose({ text: message, links: linksIn(message), stopWord: rulesOf(s).stopWord, code, person: person || { name: req.user?.name || '' } });
	if (measure(sms).parts > MAX_PARTS) throw new TenancyError(400, `This is too long: the most is ${MAX_PARTS} SMS.`);
	const r = await sendTest(req, body?.to, sms);
	if (!r.ok) throw new TenancyError(502, r.message, 'gateway');
	return { ok: true, message: `Sent to ${showPhone(r.phone)}. It should arrive in a minute.` };
};

/** POST /campaigns/:id/ask — someone who can't send asks those who can (E1f). */
export const askToSend = async (req: any, id: any) => {
	const c = await campaignOf(id);
	if (c.status !== 'draft') throw new TenancyError(409, 'It’s already scheduled or sent.');
	const check = await checkCampaign(c, req.project);
	if (check.problems.length) throw new TenancyError(409, check.problems[0].text, 'not_ready');
	const name = c.name || fallbackName(c);
	await MarketingCampaign.updateOne({ _id: c._id }, { $set: { askedBy: req.user?.name || 'Someone', askedAt: new Date(), name } }, { timestamps: false });
	const lists = await Promise.all(['marketing:send', 'manage-projects'].map(permission => projectAudience({ organization: req.project.organization, project: req.project, permission })));
	const people = [...new Map(lists.flat().map((u: any) => [String(u), u])).values()];
	const href = await projectHrefFor(req.project, `/marketing/campaigns/${c._id}`);
	await notifyTenant(
		people.map(recipient => ({
			recipient,
			organization: req.project.organization,
			project: req.project._id,
			actor: req.user?._id,
			actorName: req.user?.name,
			type: 'marketing',
			title: `${req.user?.name || 'Someone'} asks you to send “${name}”`,
			message: `${plural(check.who.reach, 'person', 'people')}, ${'sms' in check ? plural(check.sms.parts, 'SMS', 'SMS') : 'by email'}`,
			href,
		}))
	);
	return campaignView(await campaignOf(id));
};

/* ------------------------------------------------------- report (E17) */

export const campaignReport = async (id: any) => {
	const c = await campaignOf(id);
	const reasons = await CampaignRecipient.aggregate([{ $match: { campaign: c._id, state: { $in: ['failed', 'unsure', 'skipped'] } } }, { $group: { _id: { state: '$state', reason: '$reason' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 20 }]);
	return {
		...campaignView(c),
		links: (c.links || []).map((l: any) => ({ url: l.url, clicks: l.clicks || 0, people: l.people || 0 })),
		reasons: reasons.map((r: any) => ({ state: r._id.state, reason: r._id.reason || 'No reason given', people: r.n })),
	};
};

/** GET /campaigns/:id/people?state&page — who got it, and who didn't. */
export const campaignPeople = async (id: any, q: any) => {
	const c = await campaignOf(id);
	const limit = 25;
	const page = Math.max(1, Number(q?.page) || 1);
	const filter: any = { campaign: c._id };
	if (['pending', 'sending', 'sent', 'failed', 'unsure', 'skipped'].includes(q?.state)) filter.state = q.state;
	if (q?.state === 'clicked') filter.clickedAt = { $exists: true };
	if (q?.state === 'opened') filter.openedAt = { $exists: true };
	if (q?.state === 'stopped') filter.stoppedAt = { $exists: true };
	const [rows, total] = await Promise.all([
		CampaignRecipient.find(filter)
			.sort({ _id: 1 })
			.skip((page - 1) * limit)
			.limit(limit)
			.lean(),
		CampaignRecipient.countDocuments(filter),
	]);
	return {
		doc: rows.map((r: any) => ({ _id: String(r._id), contact: String(r.contact), name: r.name, ...(isMail(c) ? { email: r.to, opened: !!r.openedAt } : { phone: showPhone(r.to) }), state: r.state, reason: r.reason || '', at: r.sentAt || null, clicked: !!r.clickedAt, stopped: !!r.stoppedAt })),
		total,
		page,
		limit,
	};
};

/* ------------------------------------------------------ saved messages */

const templateView = (t: any) => ({ _id: String(t._id), name: t.name, text: t.text, updatedAt: t.updatedAt });

export const listTemplates = async () => ({ doc: (await MarketingTemplate.find({}).sort({ updatedAt: -1 }).limit(200).lean()).map(templateView) });

export const saveTemplate = async (id: string | null, body: any) => {
	const name = text(body?.name, 80);
	const message = String(body?.text ?? '').trim();
	if (!name) throw new TenancyError(400, 'Give the message a name.');
	if (!message) throw new TenancyError(400, 'Write the message.');
	if (message.length > 2000) throw new TenancyError(400, 'The message is too long.');
	if (id) {
		const t = isId(id) && (await MarketingTemplate.findOneAndUpdate({ _id: id }, { $set: { name, text: message } }, { new: true }).lean());
		if (!t) throw new TenancyError(404, 'This saved message isn’t here any more.');
		return templateView(t);
	}
	if ((await MarketingTemplate.countDocuments({})) >= 200) throw new TenancyError(400, 'A project can keep 200 saved messages.');
	return templateView((await MarketingTemplate.create({ name, text: message })).toObject());
};

export const deleteTemplate = async (id: any) => {
	if (isId(id)) await MarketingTemplate.deleteOne({ _id: id });
	return { ok: true };
};

/* -------------------------------------------------- calendar (ES-08) */

/** GET /calendar?from&to — what goes out in those days, and drafts with a date. */
export const calendar = async (q: any) => {
	const from = new Date(q?.from);
	const to = new Date(q?.to);
	if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from || to.getTime() - from.getTime() > 100 * 24 * HOUR) throw new TenancyError(400, 'Choose the days to show.');
	const range = { $gte: from, $lt: to };
	const rows: any[] = await MarketingCampaign.find({ $or: [{ sendAt: range, status: { $ne: 'draft' } }, { at: range, status: 'draft' }] }, LIGHT).sort({ sendAt: 1, at: 1 }).limit(500).lean();
	return { doc: rows.map(c => ({ _id: String(c._id), channel: c.channel, name: c.name || fallbackName(c), status: c.status, at: c.status === 'draft' ? c.at : c.sendAt, people: c.counts?.people || c.estimate?.people || 0 })) };
};
