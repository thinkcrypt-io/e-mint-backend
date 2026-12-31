/**
 * What we know of the servers projects send email through (docs/marketing/EMAIL_SMS.md E12, E13, ES-10): how many emails
 * they take, and where their domain records live. The limits are what a new account starts with; the owner changes them
 * (plans differ, and providers change them without notice). Read 2026-12-31 from the providers' own help pages: Google
 * Workspace 2,000 a day, Microsoft 365 10,000 a day and 30 a minute, Private Email 500 an hour, Hostinger 1,000 a day on
 * its smallest plan. Zoho doesn't publish one, so it starts low. A bulk service's limit is the plan bought there.
 */

export type MailProvider = {
	id: string;
	name: string;
	/** The end of its server's name. */
	hosts: string[];
	/** A service made for sending to many people. */
	bulk?: boolean;
	/** 0: none we know of. */
	perHour: number;
	perDay: number;
	/** What the domain's SPF record includes for it. Bulk services put theirs on an address of their own, so none. */
	spf?: string;
	/** The names its DKIM key is usually under. */
	dkim?: string[];
	/** …always: nobody can choose another, so not finding one means there's none. */
	dkimSure?: boolean;
};

export const MAIL_PROVIDERS: MailProvider[] = [
	{ id: 'gmail', name: 'Google', hosts: ['smtp.gmail.com', 'smtp-relay.gmail.com'], perHour: 0, perDay: 2000, spf: '_spf.google.com', dkim: ['google'] },
	{ id: 'outlook', name: 'Microsoft 365', hosts: ['smtp.office365.com', 'smtp-mail.outlook.com'], perHour: 1000, perDay: 10000, spf: 'spf.protection.outlook.com', dkim: ['selector1', 'selector2'], dkimSure: true },
	{ id: 'zoho', name: 'Zoho Mail', hosts: ['smtp.zoho.com', 'smtppro.zoho.com', 'smtp.zoho.eu', 'smtppro.zoho.eu', 'smtp.zoho.in', 'smtppro.zoho.in'], perHour: 50, perDay: 200, dkim: ['zoho', 'zmail'] },
	{ id: 'privateemail', name: 'Namecheap Private Email', hosts: ['mail.privateemail.com'], perHour: 500, perDay: 0, spf: 'spf.privateemail.com', dkim: ['default'] },
	{ id: 'hostinger', name: 'Hostinger', hosts: ['smtp.hostinger.com'], perHour: 200, perDay: 1000, spf: '_spf.mail.hostinger.com', dkim: ['hostingermail-a', 'hostingermail-b', 'hostingermail-c'], dkimSure: true },
	{ id: 'ses', name: 'Amazon SES', hosts: ['.amazonaws.com'], bulk: true, perHour: 5000, perDay: 0 },
	{ id: 'brevo', name: 'Brevo', hosts: ['smtp-relay.brevo.com', 'smtp-relay.sendinblue.com'], bulk: true, perHour: 1000, perDay: 0, dkim: ['brevo1', 'brevo2', 'mail'] },
	{ id: 'sendgrid', name: 'SendGrid', hosts: ['smtp.sendgrid.net'], bulk: true, perHour: 5000, perDay: 0, dkim: ['s1', 's2'] },
	{ id: 'mailgun', name: 'Mailgun', hosts: ['smtp.mailgun.org', 'smtp.eu.mailgun.org'], bulk: true, perHour: 5000, perDay: 0 },
	{ id: 'resend', name: 'Resend', hosts: ['smtp.resend.com'], bulk: true, perHour: 5000, perDay: 0, dkim: ['resend'], dkimSure: true },
];

export const providerOf = (host = ''): MailProvider | null => MAIL_PROVIDERS.find(p => p.hosts.some(h => (h.startsWith('.') ? host.endsWith(h) : host === h))) || null;

/** Addresses anyone can open for free: their owner can't set the domain's records, and they're made for one person. */
const PERSONAL = /^(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|me|mac|aol|gmx|proton|protonmail|pm|zohomail|mail|yandex)\.[a-z.]{2,6}$/;
export const isPersonal = (domain = '') => PERSONAL.test(domain.toLowerCase());

/** A server we don't know: a careful start. */
const UNKNOWN = { perHour: 100, perDay: 0 };

/** The most an account sends: what its owner set, else what its provider takes. 0 = no limit of that kind. */
export const limitsOf = (a: { host?: string; email?: string; perHour?: number | null; perDay?: number | null }) => {
	const p = providerOf(a.host);
	const usual = isPersonal(String(a.email || '').split('@')[1]) ? { perHour: 50, perDay: 400 } : p ? { perHour: p.perHour, perDay: p.perDay } : UNKNOWN;
	const own = a.perHour != null || a.perDay != null;
	return { perHour: own ? a.perHour || 0 : usual.perHour, perDay: own ? a.perDay || 0 : usual.perDay, own, usual };
};
