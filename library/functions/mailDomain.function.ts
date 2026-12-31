import fs from 'fs';
import dns from 'dns/promises';
import { isPersonal, providerOf } from './mailProviders.function.js';

/**
 * "Is this address ready for bulk email?" (docs/marketing/EMAIL_SMS.md §9, ES-10). Gmail, Yahoo and Outlook ask anyone
 * sending to many people for three records on their domain: SPF (which servers may send for it), DKIM (a signature on
 * each email) and DMARC (what to do with a fake one). This looks each one up and gives the exact line to add.
 *
 * A DKIM key sits under a name the provider picks, and some let people pick their own. Only where the name can't be
 * another is a missing key "add it"; elsewhere it's "we couldn't find it, look there".
 */

export type DomainItem = {
	key: 'address' | 'spf' | 'dkim' | 'dmarc' | 'mx';
	/** good; fix: add or change something; look: we can't tell, or worth knowing. */
	state: 'good' | 'fix' | 'look';
	title: string;
	text: string;
	record?: { type: 'TXT'; name: string; value: string };
};
export type DomainCheck = { domain: string; provider: string; ready: boolean; summary: string; items: DomainItem[]; at: Date };

type Answer = { rows: string[]; failed: boolean };

/** Tests answer from a file ({ "TXT example.com": ["v=spf1 …"] }), never on production. */
const stub = () => (process.env.NODE_ENV !== 'production' && process.env.MAIL_DNS_STUB ? JSON.parse(fs.readFileSync(process.env.MAIL_DNS_STUB, 'utf8')) : null);

const asker = () => {
	const fake = stub();
	const r = new dns.Resolver({ timeout: 3000, tries: 2 });
	return async (type: 'TXT' | 'MX', name: string): Promise<Answer> => {
		if (fake) {
			const v = fake[`${type} ${name}`];
			return v === 'FAIL' ? { rows: [], failed: true } : { rows: v || [], failed: false };
		}
		try {
			if (type === 'MX') return { rows: (await r.resolveMx(name)).map(m => m.exchange).filter(x => x && x !== '.'), failed: false };
			return { rows: (await r.resolveTxt(name)).map(parts => parts.join('')), failed: false };
		} catch (e: any) {
			return { rows: [], failed: !['ENODATA', 'ENOTFOUND'].includes(e?.code) };
		}
	};
};
type Ask = ReturnType<typeof asker>;

const spfOf = (rows: string[]) => rows.filter(t => /^v=spf1(\s|$)/i.test(t.trim())).map(t => t.trim());

/** Whether an SPF record lets a provider send, following what it includes (10 lookups is all receivers do). */
const allows = async (ask: Ask, record: string, wanted: string): Promise<boolean> => {
	const seen = new Set<string>();
	let queue = [record];
	while (queue.length && seen.size < 10) {
		const names = queue.flatMap(t => [...t.matchAll(/(?:include:|redirect=)([^\s]+)/gi)].map(m => m[1].toLowerCase().replace(/\.$/, '')));
		if (names.includes(wanted)) return true;
		const next = [...new Set(names)].filter(n => !seen.has(n) && !n.includes('%')).slice(0, 10 - seen.size);
		next.forEach(n => seen.add(n));
		queue = (await Promise.all(next.map(n => ask('TXT', n)))).flatMap(a => spfOf(a.rows));
	}
	return false;
};

const spfItem = async (ask: Ask, domain: string, host: string): Promise<DomainItem> => {
	const p = providerOf(host);
	const title = 'Allowed to send (SPF)';
	if (p?.bulk) return { key: 'spf', state: 'good', title, text: `${p.name} takes care of this one with an address of its own. Signing (below) is what counts.` };
	const { rows, failed } = await ask('TXT', domain);
	if (failed) return { key: 'spf', state: 'look', title, text: 'The lookup didn’t answer. Check again in a minute.' };
	const found = spfOf(rows);
	const name = '@';
	if (found.length > 1) return { key: 'spf', state: 'fix', title, text: `${domain} has ${found.length} SPF records, and mail services ignore them all when there’s more than one. Keep one, with everything in it.` };
	if (!found.length)
		return p?.spf
			? { key: 'spf', state: 'fix', title, text: `${domain} doesn’t say who may send its email. Add this record.`, record: { type: 'TXT', name, value: `v=spf1 include:${p.spf} ~all` } }
			: { key: 'spf', state: 'fix', title, text: `${domain} doesn’t say who may send its email. Your email provider’s help pages have the SPF record to add.` };
	if (!p?.spf) return { key: 'spf', state: 'good', title, text: `${domain} says who may send its email. Check that ${p?.name || host} is in it.` };
	if (await allows(ask, found[0], p.spf)) return { key: 'spf', state: 'good', title, text: `${p.name} may send for ${domain}.` };
	// Put in before the last word (~all, -all); without one, at the end.
	const value = /\s[~\-?+]?all\s*$/i.test(found[0]) ? found[0].replace(/\s([~\-?+]?all)\s*$/i, ` include:${p.spf} $1`) : `${found[0]} include:${p.spf} ~all`;
	return { key: 'spf', state: 'fix', title, text: `The SPF record of ${domain} doesn’t mention ${p.name}. Change it to this one (don’t add a second).`, record: { type: 'TXT', name, value } };
};

/** Names other providers use, tried when we don't know this one's. */
const COMMON = ['default', 'dkim', 'mail', 'k1', 's1', 'selector1', 'google', 'smtp', 'mta', 'mx'];

const dkimItem = async (ask: Ask, domain: string, host: string): Promise<DomainItem> => {
	const p = providerOf(host);
	const title = 'Signed (DKIM)';
	const names = p?.dkim || COMMON;
	const answers = await Promise.all(names.map(n => ask('TXT', `${n}._domainkey.${domain}`)));
	const keys = answers.flatMap(a => a.rows).filter(t => /(^|;)\s*p=/i.test(t));
	const on = keys.some(t => /(^|;)\s*p=\s*[A-Za-z0-9+/]/i.test(t));
	const where = p ? `${p.name}’s settings` : 'your email provider’s settings';
	if (on && p?.dkim) return { key: 'dkim', state: 'good', title, text: `${p.name} signs your emails, so they can’t be faked on the way.` };
	if (on) return { key: 'dkim', state: 'look', title, text: `${domain} has a signing key. Check in ${where} that it’s switched on for this address.` };
	if (answers.some(a => a.failed)) return { key: 'dkim', state: 'look', title, text: 'The lookup didn’t answer. Check again in a minute.' };
	if (p?.dkimSure) return { key: 'dkim', state: 'fix', title, text: `${p.name} isn’t signing your emails yet. Open ${where}, find DKIM (or “domain authentication”) and add the record it shows to ${domain}.` };
	return { key: 'dkim', state: 'look', title, text: `We didn’t find a signing key, but it can be under a name we don’t know. Look for DKIM (or “domain authentication”) in ${where}; it should say it’s on.` };
};

const dmarcItem = async (ask: Ask, domain: string): Promise<DomainItem> => {
	const title = 'A rule for fakes (DMARC)';
	// news.shop.com goes by shop.com's rule when it has none of its own.
	let failed = false;
	for (let d = domain; d.includes('.'); d = d.slice(d.indexOf('.') + 1)) {
		const a = await ask('TXT', `_dmarc.${d}`);
		failed = failed || a.failed;
		if (a.rows.some(t => /^v=DMARC1\s*(;|$)/i.test(t.trim()))) return { key: 'dmarc', state: 'good', title, text: `${d} says what to do with emails that pretend to be from it.` };
	}
	if (failed) return { key: 'dmarc', state: 'look', title, text: 'The lookup didn’t answer. Check again in a minute.' };
	return { key: 'dmarc', state: 'fix', title, text: 'Gmail and Yahoo ask for this from anyone sending to many people. Add this record; it changes nothing about the email you send today.', record: { type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none;' } };
};

const mxItem = async (ask: Ask, domain: string): Promise<DomainItem | null> => {
	const { rows, failed } = await ask('MX', domain);
	if (failed || rows.length) return null;
	return { key: 'mx', state: 'look', title: 'Can get replies', text: `${domain} has no mailbox, so answers to your emails come back undelivered.` };
};

export const checkDomain = async (email: string, host: string): Promise<DomainCheck> => {
	const domain = String(email).split('@')[1]?.toLowerCase() || '';
	const p = providerOf(host);
	const base = { domain, provider: p?.name || host, at: new Date() };
	if (isPersonal(domain))
		return {
			...base,
			ready: false,
			summary: `@${domain} is a personal address`,
			items: [
				{
					key: 'address',
					state: 'fix',
					title: 'A business address',
					text: `${email} is made for one person: it can send to a few hundred people a day, and offers from it often land in spam.${p?.bulk ? ` Gmail and Yahoo refuse @${domain} emails that ${p.name} sends.` : ''} Use an address on your own domain, like hello@yourshop.com.`,
				},
			],
		};
	const ask = asker();
	const [spf, dkim, dmarc, mx] = await Promise.all([spfItem(ask, domain, host), dkimItem(ask, domain, host), dmarcItem(ask, domain), mxItem(ask, domain)]);
	const items = [spf, dkim, dmarc, ...(mx ? [mx] : [])];
	const fixes = items.filter(i => i.state === 'fix').length;
	return {
		...base,
		ready: !fixes,
		summary: fixes ? `${fixes === 1 ? 'One thing' : `${fixes} things`} to fix on ${domain}` : items.some(i => i.state === 'look') ? `Nothing to fix that we can see on ${domain}` : `${domain} is ready`,
		items,
	};
};
