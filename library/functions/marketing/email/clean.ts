import { parseDocument } from 'htmlparser2';

/**
 * What an email's words, links and pictures may hold (docs/marketing/EMAIL_SMS.md ES-11). Words keep a short list of tags
 * and come out balanced, so they can't close the table they're drawn in; anything that runs is dropped with its content.
 */

const TAGS = new Set(['p', 'br', 'strong', 'em', 'u', 's', 'a', 'ul', 'ol', 'li', 'span']);
const RENAME: Record<string, string> = { b: 'strong', i: 'em', del: 's', strike: 's', ins: 'u', div: 'p', h1: 'p', h2: 'p', h3: 'p', h4: 'p', h5: 'p', h6: 'p', blockquote: 'p' };
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'head', 'title', 'noscript', 'template', 'svg', 'math', 'form', 'input', 'button', 'select', 'textarea', 'link', 'meta', 'base']);
const BLOCKS = new Set(['p', 'ul', 'ol']);
/** Deeper than anyone writes; keeps a hostile document from filling the stack. */
const DEEPEST = 30;

export const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** https://, http://, mailto: or tel:, tidied ("shop.com/tea" gets its https://) — undefined when it isn't a link. */
export const cleanLink = (v: any): string | undefined => {
	if (typeof v !== 'string') return undefined;
	let s = v.trim();
	if (!s || s.length > 2000 || /[\s<>"\u0000-\u001f]/.test(s) || s.includes('{{')) return undefined;
	if (/^[\w-]+(\.[\w-]+)+([/?#:]|$)/.test(s) && !/^\w+:(?!\d)/.test(s)) s = `https://${s}`;
	try {
		const url = new URL(s);
		if (url.protocol === 'mailto:' || url.protocol === 'tel:') return url.pathname ? url.href : undefined;
		if ((url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') && !url.username) return url.href;
	} catch {
		// not an address
	}
	return undefined;
};

/** A picture on the web: https only. One stored inside the email isn't shown by Gmail or Outlook. */
export const cleanImage = (v: any): string | undefined => {
	const url = typeof v === 'string' && /^https:\/\//i.test(v.trim()) ? cleanLink(v) : undefined;
	return url;
};

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
/** '#1a2b3c', from the short form too — Outlook doesn't read #abc. */
export const cleanColor = (v: any): string | undefined => {
	if (typeof v !== 'string' || !HEX.test(v.trim())) return undefined;
	const h = v.trim().toLowerCase();
	return h.length === 4 ? `#${[...h.slice(1)].map(c => c + c).join('')}` : h;
};

/** A span's colour: #hex, or the rgb() a browser's editor writes. */
const spanColor = (style = '') => {
	const v = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1]?.trim() || '';
	const rgb = v.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
	return rgb ? `#${rgb.slice(1, 4).map(n => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}` : cleanColor(v);
};

const parse = (html: string) => parseDocument(html, { decodeEntities: true }).children as any[];

const write = (nodes: any[], within: string, depth: number): string => {
	let out = '';
	for (const n of nodes) {
		if (n.type === 'text') out += n.data.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
		if (!n.name || !n.children) continue;
		const raw = String(n.name).toLowerCase();
		if (DROP.has(raw)) continue;
		const tag = RENAME[raw] || raw;
		const inner = (as = within) => (depth >= DEEPEST ? '' : write(n.children, as, depth + 1));
		if (tag === 'br') out += '<br>';
		else if (!TAGS.has(tag)) out += inner();
		// A paragraph inside a list item or another paragraph is only a new line there.
		else if (tag === 'p' && within) out += `${out ? '<br>' : ''}${inner()}`;
		else if (tag === 'li' && within !== 'list') out += inner();
		else if (tag === 'a') {
			const href = cleanLink(n.attribs?.href);
			const words = inner();
			out += href && words.trim() ? `<a href="${esc(href)}">${words}</a>` : words;
		} else if (tag === 'span') {
			const color = spanColor(n.attribs?.style);
			out += color ? `<span style="color:${color}">${inner()}</span>` : inner();
		} else if (tag === 'ul' || tag === 'ol') out += `<${tag}>${inner('list')}</${tag}>`;
		else if (tag === 'p' || tag === 'li') out += `<${tag}>${inner('words')}</${tag}>`;
		else out += `<${tag}>${inner()}</${tag}>`;
	}
	return out;
};

/** Words for a text block or footer: loose text at the top is put in a paragraph. */
export const cleanWords = (html: string): string => {
	const nodes = parse(/<[a-z!/]/i.test(html) ? html : html.split(/\n\s*\n/).map(p => `<p>${p.trim().replace(/\n/g, '<br>')}</p>`).join(''));
	let out = '';
	let loose: any[] = [];
	const flush = () => {
		const words = write(loose, 'words', 0);
		if (words.replace(/<br>/g, '').trim()) out += `<p>${words.trim()}</p>`;
		loose = [];
	};
	for (const n of nodes) {
		const raw = String(n.name || '').toLowerCase();
		if (BLOCKS.has(RENAME[raw] || raw)) {
			flush();
			out += write([n], '', 0);
		} else loose.push(n);
	}
	flush();
	return out.trim();
};

/** Cleaned words as text, links written out ("our shop (https://…)"). */
export const toText = (html: string, withLinks = true): string => {
	let out = '';
	const walk = (nodes: any[], lists: number) => {
		let n = 0;
		for (const node of nodes) {
			if (node.type === 'text') out += node.data.replace(/\s+/g, ' ');
			if (!node.name || !node.children) continue;
			const name = node.name;
			const own = name === 'p' || name === 'ul' || name === 'ol' || name === 'li';
			if (name === 'br' || (own && out && !out.endsWith('\n'))) out += '\n';
			if (name === 'li') out += `${'  '.repeat(Math.max(0, lists - 1))}${node.parent?.name === 'ol' ? `${++n}.` : '-'} `;
			const from = out.length;
			walk(node.children, lists + (name === 'ul' || name === 'ol' ? 1 : 0));
			if (name === 'a' && withLinks) {
				const href = String(node.attribs.href || '').replace(/^(mailto|tel):/, '');
				const words = out.slice(from).trim();
				if (href && words !== href && `https://${words}` !== href.replace(/\/$/, '')) out += ` (${href})`;
			}
			if (name === 'p' || ((name === 'ul' || name === 'ol') && lists === 0)) out += '\n\n';
		}
	};
	walk(parse(html), 0);
	return out
		.replace(/[ \t\u00a0]+/g, ' ')
		.replace(/ ?\n ?/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
};
