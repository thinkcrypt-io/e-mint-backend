import type { Person } from '../sms.js';
import { UNSUBSCRIBE, drawEmail, esc } from './draw.js';
import { plainText } from './plain.js';
import { fill } from './tags.js';
import type { Brand, EmailDoc } from './types.js';

/**
 * A design as the email people get (docs/marketing/EMAIL_SMS.md ES-11). `renderEmail` draws it once per campaign (draw.ts), with
 * people's details, their unsubscribe link and the links still marked; `personalize` puts one person's in, which is only text
 * replacing.
 */

export type Rendered = {
	html: string;
	text: string;
	/** The web links in it, in order, each once: what clicks are counted by. */
	links: string[];
};

export const renderEmail = (doc: EmailDoc, brand: Brand, o: { subject?: string; preview?: string } = {}): Rendered => {
	const html = drawEmail(doc, brand, o);
	return { html, text: plainText(doc, brand, UNSUBSCRIBE), links: [...new Set([...html.matchAll(LINK)].map(m => unesc(m[1])))] };
};

const LINK = / href="(https?:\/\/[^"]+)"/g;
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export type Personal = {
	person?: Person;
	unsubscribe: string;
	/** The address link number n (of `links`) goes through instead, to count clicks. */
	link?: (n: number, url: string) => string;
	/** A 1×1 picture that says the email was opened. */
	open?: string;
};

/** One person's copy. */
export const personalize = (r: Rendered, { person = {}, unsubscribe, link, open }: Personal) => {
	const at = link && new Map(r.links.map((url, i) => [url, link(i, url)]));
	let html = r.html;
	let text = r.text;
	if (at) {
		html = html.replace(LINK, (m, url) => ` href="${esc(at.get(unesc(url)) ?? unesc(url))}"`);
		// The longest first: one address can be the start of another.
		for (const url of [...r.links].sort((a, b) => b.length - a.length)) text = text.split(url).join(`\u0000${r.links.indexOf(url)}\u0000`);
		text = text.replace(/\u0000(\d+)\u0000/g, (_m, i) => at.get(r.links[Number(i)])!);
	}
	// Details last: nothing a contact's name holds is read as a link or a mark.
	const parts = (s: string, url: string, isHtml: boolean) => s.split(UNSUBSCRIBE).map(p => fill(p, person, isHtml)).join(url);
	html = parts(html, esc(unsubscribe), true);
	if (open) html = html.replace(/<\/body>/, () => `<img src="${esc(open)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;"></body>`);
	return { html, text: parts(text, unsubscribe, false) };
};
