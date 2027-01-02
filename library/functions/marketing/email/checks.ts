import { toText } from './clean.js';
import { READABLE, contrast, frameOf, lookOf, toneOf } from './draw.js';
import { blankIn } from './starters.js';
import { TAG, tagsIn } from './tags.js';
import { blocksOf, type Block, type Brand, type EmailDoc } from './types.js';

/**
 * What's in the way of an email, in words (docs/marketing/EMAIL_SMS.md ES-11): shown beside the design and on Check and
 * send. `stop` keeps it from being sent; the rest is advice.
 */

export type EmailCheck = { stop: boolean; code: string; text: string; /** The block to go to. */ block?: string };

/** Gmail shows no more of an email than this, and hides the end: the unsubscribe link. */
export const GMAIL_BYTES = 102 * 1024;

const BROKEN = 'A person’s detail is broken: its curly brackets would show. Take it out and add it again.';
const KNOWN = ['name', 'firstName', 'phone', 'email'];

/** Every picture a design shows. */
export const picturesOf = (doc: EmailDoc): Set<string> => {
	const all = new Set<string | undefined>(doc.rows.map(r => r.picture));
	for (const b of blocksOf(doc)) {
		if (b.type === 'image') all.add(b.src);
		if (b.type === 'header') all.add(b.logo);
		if (b.type === 'video') all.add(b.picture);
		if (b.type === 'gallery') b.images.forEach(i => all.add(i.src));
		if (b.type === 'products' || b.type === 'points') (b.items as { image?: string }[]).forEach(i => all.add(i.image));
	}
	return new Set([...all].filter((s): s is string => !!s));
};

/** Every text of a block people read, as text and as it's written (its tags). */
const textsOf = (b: Block): string[] => {
	switch (b.type) {
		case 'header':
			return [b.title || ''];
		case 'heading':
			return [b.text];
		case 'text':
			return [toText(b.html, false)];
		case 'image':
			return [b.alt];
		case 'button':
			return [b.label];
		case 'video':
			return [b.label || ''];
		case 'gallery':
			return b.images.map(i => i.alt);
		case 'quote':
			return [b.text, b.by || ''];
		case 'social':
			return b.links.map(l => l.name);
		case 'products':
			return [b.button || '', ...b.items.flatMap(p => [p.title, p.price || '', p.was || ''])];
		case 'coupon':
			return [b.code, b.text || '', b.note || ''];
		case 'points':
			return b.items.flatMap(p => [p.title, p.text || '']);
		case 'table':
			return b.rows.flat();
		case 'menu':
			return b.links.map(l => l.label);
		case 'countdown':
			return [b.text || ''];
		case 'footer':
			return [toText(b.html || '', false), b.why || '', b.unsubscribe || ''];
		default:
			return [];
	}
};

export const checkEmail = (doc: EmailDoc, o: { brand: Brand; subject: string; preview?: string; details?: { key: string; label?: string }[]; html?: string }): EmailCheck[] => {
	const out: EmailCheck[] = [];
	const say = (stop: boolean, code: string, text: string, block?: string) => out.push({ stop, code, text, ...(block && { block }) });
	const blocks = blocksOf(doc);
	const known = new Set([...KNOWN, ...(o.details || []).map(d => d.key)]);
	const details = (text: string, block?: string) => {
		const unknown = tagsIn(text).find(t => !known.has(t));
		if (unknown) say(true, 'detail', `Your contacts have no “${unknown}”. Take it out, or pick a detail from the list.`, block);
		// {{first**Name**}} or a bracket deleted: people would see the brackets.
		else if (/\{\{|\}\}/.test(text.replace(TAG, ''))) say(true, 'detail-broken', BROKEN, block);
	};

	/** A ready design's [blank] still in it. */
	const blank = (text: string, block?: string) => {
		const b = blankIn(text);
		if (b) say(true, 'blank', `“${b}” is still to be filled in.`, block);
	};
	const subject = o.subject.trim();
	if (!subject) say(true, 'subject', 'Write a subject. It’s the first thing people see.');
	else {
		details(subject);
		blank(subject);
		if (subject.length > 60) say(false, 'subject-long', 'The subject is long. Phones show about the first 40 letters.');
		if (/[A-Z]{4}/.test(subject) && subject === subject.toUpperCase()) say(false, 'subject-loud', 'A subject all in capitals often lands in spam.');
	}
	if (o.preview) {
		details(o.preview);
		blank(o.preview);
	}
	else say(false, 'preview', 'Add a preview line: the words the inbox shows after the subject.');

	const shown = blocks.some(b => (b.type === 'text' && toText(b.html)) || (b.type === 'heading' && b.text.trim()) || (b.type === 'image' && b.src) || (b.type === 'gallery' && b.images.some(i => i.src)) || (b.type === 'products' && b.items.length) || (b.type === 'coupon' && b.code.trim()) || (b.type === 'quote' && b.text.trim()) || (b.type === 'video' && b.href) || (b.type === 'points' && b.items.some(p => p.title || p.text)) || (b.type === 'table' && b.rows.flat().some(c => c.trim())));
	if (!shown) say(true, 'empty', 'The email is empty. Add some words or a picture.');

	const s = doc.settings;
	const look = lookOf(s, o.brand);
	if (contrast(look.text, look.card) < READABLE) say(false, 'faint', 'The words are hard to read on this background. Pick a darker or a lighter colour.');
	for (const b of blocks) {
		// Formatting in the middle of one breaks it too: it reads whole here, but isn't in the HTML.
		const html = b.type === 'text' || b.type === 'footer' ? b.html || '' : '';
		if (tagsIn(html).length < tagsIn(toText(html, false)).length) say(true, 'detail-broken', BROKEN, b.id);
		else for (const text of textsOf(b)) if (text.includes('{{') || text.includes('}}')) details(text, b.id);
		blank(textsOf(b).join(' \n'), b.id);
		if (b.type === 'button') {
			if (!b.label.trim()) say(true, 'button-words', 'A button has no words on it.', b.id);
			else if (!b.href) say(true, 'button-link', `The button “${b.label}” goes nowhere yet. Add its link.`, b.id);
			if (!b.outline && contrast(toneOf(b.color, look) || look.buttonText, toneOf(b.background, look) || look.button) < READABLE) say(false, 'faint', 'The words on a button are hard to read on its colour.', b.id);
		}
		if (b.type === 'image') {
			if (!b.src) say(true, 'picture', 'A picture hasn’t been chosen yet.', b.id);
			else if (!b.alt.trim()) say(false, 'picture-words', 'Say what a picture shows. Many people’s email hides pictures until they press a button.', b.id);
		}
		if (b.type === 'gallery') {
			if (!b.images.some(i => i.src)) say(true, 'picture', 'A gallery has no pictures yet.', b.id);
			else if (b.images.some(i => !i.alt.trim())) say(false, 'picture-words', 'Say what each picture in the gallery shows.', b.id);
		}
		if (b.type === 'video' && !b.href) say(true, 'video', 'A video has no link yet.', b.id);
		if (b.type === 'products' && !b.items.length) say(true, 'products', 'Choose the products to show.', b.id);
		if (b.type === 'coupon' && !b.code.trim()) say(true, 'coupon', 'A coupon has no code yet.', b.id);
		if (b.type === 'points' && !b.items.some(p => p.title || p.text)) say(false, 'points', 'The list of points is empty, so it won’t show.', b.id);
		if (b.type === 'table' && !b.rows.flat().some(c => c.trim())) say(false, 'table', 'The table is empty, so it won’t show.', b.id);
		if (b.type === 'menu' && b.links.some(l => l.label.trim() && !l.href)) say(true, 'menu-link', `“${b.links.find(l => l.label.trim() && !l.href)!.label}” in the menu goes nowhere yet. Add its link.`, b.id);
		if (b.type === 'countdown') {
			if (!b.until) say(true, 'countdown', 'Choose when the countdown ends.', b.id);
			else if (Date.parse(b.until) < Date.now()) say(true, 'countdown-over', 'The countdown’s time has passed. Choose a later one, or take it out.', b.id);
		}
		if (b.type === 'social' && !b.links.some(l => l.url && l.name)) say(false, 'social', 'The social links are empty, so they won’t show.', b.id);
	}
	// Words given a colour of their own, on their row's.
	for (const row of doc.rows) {
		const { columns } = frameOf(row, look);
		for (const [i, c] of row.columns.entries()) for (const b of c.blocks) if ((b.type === 'heading' || b.type === 'text') && b.color && contrast(toneOf(b.color, look)!, columns[i].back) < READABLE) say(false, 'faint', 'These words are hard to read on their background. Pick another colour.', b.id);
	}
	const old = [...picturesOf(doc)].filter(src => /\.webp($|\?)/i.test(src)).length;
	if (old) say(false, 'webp', `${old === 1 ? 'A picture is' : `${old} pictures are`} in a format (WebP) that Outlook on Windows doesn’t show. Mint can make a copy that works everywhere.`);
	if (doc.rows.length && doc.rows.every(r => r.hide === 'phone')) say(true, 'phone-empty', 'Everything is hidden on phones, so people there would see an empty email.');
	const words = blocks.flatMap(textsOf).join(' ').trim().split(/\s+/).filter(Boolean).length;
	if (shown && words < 15 && blocks.some(b => b.type === 'image' && b.src)) say(false, 'only-pictures', 'This is almost only pictures. Emails like that often land in spam, and show empty where pictures are off. Add some words.');
	if (!o.brand.address.trim()) say(true, 'address', 'Add your business’s address in Marketing settings. Emails to many people have to show one.');

	if (o.html !== undefined) {
		const bytes = Buffer.byteLength(o.html);
		if (bytes > GMAIL_BYTES) say(true, 'long', `The email is too long: Gmail shows the first 102 KB and this is ${Math.ceil(bytes / 1024)} KB, so the unsubscribe link is cut off. Take some blocks out.`);
		else if (bytes > GMAIL_BYTES * 0.85) say(false, 'long', `The email is ${Math.ceil(bytes / 1024)} KB. Gmail cuts it off at 102 KB, so don’t add much more.`);
	}
	return out.sort((a, b) => Number(b.stop) - Number(a.stop));
};
