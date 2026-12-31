import crypto from 'crypto';
import MailMessage from '../../models/tenancy/mailMessage.model.js';
import { MarketingContact, MarketingGroup, MarketingSettings } from '../../models/tenancy/marketing.model.js';
import { isBotAgent } from '../botDetect.function.js';
import { esc, para, sendOrgMail } from '../mail.function.js';
import { designMail } from '../mailDesign.function.js';
import { TenancyError, isId } from '../tenancy.function.js';
import { runInScope, runUnscoped } from '../tenantScope.function.js';
import { loadWidgets } from '../widgets.function.js';
import { newCode } from './codes.js';
import { count, settingsOf, text } from './common.js';
import { EMAIL, homeCountry } from './contacts.js';
import { linkFor } from './email/batch.js';
import { usableMail } from './mail.js';
import { countryOfPhone, phoneProblem, toPhone } from './phone.js';

/**
 * The Sign-up form (docs/marketing/EMAIL_SMS.md §20, ES-14): a widget on the customer's own website that fills Contacts.
 * Anyone can type anyone's address in it, so:
 *   - it never changes a person who's already a contact: they're only put in the form's group;
 *   - with "confirm by email" (the start setting) an address gets campaigns only after its owner pressed a button in an
 *     email. Someone who unsubscribed always has to; a number that stopped SMS stays stopped;
 *   - that email holds only the business's own words, never what was typed;
 *   - the answer is the same whether someone was on the list or not.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** How long the button in the email works. */
const CONFIRM_DAYS = 7;
/** The same address again: not sooner than this, and not more than this many in a day. */
const AGAIN_MS = 10 * MIN;
const AGAIN_A_DAY = 3;
/** New contacts an hour from one project's form: a campaign's rush fits, a script's doesn't. */
const NEW_AN_HOUR = 1000;
/** Emails an hour and a day where the account has no known limit. */
const MAILS = { hour: 300, day: 3000 };

const OFF = () => new TenancyError(404, 'Sign-ups aren’t open right now.', 'signup_off');
const BUSY = () => new TenancyError(429, 'A lot of people are signing up right now. Try again in an hour.', 'signup_busy');

/** What a person typed as their name: no addresses in it, it's shown to the business and used in messages. */
const nameOf = (v: any) => {
	const s = text(v, 80).replace(/\s+/g, ' ');
	return /https?:|www\.|[<>{}]|\.(com|net|org|ru|xyz|top)\b/i.test(s) ? '' : s;
};

/** The group the form puts people in, while it's there and filled by hand. */
const groupOf = async (id: any) => (isId(id) && (await MarketingGroup.exists({ _id: id, kind: 'hand' })) ? id : null);

const newConsent = (yes: boolean) => ({ can: yes ? 'yes' : 'none', at: new Date(), how: 'form' });

/** Half of what the account may send, so a rush of sign-ups leaves room for order emails. */
const roomForMail = async (project: any, account: any, limits: { perHour: number; perDay: number }) => {
	const sent = (ms: number) => MailMessage.countDocuments({ organization: project.organization, account, kind: 'signup', createdAt: { $gt: new Date(Date.now() - ms) } });
	const half = (n: number, otherwise: number) => (n ? Math.max(1, Math.floor(n / 2)) : otherwise);
	const [hour, day] = await Promise.all([sent(HOUR), sent(DAY)]);
	return hour < half(limits.perHour, MAILS.hour) && day < half(limits.perDay, MAILS.day);
};

type Ask = { contact: any; email: string; name: string; group: any };

/** Emails the button, unless the same address was just sent one. After the answer has gone out. */
const askToConfirm = async (project: any, a: Ask, words: Record<string, string>, account: string, business: string) => {
	const now = Date.now();
	const was = a.contact.asked;
	const open = was?.email === a.email && !was.done && now - new Date(was.at).getTime() < CONFIRM_DAYS * DAY;
	const today = was && now - new Date(was.from).getTime() < DAY;
	if (today && (now - new Date(was.at).getTime() < AGAIN_MS || was.n >= AGAIN_A_DAY)) return;
	const asked = { code: open ? was.code : newCode(CONFIRM_LENGTH), email: a.email, name: a.name, group: a.group || null, at: new Date(now), from: today ? was.from : new Date(now), n: today ? was.n + 1 : 1 };
	// Two at once: one of them sends.
	const mine = await MarketingContact.updateOne({ _id: a.contact._id, 'asked.at': was?.at ?? { $exists: false } }, { $set: { asked } }, { timestamps: false });
	if (!mine.modifiedCount) return;
	const link = linkFor(asked.code);
	const say = (s: string) => s.replace(/\{business\}/g, business);
	const why = `You get this because this address was typed in a form on ${business}’s website. If it wasn’t you, do nothing: you won’t be emailed again.`;
	await sendOrgMail(
		{
			to: a.email,
			subject: say(words.confirmSubject),
			text: `${say(words.confirmText)}\n\n${words.confirmButton}: ${link}\n\n${why}`,
			html: await designMail(project, { brand: esc(business), heading: esc(say(words.confirmSubject)), body: para(esc(say(words.confirmText))) + para(`<span style="font-size:12px;opacity:.75">${esc(why)}</span>`), button: { href: link, text: esc(words.confirmButton) } }),
		},
		{ organization: project.organization, project: project._id, account, kind: 'signup' }
	).catch(() => undefined); // On the project's Email page, with the reason.
};

/** POST /marketing/signup — { email, phone, name, agreed?, extra?, took? }. In the project's scope. */
export const signUp = async (req: any) => {
	const project = req.project;
	const body = req.body || {};
	const [{ widgets }, s] = await Promise.all([loadWidgets(project), settingsOf()]);
	const w = widgets.signup;
	if (!w?.enabled || s?.status !== 'on') throw OFF();
	const { ask, confirm, tickBox } = w.options;

	const wants = { email: ask !== 'phone', phone: ask !== 'email' };
	const typedMail = wants.email ? text(body.email, 300).toLowerCase() : '';
	const typedPhone = wants.phone ? text(body.phone, 40) : '';
	if (!typedMail && !typedPhone) throw new TenancyError(400, ask === 'both' ? 'Type your email address or your phone number.' : wants.email ? 'Type your email address.' : 'Type your phone number.', wants.email ? 'email' : 'phone');
	if (typedMail && (!EMAIL.test(typedMail) || typedMail.length > 255)) throw new TenancyError(400, 'That isn’t a valid email address. Type it like name@example.com.', 'email');
	const home = await homeCountry();
	const phone = typedPhone ? toPhone(typedPhone, home) : null;
	if (typedPhone && !phone) throw new TenancyError(400, `${phoneProblem(typedPhone)}. Type it like 01712 345678.`, 'phone');
	if (tickBox && body.agreed !== true) throw new TenancyError(400, 'Tick the box to say you agree.', 'agreed');

	const mail = s.channels?.email ? await usableMail(project._id) : null;
	const answer = { ok: true, confirm: !!typedMail && !!confirm && !!mail };
	// A box people don't see, or a form sent faster than anyone types: a script. It's told nothing.
	if (text(body.extra, 10) || (typeof body.took === 'number' && body.took >= 0 && body.took < 700) || isBotAgent(req.get?.('user-agent') || '')) return answer;

	const tz = s.business?.timeZone || 'UTC';
	const business = s.business?.name || project.name;
	if (mail && typedMail && !(await roomForMail(project, mail.cfg.accountId, mail.limits))) throw BUSY();
	const name = nameOf(body.name);
	const group = await groupOf(w.options.group);
	const waits = !!confirm && !!s.channels?.email;

	const put = async () => {
		const found: any[] = await MarketingContact.find({ $or: [...(typedMail ? [{ email: typedMail }] : []), ...(phone ? [{ phone }] : [])] }).lean();
		const byMail = typedMail ? found.find(c => c.email === typedMail) : null;
		const byPhone = phone ? found.find(c => c.phone === phone) : null;
		// Nobody knows them: one person. One of the two is someone's already: the other is a contact of its own, never written on theirs.
		const fresh = [...(typedMail && !byMail ? [{ email: typedMail, ...(phone && !byPhone && { phone }) }] : []), ...(phone && !byPhone && (!typedMail || byMail) ? [{ phone }] : [])] as { email?: string; phone?: string }[];
		if (fresh.length && (await MarketingContact.countDocuments({ 'source.how': 'form', createdAt: { $gt: new Date(Date.now() - HOUR) } })) >= NEW_AN_HOUR) throw BUSY();
		const added = await Promise.all(
			fresh.map(async f =>
				(
					await MarketingContact.create({
						...f,
						name,
						country: f.phone ? await countryOfPhone(f.phone, home) : '',
						groups: group ? [group] : [],
						sms: newConsent(!!f.phone),
						mail: newConsent(!!f.email && !waits),
						source: { how: 'form' },
					})
				).toObject()
			)
		);
		if (added.length) await count(tz, { added: added.length });
		for (const c of new Set([byMail, byPhone].filter(Boolean))) {
			const set: any = {};
			if (c === byPhone && c.sms?.can === 'none') set.sms = newConsent(true);
			if (c === byMail && c.mail?.can === 'none' && !waits) set.mail = newConsent(true);
			// Hidden since they stopped: only confirming brings them back.
			if (c.deleted) continue;
			if (Object.keys(set).length || group) await MarketingContact.updateOne({ _id: c._id }, { ...(Object.keys(set).length && { $set: set }), ...(group && { $addToSet: { groups: group } }) });
		}
		return byMail || added.find((c: any) => c.email) || null;
	};
	// The same person twice at once: the second time they're there.
	const person: any = await put().catch((e: any) => (e?.code === 11000 ? put() : Promise.reject(e)));
	const can = person?.mail?.can;
	if (mail && person && (person.deleted || ['off', 'bounced'].includes(can) || (can === 'none' && waits)))
		void runInScope({ organization: project.organization, project: project._id }, () => askToConfirm(project, { contact: person, email: typedMail, name, group }, w.texts, mail.cfg.accountId!, business)).catch((e: any) =>
			console.error('signup email:', e?.message)
		);
	return answer;
};

/* ------------------------------------------- the button in the email */

const CONFIRM_LENGTH = 24;
export const CONFIRM_CODE = /^[a-hj-km-np-z2-9]{24}$/;

export type Asked = { scope: any; contact: any; done: boolean; business: string; address: string };

/** Who a confirm link is for: null when it's wrong, old, or the contact has another address now. */
export const askedBy = async (raw: string): Promise<Asked | null> => {
	const code = String(raw || '').toLowerCase();
	if (!CONFIRM_CODE.test(code)) return null;
	const contact: any = await runUnscoped(() => MarketingContact.findOne({ 'asked.code': code }).lean() as any);
	if (!contact || contact.email !== contact.asked.email) return null;
	const done = !!contact.asked.done;
	// Pressed before: it says so while that's still how it is.
	if (done ? contact.mail?.can !== 'yes' : Date.now() - new Date(contact.asked.at).getTime() > CONFIRM_DAYS * DAY) return null;
	const scope = { organization: contact.organization, project: contact.project };
	const s: any = await runInScope(scope, () => MarketingSettings.findOne({}, { business: 1 }).lean());
	return { scope, contact, done, business: s?.business?.name || 'This business', address: s?.business?.address || '' };
};

export const confirmSignUp = (a: Asked) =>
	runInScope(a.scope, async () => {
		if (a.done) return;
		const { asked, name } = a.contact;
		const group = await groupOf(asked.group);
		await MarketingContact.updateOne(
			{ _id: a.contact._id, 'asked.code': asked.code, 'asked.done': { $exists: false } },
			{
				$set: { mail: { can: 'yes', at: new Date(), how: 'confirm' }, 'asked.done': new Date(), ...(!name && asked.name && { name: asked.name }) },
				$unset: { deleted: 1 },
				...(group && { $addToSet: { groups: group } }),
			}
		);
	});

/** A form being switched on, or its group changed (widgets.function saveWidgets). In any scope. */
export const checkSignUp = (project: any, w: any, on: boolean) =>
	runInScope({ organization: project.organization, project: project._id }, async () => {
		if (on && (await settingsOf())?.status !== 'on') throw new TenancyError(400, 'Turn Marketing on first: the people who sign up become its contacts.', 'marketing_not_on');
		if (w.options.group && !(await groupOf(w.options.group))) throw new TenancyError(400, 'That group fills itself or is gone. Choose a group you fill by hand.', 'group');
	});
