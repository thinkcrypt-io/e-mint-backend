import { Request, Response } from 'express';
import { promises as dns } from 'dns';
import { domainToASCII } from 'url';
import { probeMailboxCached } from './smtpProbe.js';

/**
 * POST /admin/api/tools/email-check { email } — the super admin's Email
 * checker. Three free checks, each reported on its own:
 *
 *  1. Email format — the address is shaped like one (dot-atom local part,
 *     a real hostname, length limits from RFC 5321).
 *  2. Domain resolution — the domain has A/AAAA records (it exists and
 *     points somewhere).
 *  3. Mail server configuration — the domain has MX records, i.e. it says
 *     where its mail goes. A "null MX" (RFC 7505) means it accepts no mail;
 *     no MX but an A/AAAA means senders fall back to that address.
 *
 *  4. Mailbox (SMTP) — only with `deep: true` (the Check button): asks the
 *     domain's mail server whether it would take mail for this address,
 *     without sending anything (smtpProbe.ts). Catch-all servers accept any
 *     address, so for them the answer is "can't tell".
 *
 * The verdict comes from the first three plus a definite mailbox answer; a
 * mailbox check that couldn't get an answer doesn't change it.
 */

type Status = 'pass' | 'warn' | 'fail' | 'skip' | 'error';

type Check = {
	key: 'format' | 'domain' | 'mx' | 'mailbox';
	label: string;
	status: Status;
	detail: string;
	ms?: number;
	records?: any;
};

const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL = /^(?!-)[A-Za-z0-9-]{1,63}(?<!-)$/;
const TLD = /^([A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/;

/** Why the address isn't shaped like one, or null if it is. `ascii` is the domain in punycode. */
const formatProblem = (email: string): { problem: string | null; local: string; ascii: string } => {
	const at = email.lastIndexOf('@');
	if (!email) return { problem: 'Type an email address.', local: '', ascii: '' };
	if (/\s/.test(email)) return { problem: 'It has a space in it.', local: '', ascii: '' };
	if (at < 0) return { problem: 'It has no @.', local: '', ascii: '' };
	if (email.indexOf('@') !== at) return { problem: 'It has more than one @.', local: '', ascii: '' };
	const local = email.slice(0, at);
	const domain = email.slice(at + 1);
	if (!local) return { problem: 'Nothing comes before the @.', local, ascii: '' };
	if (!domain) return { problem: 'Nothing comes after the @.', local, ascii: '' };
	if (local.length > 64) return { problem: 'The part before the @ is longer than 64 characters.', local, ascii: '' };
	if (!LOCAL.test(local))
		return {
			problem: /\.\.|^\.|\.$/.test(local)
				? 'The part before the @ starts or ends with a dot, or has two dots in a row.'
				: 'The part before the @ has a character addresses can’t use.',
			local,
			ascii: '',
		};
	// International domains (bücher.de) are checked and looked up as punycode.
	const ascii = domainToASCII(domain.toLowerCase());
	if (!ascii) return { problem: 'The domain isn’t a valid name.', local, ascii: '' };
	if (ascii.length > 253) return { problem: 'The domain is longer than 253 characters.', local, ascii };
	const labels = ascii.split('.');
	if (labels.length < 2) return { problem: 'The domain has no ending, like .com.', local, ascii };
	if (!labels.every(l => LABEL.test(l))) return { problem: 'The domain has an empty part, a bad character, or a part starting or ending with a hyphen.', local, ascii };
	if (!TLD.test(labels[labels.length - 1])) return { problem: 'The domain’s ending isn’t a real one.', local, ascii };
	if (email.length > 254) return { problem: 'The address is longer than 254 characters.', local, ascii };
	return { problem: null, local, ascii };
};

const resolver = () => {
	const r = new dns.Resolver({ timeout: 3000, tries: 2 });
	return r;
};

/** Records, or [] when the name has none of that type; NXDOMAIN and failures are told apart. */
const lookup = async <T>(fn: () => Promise<T[]>): Promise<{ records: T[]; code?: string }> => {
	try {
		return { records: await fn() };
	} catch (e: any) {
		return { records: [], code: e?.code || 'ERROR' };
	}
};

const NO_DATA = new Set(['ENODATA', 'ENOTFOUND']);

const timed = async <T>(fn: () => Promise<T>): Promise<[T, number]> => {
	const t = Date.now();
	const v = await fn();
	return [v, Date.now() - t];
};

const emailCheck = async (req: Request, res: Response): Promise<Response> => {
	const email = String(req.body?.email ?? '').trim();
	const deep = req.body?.deep === true;
	const MAILBOX = 'Mailbox (SMTP)';
	if (email.length > 320) return res.status(400).json({ message: 'That is too long to be an email address.' });

	const checks: Check[] = [];
	const { problem, ascii } = formatProblem(email);
	checks.push({
		key: 'format',
		label: 'Email format',
		status: problem ? 'fail' : 'pass',
		detail: problem || 'Shaped like an email address.',
	});

	if (problem) {
		checks.push({ key: 'domain', label: 'Domain resolution', status: 'skip', detail: 'Fix the format first.' });
		checks.push({ key: 'mx', label: 'Mail server configuration', status: 'skip', detail: 'Fix the format first.' });
		checks.push({ key: 'mailbox', label: MAILBOX, status: 'skip', detail: 'Fix the format first.' });
		return res.status(200).json({ email, domain: null, verdict: 'invalid', summary: problem, checks, checkedAt: new Date().toISOString() });
	}

	const r = resolver();
	const [[a, aaaa, mx], ms] = await timed(() =>
		Promise.all([
			lookup(() => r.resolve4(ascii)),
			lookup(() => r.resolve6(ascii)),
			lookup(() => r.resolveMx(ascii)),
		])
	);

	// ENOTFOUND on any lookup is NXDOMAIN: the name isn't registered at all.
	const nxdomain = [a, aaaa, mx].some(x => x.code === 'ENOTFOUND');
	const failed = (x: { code?: string }) => !!x.code && !NO_DATA.has(x.code);
	const hasAddress = a.records.length + aaaa.records.length > 0;

	// 2. Domain resolution
	let domainCheck: Check;
	if (hasAddress)
		domainCheck = {
			key: 'domain',
			label: 'Domain resolution',
			status: 'pass',
			detail: `Resolves to ${a.records.length + aaaa.records.length} address${a.records.length + aaaa.records.length === 1 ? '' : 'es'}.`,
		};
	else if (nxdomain) domainCheck = { key: 'domain', label: 'Domain resolution', status: 'fail', detail: 'The domain doesn’t exist.' };
	else if (failed(a) && failed(aaaa))
		domainCheck = { key: 'domain', label: 'Domain resolution', status: 'error', detail: `The lookup didn’t answer (${a.code}). Try again.` };
	else
		domainCheck = {
			key: 'domain',
			label: 'Domain resolution',
			status: 'warn',
			detail: 'The domain exists but has no A or AAAA record — common for mail-only domains.',
		};
	domainCheck.ms = ms;
	domainCheck.records = { a: a.records, aaaa: aaaa.records };
	checks.push(domainCheck);

	// 3. Mail server configuration
	const mxRecords = [...mx.records].sort((x, y) => x.priority - y.priority);
	const nullMx = mxRecords.length === 1 && (mxRecords[0].exchange === '' || mxRecords[0].exchange === '.');
	let mxCheck: Check;
	if (nullMx)
		mxCheck = { key: 'mx', label: 'Mail server configuration', status: 'fail', detail: 'The domain says it accepts no email (null MX).' };
	else if (mxRecords.length)
		mxCheck = {
			key: 'mx',
			label: 'Mail server configuration',
			status: 'pass',
			detail: `${mxRecords.length} mail server${mxRecords.length === 1 ? '' : 's'}; first choice ${mxRecords[0].exchange}.`,
		};
	else if (nxdomain) mxCheck = { key: 'mx', label: 'Mail server configuration', status: 'fail', detail: 'The domain doesn’t exist, so it has no mail servers.' };
	else if (failed(mx))
		mxCheck = { key: 'mx', label: 'Mail server configuration', status: 'error', detail: `The lookup didn’t answer (${mx.code}). Try again.` };
	else if (hasAddress)
		mxCheck = {
			key: 'mx',
			label: 'Mail server configuration',
			status: 'warn',
			detail: 'No MX records. Senders may fall back to the domain’s own address, but most real mail domains set MX.',
		};
	else mxCheck = { key: 'mx', label: 'Mail server configuration', status: 'fail', detail: 'No MX records and no address — mail has nowhere to go.' };
	mxCheck.ms = ms;
	mxCheck.records = nullMx ? [] : mxRecords;
	checks.push(mxCheck);

	// 4. Mailbox (SMTP) — the mail servers to ask: the MX hosts, or the domain itself when it has none.
	const hosts = mxCheck.status === 'pass' ? mxRecords.map(m => m.exchange) : mxCheck.status === 'warn' ? [ascii] : [];
	let mailboxCheck: Check;
	if (!hosts.length) mailboxCheck = { key: 'mailbox', label: MAILBOX, status: 'skip', detail: 'The domain has no mail server to ask.' };
	else if (!deep)
		mailboxCheck = { key: 'mailbox', label: MAILBOX, status: 'skip', detail: 'Press Check to ask the mail server — it takes a few seconds.' };
	else {
		const [probe, probeMs] = await timed(() => probeMailboxCached(email.slice(0, email.lastIndexOf('@') + 1) + ascii, ascii, hosts));
		const status: Status = probe.kind === 'exists' ? 'pass' : probe.kind === 'missing' ? 'fail' : probe.kind === 'catch-all' ? 'warn' : 'error';
		const detail =
			probe.kind === 'exists'
				? 'The mail server says this mailbox exists.'
				: probe.kind === 'missing'
					? 'The mail server says this mailbox doesn’t exist or is disabled.'
					: probe.kind === 'catch-all'
						? 'The server accepts any address at this domain (catch-all), so it can’t say whether this one is real.'
						: `No answer about the mailbox. ${probe.reply}`;
		mailboxCheck = {
			key: 'mailbox',
			label: MAILBOX,
			status,
			detail,
			ms: probe.cached ? undefined : probeMs,
			records: { host: probe.host, reply: probe.kind === 'unknown' ? undefined : probe.reply, cached: !!probe.cached },
		};
	}
	checks.push(mailboxCheck);

	// A mailbox check with no answer (port 25 blocked, greylisting) doesn't make the address risky.
	const statuses = checks.filter(c => !(c.key === 'mailbox' && c.status === 'error')).map(c => c.status);
	const verdict = statuses.includes('fail') ? 'invalid' : statuses.includes('warn') || statuses.includes('error') ? 'risky' : 'valid';
	const summary =
		verdict === 'valid'
			? mailboxCheck.status === 'pass'
				? 'The address is well formed and its mail server says the mailbox exists.'
				: 'The address is well formed and its domain accepts mail.'
			: verdict === 'invalid'
				? checks.find(c => c.status === 'fail')!.detail
				: checks.find(c => c.status === 'error' || c.status === 'warn')!.detail;

	return res.status(200).json({ email, domain: ascii, verdict, summary, checks, checkedAt: new Date().toISOString() });
};

export default emailCheck;
