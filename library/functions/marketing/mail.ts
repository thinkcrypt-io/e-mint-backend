import MailAccount from '../../models/tenancy/mailAccount.model.js';
import { MarketingSettings } from '../../models/tenancy/marketing.model.js';
import { fingerprint } from '../../../lib/crypto/secret.js';
import { grants } from '../tenantPermissions.function.js';
import { TenancyError, isId } from '../tenancy.function.js';
import { designMail } from '../mailDesign.function.js';
import { checkDomain } from '../mailDomain.function.js';
import { esc, loadAccountConfig, para, sendOrgMail } from '../mail.function.js';
import { limitsOf, providerOf } from '../mailProviders.function.js';
import { allowTest, settingsOf, text } from './common.js';

/**
 * The email side of setting Marketing up (docs/marketing/EMAIL_SMS.md E1b, E12, E13, ES-10): campaigns go out through one
 * of the project's own email accounts (Project → Email). Here: which one, how many it may send, a test to the person
 * setting it up, and whether its domain is ready for sending to many people.
 */

/** Until email campaigns can be written and sent (ES-13), set-up offers email only where this is switched on. */
export const emailReady = () => process.env.MARKETING_EMAIL === 'on';

/** Connecting an account, or changing one, is Project → Email's: who may do that. */
const mayConnect = (permissions: string[] = []) => grants(permissions, ['manage-projects', 'manage-email']);

type Config = NonNullable<Awaited<ReturnType<typeof loadAccountConfig>>>;
const hashOf = (c: Config) => fingerprint([c.host, c.port, c.username, c.fromAddress, c.password].join('|'));

const configOf = (project: any, account: any) => (account ? loadAccountConfig(project, account).catch(() => null) : null);

/** The account campaigns can go out through now — null when none is chosen, it's gone, or its test is out of date. */
export const usableMail = async (project: any) => {
	const s = await settingsOf();
	const cfg = await configOf(project, s?.mail?.account);
	if (!cfg || !s.mail.test?.ok || s.mail.test.hash !== hashOf(cfg)) return null;
	return { cfg, limits: limitsOf(cfg.doc) };
};

/** What set-up and Settings show of it; `accounts` are the ones to choose from. */
export const mailPart = async (req: any, s: any) => {
	const [cfg, rows] = await Promise.all([configOf(req.project._id, s?.mail?.account), MailAccount.find({ project: req.project._id }).sort({ isDefault: -1, createdAt: 1 }).lean()]);
	const test = s?.mail?.test;
	const accounts = (rows as any[]).map(a => ({ _id: String(a._id), name: a.name, email: a.email, fromName: a.fromName || '', provider: providerOf(a.host)?.name || a.host, bulk: !!providerOf(a.host)?.bulk, isDefault: !!a.isDefault, limits: limitsOf(a) }));
	const mine = cfg && accounts.find(a => a._id === cfg.accountId);
	return {
		mail: mine ? { ...mine, account: mine._id, tested: !!test?.ok && test.hash === hashOf(cfg!), test: test ? { ok: !!test.ok, message: test.message, at: test.at, to: test.to } : null } : null,
		accounts,
		mayConnect: mayConnect(req.permissions),
	};
};

const whole = (v: any, what: string) => {
	const n = v === '' || v === null || v === undefined ? 0 : Number(v);
	if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw new TenancyError(400, `${what} is a whole number, or empty for no limit.`);
	return n;
};

/** PUT /mail — { account, perHour?, perDay? }: the account, and how many emails it may send (null: back to the usual). */
export const saveMail = async (req: any, body: any) => {
	const doc: any = isId(body?.account) && (await MailAccount.findOne({ _id: body.account, project: req.project._id }).lean());
	if (!doc) throw new TenancyError(400, 'Choose the email account campaigns go out through.');
	if (body.perHour !== undefined || body.perDay !== undefined) {
		const usual = body.perHour === null && body.perDay === null;
		await MailAccount.updateOne({ _id: doc._id }, { $set: usual ? { perHour: null, perDay: null } : { perHour: whole(body.perHour, 'The limit an hour'), perDay: whole(body.perDay, 'The limit a day') } });
	}
	const s = await settingsOf();
	// Another account: the old one's test says nothing about it.
	await MarketingSettings.updateOne({}, { $set: { 'mail.account': doc._id, ...(String(s?.mail?.account || '') !== String(doc._id) && { 'mail.test': null }) } });
	return doc;
};

const ADDRESS = /^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[^\s@<>,;:"()]{2,}$/;
export const addressOf = (v: any) => {
	const to = text(v, 255).toLowerCase();
	if (!ADDRESS.test(to)) throw new TenancyError(400, 'Type your email address, like you@yourshop.com.');
	return to;
};

/** POST /mail/test — { to }: a real email through the account. Passing it with these details is what lets email be turned on. */
export const testMail = async (req: any, body: any, business: string) => {
	const s = await settingsOf();
	const cfg = await configOf(req.project._id, s?.mail?.account);
	if (!cfg) throw new TenancyError(409, 'Choose the email account campaigns go out through first.', 'mail_not_connected');
	const to = addressOf(body?.to);
	allowTest(String(req.project._id));
	const line = `This is a test from ${business}. Your campaigns will come from ${cfg.fromAddress}, like this one.`;
	const r = await sendOrgMail(
		{ to, subject: `Test email from ${business}`, text: line, html: await designMail(req.project, { brand: esc(cfg.fromName || business), heading: 'It works', body: para(esc(line)) }) },
		{ organization: req.project.organization, project: req.project._id, account: cfg.accountId, kind: 'test', sentBy: req.user?._id }
	).then(
		() => ({ ok: true, message: `Sent to ${to}. Look in your inbox, and in the spam folder if it isn’t there.` }),
		(e: any) => {
			if (!(e instanceof TenancyError)) throw e;
			return { ok: false, message: e.message };
		}
	);
	await MarketingSettings.updateOne({}, { $set: { 'mail.test': { ...r, at: new Date(), to, hash: r.ok ? hashOf(cfg) : '' } } });
	return r;
};

/** GET /mail/domain?account — the domain's records, for the account chosen or one being looked at. */
export const mailDomain = async (req: any) => {
	const id = isId(req.query?.account) ? req.query.account : (await settingsOf())?.mail?.account;
	const doc: any = id && (await MailAccount.findOne({ _id: id, project: req.project._id }, { email: 1, host: 1 }).lean());
	if (!doc) throw new TenancyError(404, 'Choose an email account first.');
	return checkDomain(doc.email, doc.host);
};
