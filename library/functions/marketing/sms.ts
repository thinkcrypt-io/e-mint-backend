/**
 * What one SMS is (docs/marketing EMAIL_SMS.md E6, E7): how a text is counted, the person's details put in, and the
 * short links and the stop line added. The panel's counter has the same rules (mint-tenant app/marketing/_lib/sms.ts):
 * change them together.
 */

import type { Stop } from './rules.js';

/** The plain letters and signs an SMS carries 160 of; anything else makes it a 70-character one. */
const GSM = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà');
/** …and the ones that take two places. */
const GSM_TWO = new Set('^{}\\[~]|€');

/** Signs a phone or a document writes that have a plain twin. */
export const PLAIN: Record<string, string> = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '•': '-', '\u00a0': ' ', '৳': 'Tk ', '\u200b': '', '\u200d': '', '\ufeff': '' };

export const MAX_PARTS = 6;

export type SmsSize = { words: number; characters: number; parts: number; unicode: boolean; left: number };

/** Words, characters, and how many SMS it's sent as. */
export const measure = (text: string): SmsSize => {
	const words = (text.trim().match(/\S+/g) || []).length;
	const chars = [...text];
	const unicode = chars.some(c => !GSM.has(c) && !GSM_TWO.has(c));
	// How many places each takes; one that takes two is never cut between two SMS.
	const size = (c: string) => (unicode ? c.length : GSM_TWO.has(c) ? 2 : 1);
	const [one, each] = unicode ? [70, 67] : [160, 153];
	const total = chars.reduce((n, c) => n + size(c), 0);
	if (total <= one) return { words, characters: total, parts: total ? 1 : 0, unicode, left: one - total };
	let parts = 1;
	let used = 0;
	for (const c of chars) {
		const s = size(c);
		if (used + s > each) {
			parts++;
			used = 0;
		}
		used += s;
	}
	return { words, characters: total, parts, unicode, left: each - used };
};

/* --------------------------------------------------- people's details */

const TAG = /\{\{\s*([^{}|]+?)\s*(?:\|\s*([^{}]*?)\s*)?\}\}/g;

export type Person = { name?: string; phone?: string; email?: string; details?: Record<string, any> };

/** "Md. Rahim Uddin" → "Rahim": titles aren't what people are called, and a comma after a name isn't part of it. */
const TITLE = /^(md|mr|mrs|ms|miss|dr|mst|most|mosa|engr|prof|মোঃ|মোহাঃ|মোছাঃ|মো|ডাঃ|ড|জনাব)[.:]?$/i;
const firstName = (name = '') => {
	const words = name.trim().split(/\s+/);
	const w = words.length > 1 && TITLE.test(words[0]) ? words[1] : words[0];
	return (w || '').replace(/[,;.]+$/, '');
};

export const valueOf = (p: Person, key: string): string => {
	const k = key.trim();
	if (k === 'name') return p.name || '';
	if (k === 'firstName') return firstName(p.name);
	if (k === 'phone') return p.phone || '';
	if (k === 'email') return p.email || '';
	const v = p.details?.[k];
	return v === undefined || v === null ? '' : String(v);
};

/** "Hi {{firstName|there}}" for one person. */
export const fill = (text: string, p: Person) => text.replace(TAG, (_m, key, otherwise) => valueOf(p, key) || otherwise || '');

/** The details a text uses. */
export const tagsIn = (text: string) => [...text.matchAll(TAG)].map(m => m[1].trim());

export const hasTags = (text: string) => /\{\{[^{}]+\}\}/.test(text);

/* ------------------------------------------------- links and stop line */

/** Where short links live, without https:// (it costs 8 characters, and phones link it as it is). */
export const linkBase = () => (process.env.SHORT_LINK_BASE || 'mintapp.site/l').replace(/^https?:\/\//, '').replace(/\/$/, '');

/** Placeholder of the right length, for counting before anyone's code exists. */
export const SAMPLE_CODE = 'xxxxxxxx';

const URL_RE = /https?:\/\/[^\s<>"]+/gi;
const trimUrl = (u: string) => u.replace(/[.,;:!?)\]।]+$/, '');

/** The web addresses in a text, in order (a repeated one once). */
export const linksIn = (text: string) => [...new Set([...text.matchAll(URL_RE)].map(m => trimUrl(m[0])))];

const withLinks = (text: string, links: string[], code: string) =>
	text.replace(URL_RE, m => {
		const url = trimUrl(m);
		const n = links.indexOf(url);
		return n < 0 ? m : `${linkBase()}/${code}${n + 1}${m.slice(url.length)}`;
	});

/** What people read where they stop by answering. STOP is the word the phone networks act on, whatever the owner's own is. */
export const REPLY_LINE = 'Reply STOP to opt out';

/** The SMS as one person gets it. The links are shortened before their details go in, so a name can't add one. */
export const compose = ({ text, links, stopWord, code, person, stop = 'link' }: { text: string; links: string[]; stopWord: string; code: string; person: Person; stop?: Stop }) => {
	const body = fill(withLinks(text.trim(), links, code), person).replace(/[ \t]+\n/g, '\n').trim();
	return stop === 'none' ? body : `${body}\n${stop === 'reply' ? REPLY_LINE : `${stopWord || 'Stop'}: ${linkBase()}/${code}`}`;
};

export const MAX_LINKS = 9;

/** Whether phone networks would see a web address in it, with or without https://. */
export const hasAddress = (text: string) => linksIn(text).length > 0 || /\bwww\.[a-z0-9-]|\b[a-z0-9-]{2,}\.(com|net|org|shop|store|online|site|app|xyz|co|io|ly|me)(?![a-z0-9-])|\b[a-z0-9-]+(\.[a-z]{2,})+\//i.test(text);

export const hasBangla = (text: string) => /[\u0980-\u09ff]/.test(text);
