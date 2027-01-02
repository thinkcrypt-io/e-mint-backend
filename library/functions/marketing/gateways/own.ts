import crypto from 'crypto';
import { countryByCode } from '../../countries.function.js';
import { TenancyError } from '../../tenancy.function.js';
import { measure } from '../sms.js';
import { PRIVATE } from '../../webExtract/fetch.js';
import { addressProblem, ask, type Answered, type Asked } from './ownHttp.js';
import type { Conn, SendResult, SmsGateway, SmsMessage } from './types.js';

/**
 * Any SMS company (docs/marketing/EMAIL_SMS.md §8, §22, ES-16): the owner fills in its request, one per person, as on
 * the company's API page: the address, and its fields — which one is the number, which the message, which a key. What a
 * "yes" looks like is learned from the test: they say the SMS arrived, and pick the part of the answer that shows it.
 * A project can have a few; each is an account whose gateway is `own-<id>`.
 */

export const OWN = 'own';
export const isOwn = (id: any) => /^own(-[0-9a-f]{8})?$/.test(String(id || ''));
export const MAX_OWN = 5;
export const newOwnId = () => `${OWN}-${crypto.randomBytes(4).toString('hex')}`;

/**
 * What goes in a field: the person's number; the message; the sender (always the same); a key (sealed, never shown
 * again); always the same; `letters`, one value for English and another for a message in other letters, as Bangla; `id`,
 * a new one each time.
 */
export const ROLES = ['to', 'text', 'sender', 'key', 'fixed', 'letters', 'id'] as const;
export type Role = (typeof ROLES)[number];
export type Part = { id: string; in: 'query' | 'body' | 'header'; name: string; role: Role; value: string; /** `letters`: for a message in other letters. */ other?: string; /** In JSON, written without quotes: 5, true. */ raw?: boolean };
/** How numbers are written: +8801712345678, 8801712345678, 01712345678 or 1712345678. */
export const NUMBERS = ['plus', 'plain', 'local', 'bare'] as const;
/** What shows a yes: a value in a JSON answer, one that's there at all, words in any other answer, or an empty one. */
export type Yes = { path: string; is: string } | { path: string; has: true } | { text: string; start?: boolean } | { empty: true };
export type Own = { name: string; method: 'GET' | 'POST'; url: string; body: 'form' | 'json'; numbers: (typeof NUMBERS)[number]; parts: Part[]; yes?: Yes | null };

/* -------------------------------------------------------- the request */

/** The country's own way: without its code, which countries this account sends to tell. */
const numberFor = (to: string, how: Own['numbers'], countries: string[]) => {
	if (how === 'plus') return to;
	if (how === 'plain') return to.slice(1);
	const dial = countries
		.map(c => countryByCode(c)?.dialCode || '')
		.filter(d => d && to.startsWith(d))
		.sort((a, b) => b.length - a.length)[0];
	return dial ? `${how === 'local' ? '0' : ''}${to.slice(dial.length)}` : to.slice(1);
};

/** data.messages[0].to, recipients[] → its steps. */
const stepsOf = (name: string): (string | number)[] => {
	const out: (string | number)[] = [];
	for (const bit of name.split('.')) {
		const m = /^([^[\]]*)((?:\[\d{0,2}\])*)$/.exec(bit);
		if (!m || (!m[1] && !m[2])) throw new TenancyError(400, `“${name}” isn’t a field name Mint can write. Copy it from the example on your SMS company’s page.`);
		if (m[1]) out.push(m[1]);
		for (const i of m[2].matchAll(/\[(\d*)\]/g)) out.push(Number(i[1] || 0));
	}
	if (out.some(s => s === '__proto__' || s === 'constructor' || s === 'prototype')) throw new TenancyError(400, `“${name}” can’t be a field name.`);
	return out;
};
const put = (root: any, name: string, value: any) => {
	const steps = stepsOf(name);
	let at = root;
	steps.forEach((s, i) => {
		const clash = () => new TenancyError(400, `“${name}” doesn’t fit with the other fields. Check their names.`);
		if (Array.isArray(at) !== (typeof s === 'number')) throw clash();
		if (i === steps.length - 1) {
			if (at[s] !== undefined) throw clash();
			at[s] = value;
			return;
		}
		if (at[s] === undefined) at[s] = typeof steps[i + 1] === 'number' ? [] : {};
		at = at[s];
		if (!at || typeof at !== 'object') throw clash();
	});
};
const rawOf = (v: string) => (/^(true|false|null|-?\d{1,15}(\.\d+)?)$/.test(v) ? JSON.parse(v.replace(/^(-?)0+(?=\d)/, '$1')) : v);

const valueOf = (p: Part, o: Own, keys: Record<string, string>, m: { to: string; text: string }, countries: string[]): string => {
	if (p.role === 'to') return numberFor(m.to, o.numbers, countries);
	if (p.role === 'text') return m.text;
	if (p.role === 'key') return keys[p.id] || '';
	if (p.role === 'letters') return (measure(m.text).unicode ? p.other : p.value) || '';
	if (p.role === 'id') return crypto.randomBytes(8).toString('hex');
	return p.value;
};

export const requestFor = (o: Own, keys: Record<string, string>, m: { to: string; text: string }, countries: string[]): Asked => {
	const of = (where: Part['in']) => o.parts.filter(p => p.in === where).map(p => ({ p, v: valueOf(p, o, keys, m, countries) }));
	const pairs = (list: { p: Part; v: string }[]) => list.map(({ p, v }) => `${encodeURIComponent(p.name)}=${encodeURIComponent(v)}`).join('&');
	const query = pairs(of('query'));
	const headers: Record<string, string> = Object.fromEntries(of('header').map(({ p, v }) => [p.name.toLowerCase(), v]));
	const url = `${o.url}${query ? `?${query}` : ''}`;
	if (o.method === 'GET') return { method: 'GET', url, headers };
	const body = of('body');
	if (o.body === 'form') return { method: 'POST', url, headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' }, body: pairs(body) };
	const json: any = body.length && typeof stepsOf(body[0].p.name)[0] === 'number' ? [] : {};
	for (const { p, v } of body) put(json, p.name, p.raw ? rawOf(v) : v);
	return { method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(json) };
};

/* --------------------------------------------------------- its answer */

type Leaf = { path: string; key: string; value: string };
const leavesOf = (v: any, path = '', key = '', out: Leaf[] = [], deep = 0): Leaf[] => {
	if (out.length >= 60 || deep > 8) return out;
	if (Array.isArray(v)) v.slice(0, 3).forEach((x, i) => leavesOf(x, `${path}[${i}]`, key, out, deep + 1));
	else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) leavesOf(x, path ? `${path}.${k}` : k, k, out, deep + 1);
	else if (v !== null && v !== undefined) out.push({ path, key, value: String(v) });
	return out;
};
const jsonOf = (text: string): any => {
	if (!/^\s*[[{]/.test(text)) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

const saidYes = (text: string, yes: Yes): boolean => {
	if ('empty' in yes) return !text.trim();
	if ('text' in yes) return yes.start ? text.trimStart().startsWith(yes.text) : text.includes(yes.text);
	const leaf = leavesOf(jsonOf(text)).find(l => l.path === yes.path);
	return !!leaf && ('has' in yes ? !!leaf.value : leaf.value === yes.is);
};

/** Different next time: a long number, a date, or an id. */
const changes = (l: { key: string; value: string }, to: string) =>
	!l.value.trim() ||
	l.value.length > 80 ||
	/\d{5,}|\d{4}-\d\d-\d\d|•••|[0-9a-f]{8}-[0-9a-f]{4}/i.test(l.value) ||
	(to.length > 6 && l.value.replace(/\D/g, '').includes(to.slice(-7))) ||
	/(^|[_-])(ids?|uuid|guid|reference|ref|time|timestamp|date|balance|cost|price|credits?|remaining|left|charge|amount|length|parts?|segments?|count|number|mobile|phone|to|recipients?|sender|from|body|text)$|(Id|Time|Date|At)$/i.test(l.key);
const TELLS = /stat|succ|error|err|code|result|ok|resp/i;
const shown = (v: string) => (v.length > 60 ? `${v.slice(0, 60)}…` : v);

export type Mark = { label: string; yes: Yes };
/** The parts of an answer that can show a yes, the likeliest first. */
export const marksOf = (text: string, to = ''): Mark[] => {
	if (!text.trim()) return [{ label: 'It answers without an error and says nothing', yes: { empty: true } }];
	const json = jsonOf(text);
	// JSON cut short, or broken: nothing in it can be pointed at safely.
	if (json === undefined && /^\s*[[{]/.test(text)) return [];
	if (json !== undefined) {
		const all = leavesOf(json);
		const steady = all.filter(l => !changes(l, to));
		steady.sort((a, b) => Number(TELLS.test(b.key)) - Number(TELLS.test(a.key)));
		const ids = all.filter(l => /(^|[_-])id$|Id$|uuid|guid/i.test(l.key) && l.value);
		return [...steady.slice(0, 6).map(l => ({ label: `${l.path} is “${shown(l.value)}”`, yes: { path: l.path, is: l.value } })), ...ids.slice(0, 2).map(l => ({ label: `It has a ${l.path}`, yes: { path: l.path, has: true as const } }))];
	}
	if (/^\s*</.test(text)) {
		const tags = [...text.matchAll(/<([\w:.-]+)[^<>]*>([^<>]{1,80})<\/\1>/g)].map(m => ({ key: m[1], value: m[2], whole: m[0] })).filter(t => !changes(t, to));
		tags.sort((a, b) => Number(TELLS.test(b.key)) - Number(TELLS.test(a.key)));
		if (tags.length) return tags.slice(0, 6).map(t => ({ label: `${t.key} is “${shown(t.value)}”`, yes: { text: t.whole } }));
	}
	// Words: up to the first thing that changes, like "OK: 0" of "OK: 0; Sent queued message ID: 941596d028699601".
	const line = text.trim().split('\n')[0];
	const start = line.split(/[^\s|;,:=]*(?:\d{5,}|•••)/)[0].slice(0, 40).replace(/[\s|;,:=-]+$/, '') || '';
	const code = /^[^;|,\n]{1,20}/.exec(start)?.[0].trim() || '';
	return [...new Set([code, start])].filter(Boolean).map(t => ({ label: `It starts with “${t}”`, yes: { text: t, start: true } }));
};
export const sayYes = (y?: Yes | null): string => (!y ? '' : 'empty' in y ? 'An empty answer' : 'text' in y ? `${y.start ? 'Starts with' : 'Has'} “${shown(y.text)}”` : 'has' in y ? `Has a ${y.path}` : `${y.path} is “${shown(y.is)}”`);

/** What the owner picked from `answer`, checked: one of the parts offered, or words of their own that are in it. */
export const yesFrom = (v: any, answer: string, to: string): Yes => {
	const mark = marksOf(answer, to)[Number(v?.mark)];
	const own = String(v?.text ?? '').trim().slice(0, 200);
	if (!own && v?.mark !== undefined && mark) return mark.yes;
	if (!own) throw new TenancyError(400, 'Choose the part of the answer that shows it worked.');
	if (!answer.includes(own)) throw new TenancyError(400, `“${own}” isn’t in the answer. Copy it from there exactly.`);
	return { text: own };
};

/** Its answer without the keys, which some repeat. */
const hide = (text: string, keys: Record<string, string>) =>
	Object.values(keys)
		.flatMap(k => [k, encodeURIComponent(k), k.replace(/^(Bearer|Basic|Token|Key)\s+/i, '')])
		.filter(k => k.length > 3)
		.sort((a, b) => b.length - a.length)
		.reduce((t, k) => t.split(k).join('•••'), text);

/** In one line: what its answer says in words, if it does. */
const wordsOf = (text: string) => {
	const json = jsonOf(text);
	const leaves = json === undefined ? [] : leavesOf(json);
	const told = leaves.find(l => /mess?a?ge?s?$|^msg|error|reason|desc|detail|status_?text/i.test(l.key) && /[a-z\u0980-\u09ff]{3}/i.test(l.value));
	const s = (told?.value || text.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
	return s.length > 160 ? `${s.slice(0, 160)}…` : s;
};

const judge = (name: string, a: Answered, o: Own, keys: Record<string, string>): SendResult => {
	if (!a.ok) {
		if (a.code === PRIVATE) return { state: 'refused', message: `${name}’s address isn’t a public one. Check it in Marketing settings.`, fix: true };
		if (!a.left && /CERT|SSL|TLS|SELF_SIGNED|ALTNAME|EPROTO|VERIFY/i.test(a.code)) return { state: 'refused', message: `${name}’s address isn’t safe to send keys to: its security certificate isn’t valid. Ask its support.`, fix: true };
		if (!a.left) return { state: 'unreached', message: `${name} can’t be reached right now.` };
		return { state: 'unsure', message: `${name} didn’t answer, so we can’t tell if this one went out.` };
	}
	const text = hide(a.text, keys);
	const answer = { status: a.status, text: text.slice(0, 6000) };
	const words = wordsOf(text);
	const said = words ? ` It said: “${words}”` : '';
	const no = (message: string): SendResult => ({ state: 'refused', message: `${message}${said}`, code: String(a.status), fix: true, answer });
	const s = a.status;
	if (s === 401 || s === 403) return no(`${name} didn’t let us in. Check your key, and that it doesn’t only take requests from certain servers (an IP list).`);
	if (s === 402) return no(`${name} wants you to recharge your account.`);
	if (s === 404 || s === 405 || s === 410) return no(`Nothing takes SMS at this address of ${name}. Compare it with its API page.`);
	if (s >= 300 && s < 400) return no(`${name} sends us on to another address. Use the one it has now.`);
	if (s === 429) return { state: 'unreached', message: `${name} is busy.`, answer };
	if (s >= 500 || s < 200) return { state: 'unsure', message: `${name} had an error of its own (${s}), so we can’t tell if this one went out.`, answer };
	if (s < 300 && o.yes && saidYes(a.text, o.yes)) return { state: 'sent', id: '', answer };
	if (s < 300 && !o.yes) return { state: 'unsure', message: `${name} answered. Did the SMS arrive?`, answer };
	return { state: 'refused', message: words ? `${name} said: “${words}”.` : `${name} said no (${s}).`, code: String(s), answer };
};

/* ------------------------------------------------------- the gateway */

/** The gateway one account has filled in. */
export const ownGateway = (doc: { gateway: string; own: Own; countries?: string[] }): SmsGateway => {
	const o = doc.own;
	const sender = o.parts.find(p => p.role === 'sender')?.value || '';
	return {
		id: doc.gateway,
		name: o.name,
		countries: ['*'],
		ready: true,
		summary: '',
		needs: '',
		price: { from: 0, to: 0, currency: 'USD', note: '' },
		links: { signUp: '' },
		guide: 'marketing-own-gateway',
		// Sealed like any gateway's; the rest of the request is in `own`.
		fields: o.parts.filter(p => p.role === 'key').map(p => ({ key: p.id, label: p.name, secret: true, helper: '' })),
		stamp: JSON.stringify([o.method, o.url, o.body, o.numbers, o.parts, o.yes || null]),
		vague: true,
		batch: 10,
		pace: () => ({ batch: 10, seconds: 3 }),
		...(sender && { senderOf: () => ({ kind: /[^\d+\s-]/.test(sender) ? ('name' as const) : ('number' as const), show: sender }) }),
		sendOne: async ({ keys }: Conn, m: SmsMessage) => judge(o.name, await ask(requestFor(o, keys, m, doc.countries || [])), o, keys),
	};
};

/* ------------------------------------------------------------ saving */

const NOT_HEADERS = new Set(['host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'upgrade', 'expect', 'te', 'trailer', 'keep-alive', 'proxy-authorization', 'proxy-connection']);
const line = (v: any, max: number) => String(v ?? '').slice(0, max);
const originOf = (url?: string) => {
	try {
		return new URL(url || '').origin;
	} catch {
		return '';
	}
};

/** What was typed, made whole: the request, and the keys that are new. `was`: how it's saved now. */
export const ownFrom = async (v: any, was: Own | null, savedKeys: Record<string, string>): Promise<{ own: Own; typed: Record<string, string> }> => {
	const bad = (message: string) => new TenancyError(400, message);
	const name = line(v?.name, 40).replace(/\s+/g, ' ').trim();
	if (name.length < 2) throw bad('Write the name of your SMS company.');
	const method = v?.method === 'GET' ? 'GET' : 'POST';
	const url = line(v?.url, 500).trim();
	const problem = url ? await addressProblem(url) : 'Write the web address SMS are sent to. It’s on your SMS company’s API page';
	if (problem) throw bad(`${problem}.`);
	const u = new URL(url);
	if (u.search || u.hash) throw bad('Put what comes after the ? in the address as fields below it.');
	const numbers = NUMBERS.includes(v?.numbers) ? v.numbers : 'plus';
	const list: any[] = Array.isArray(v?.parts) ? v.parts : [];
	if (list.length > 30) throw bad('That’s more than 30 fields. Leave out the ones your SMS company says are optional.');
	const typed: Record<string, string> = {};
	const sameServer = originOf(was?.url) === u.origin;
	const ids = new Set<string>();
	const parts: Part[] = list.map(p => {
		const field = line(p?.name, 100).trim();
		const where: Part['in'] = p?.in === 'header' ? 'header' : p?.in === 'query' || method === 'GET' ? 'query' : 'body';
		const role: Role = ROLES.includes(p?.role) ? p.role : 'fixed';
		if (!field || /[\u0000-\u001f]/.test(field)) throw bad('Every field needs a name. Take out the empty ones.');
		if (where === 'header') {
			if (!/^[A-Za-z0-9_-]{1,60}$/.test(field)) throw bad(`“${field}” can’t be the name of a header.`);
			if (NOT_HEADERS.has(field.toLowerCase())) throw bad(`Take out the ${field} header. Mint adds it by itself.`);
			if (role === 'text') throw bad('The message can’t go in a header.');
		}
		const old = was?.parts.find(x => x.id === p?.id && !ids.has(x.id));
		const id = old?.id || `k${crypto.randomBytes(5).toString('hex')}`;
		ids.add(id);
		const value = line(p?.value, 1000).trim();
		if (where === 'header' && /[^\t\u0020-\u007e\u00a0-\u00ff]/.test(value)) throw bad(`What goes in the ${field} header has letters a header can’t hold.`);
		if (role === 'key') {
			if (value) typed[id] = value;
			else if (!old || old.role !== 'key' || !savedKeys[id]) throw bad(`Paste what goes in ${field}.`);
			// Otherwise whoever may change the address could have the keys sent to a server of their own.
			else if (!sameServer) throw bad(`The address is on another server now, so Mint doesn’t send it the keys you saved. Paste ${field} again.`);
		}
		if (role === 'sender' && !value) throw bad(`Write your sender ID in ${field}.`);
		if (role === 'letters' && (!value || !line(p?.other, 200).trim())) throw bad(`${field} needs two values: for English, and for other letters like Bangla.`);
		return { id, in: where, name: field, role, value: role === 'sender' || role === 'fixed' || role === 'letters' ? value : '', ...(role === 'letters' && { other: line(p.other, 200).trim() }), ...(p?.raw === true && role !== 'text' && { raw: true }) };
	});
	const has = (r: Role) => parts.filter(p => p.role === r).length;
	if (has('to') !== 1) throw bad(has('to') ? 'Only one field can hold the person’s number.' : 'Say which field holds the person’s number.');
	if (has('text') !== 1) throw bad(has('text') ? 'Only one field can hold the message.' : 'Say which field holds the message.');
	const own: Own = { name, method, url, body: v?.body === 'json' ? 'json' : 'form', numbers, parts };
	// Names that don't fit together are found now, not in the first campaign.
	requestFor(own, {}, { to: '+10000000000', text: 'x' }, []);
	// Another request may be answered differently; only its name or price changed → what its yes looks like stays.
	const same = was && !Object.keys(typed).length && JSON.stringify([was.method, was.url, was.body, was.numbers, was.parts]) === JSON.stringify([own.method, own.url, own.body, own.numbers, own.parts]);
	own.yes = same || sameServer ? was?.yes || null : null;
	return { own, typed };
};

export const currencyFor = (country?: string) => countryByCode(country)?.currency?.code || 'USD';
