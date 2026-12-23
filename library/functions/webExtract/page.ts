/**
 * One page's HTML → its text as blocks, and everything the audit and the site's facts need (docs/web-extraction,
 * "Page text"). Pure: no network, so the same HTML always gives the same result.
 */
import crypto from 'crypto';
import type { ChildNode, Element } from 'domhandler';
import type { Block } from '../extract/types.js';
import { tableBlocks, tableOf } from '../extract/readers/word.js';
import { FILE_EXT, type Link, type Site } from './urls.js';

export type PageData = { type: string; name?: string; pairs: { key: string; value: string }[]; faq?: { q: string; a: string }[] };
export type PageRead = {
	title: string;
	description: string;
	h1: string[];
	lang: string;
	canonical: string;
	noindex: boolean;
	nofollow: boolean;
	siteName: string;
	image: string;
	languages: string[];
	blocks: Block[];
	words: number;
	needsJs: boolean;
	/** Its framework draws it, and it says something is still loading: more text may come with JavaScript. */
	app: boolean;
	loading: boolean;
	links: (Link & { text: string })[];
	external: { url: string; text: string }[];
	images: { src: string; alt: string }[];
	noAlt: number;
	embeds: string[];
	emails: string[];
	phones: string[];
	social: string[];
	addresses: string[];
	hours: string[];
	data: PageData[];
	/** <meta http-equiv="refresh"> to another address. */
	refresh: string;
};

const isEl = (n: any): n is Element => n?.type === 'tag' || n?.type === 'script' || n?.type === 'style';
const kids = (n: Element) => n.children as ChildNode[];
const attr = (n: Element, k: string) => String(n.attribs?.[k] ?? '').trim();
const clean = (s: string) => s.replace(/[\u200b\u200e\u200f\u2060\ufeff\u00ad]/g, '').replace(/[ \t\r\f\v\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();
const oneLine = (s: string) => clean(s).replace(/\s+/g, ' ');

const DROP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'select', 'option', 'input', 'textarea', 'datalist', 'object', 'embed', 'audio', 'map', 'head', 'dialog', 'progress', 'meter', 'link', 'meta']);
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt', 'u', 'var', 'wbr', 'label', 'button', 'picture', 'img', 'output', 'ruby', 'rt', 'rp', 'br', 'nobr', 'center-inline']);
const CONSENT = /(?:^|[\s_-])(?:cookie|cookies|consent|gdpr|cookiebot|onetrust|cky|cc-window)(?:[\s_-]|$)/i;
const SOCIAL = /^(?:[\w-]+\.)?(?:facebook|fb|instagram|linkedin|youtube|twitter|x|tiktok|pinterest|threads|snapchat|t|wa|whatsapp|telegram|github|m)\.(?:com|net|me|be)$/i;
const SHARE = /\/(?:sharer|share|intent|dialog|pin\/create)|[?&](?:u|url|text)=/i;

/** Any element inside that starts a line of its own. */
const hasBlock = (n: Element, cache: WeakMap<Element, boolean>): boolean => {
	const known = cache.get(n);
	if (known !== undefined) return known;
	const v = kids(n).some(k => isEl(k) && !DROP.has(k.name) && (!INLINE.has(k.name) || hasBlock(k, cache)));
	cache.set(n, v);
	return v;
};

/** A slider's arrows, a "Skip to content" link: words for moving about, not to read. */
const CONTROL = /^(?:previous|prev|next|close|skip to .{1,30}|back to top|scroll to top|go to top)$/i;
const wordsIn = (n: any): string => (n.type === 'text' ? n.data : isEl(n) ? kids(n).map(wordsIn).join(' ') : '');
/** What a page shows until its script brings the text. */
const LOADING = /^(?:loading|please wait)(?:\b[^.!?…]{0,40}(?:\.{2,}|…))?$/i;

const hidden = (n: Element) => {
	const role = attr(n, 'role');
	if ((n.name === 'a' || role === 'button') && CONTROL.test(wordsIn(n).replace(/[^\p{L}\p{N}]+/gu, ' ').trim())) return true;
	// aria-hidden marks decoration and copies (a marquee's second run); a closed accordion panel is real text.
	if (attr(n, 'aria-hidden') === 'true' && !/tabpanel|region/.test(role) && !attr(n, 'aria-labelledby')) return true;
	if (role === 'dialog' || role === 'alertdialog' || role === 'menu' || role === 'search') return true;
	const name = `${attr(n, 'id')} ${attr(n, 'class')}`;
	// A consent banner, not an article about cookies: those words on a small box, never on the page's own frame.
	return CONSENT.test(name) && !/^(?:html|body|main|article)$/.test(n.name) && /banner|popup|modal|notice|bar|overlay|consent|window|cookiebot|onetrust|cky/i.test(name);
};
const chrome = (n: Element, inContent: boolean) => {
	const role = attr(n, 'role');
	if (n.name === 'nav' || role === 'navigation') return true;
	if (role === 'banner' || role === 'contentinfo') return true;
	return (n.name === 'header' || n.name === 'footer') && !inContent;
};

export const readPage = async (html: string, url: string, site: Site): Promise<PageRead> => {
	const { parseDocument } = await import('htmlparser2');
	const dom = parseDocument(html, { decodeEntities: true });
	const cache = new WeakMap<Element, boolean>();
	const out: PageRead = {
		title: '', description: '', h1: [], lang: '', canonical: '', noindex: false, nofollow: false, siteName: '', image: '', languages: [], blocks: [], words: 0, needsJs: false, app: false, loading: false,
		links: [], external: [], images: [], noAlt: 0, embeds: [], emails: [], phones: [], social: [], addresses: [], hours: [], data: [], refresh: '',
	};
	let base = url;
	let body: Element | null = null;
	let scripts = 0;
	let appRoot = false;
	let noscript = '';
	const links = new Map<string, Link & { text: string }>();
	const external = new Map<string, string>();
	const images = new Map<string, string>();
	const emails = new Set<string>();
	const phones = new Set<string>();
	const social = new Set<string>();
	const ld: any[] = [];

	const raw = (n: any): string => (n.type === 'text' ? n.data : isEl(n) ? kids(n).map(raw).join('') : '');
	/** The same, with a space between neighbouring elements: a link's name and the line under it. */
	const spaced = (n: any): string => (n.type === 'text' ? n.data : isEl(n) ? kids(n).map((k, i, all) => (i && isEl(k) && isEl(all[i - 1]) ? ' ' : '') + spaced(k)).join('') : '');
	const resolve = (href: string) => {
		try {
			return new URL(href, base).toString();
		} catch {
			return '';
		}
	};

	// ── First pass: the head, and every link, image and script wherever it is (menus and footers included).
	const survey = (nodes: ChildNode[], skip: boolean) => {
		for (const n of nodes) {
			if (!isEl(n)) continue;
			const name = n.name;
			let inner = skip;
			if (name === 'html') out.lang = attr(n, 'lang').toLowerCase().slice(0, 12);
			else if (name === 'body') body ||= n;
			else if (name === 'base' && attr(n, 'href')) base = resolve(attr(n, 'href')) || base;
			else if (name === 'title' && !skip && !out.title) out.title = oneLine(raw(n)).slice(0, 500);
			else if (name === 'svg' || name === 'template') inner = true;
			else if (name === 'noscript') {
				noscript += ` ${raw(n)}`;
				continue;
			} else if (name === 'script') {
				scripts += 1;
				if (/\/_next\/|\/_nuxt\/|\/static\/js\/main|\/assets\/index-|webpack|chunk-vendors|polyfills?[-.]/i.test(attr(n, 'src'))) appRoot = true;
				if (/ld\+json/i.test(attr(n, 'type'))) {
					try {
						ld.push(JSON.parse(raw(n).trim().replace(/^<!--|-->$/g, '')));
					} catch {
						/* a broken block is skipped */
					}
				}
				continue;
			} else if (name === 'meta') {
				const key = (attr(n, 'name') || attr(n, 'property') || attr(n, 'http-equiv')).toLowerCase();
				const v = oneLine(attr(n, 'content'));
				if (!v) continue;
				if (key === 'description') out.description ||= v.slice(0, 1000);
				else if (key === 'og:site_name') out.siteName ||= v.slice(0, 200);
				else if (key === 'og:image') out.image ||= resolve(v);
				else if (key === 'robots' || key === 'googlebot') {
					if (/noindex|none/i.test(v)) out.noindex = true;
					if (/nofollow|none/i.test(v)) out.nofollow = true;
				} else if (key === 'refresh') {
					const to = /url\s*=\s*['"]?([^'";]+)/i.exec(v)?.[1];
					if (to && parseFloat(v) <= 10) out.refresh = resolve(to.trim());
				}
			} else if (name === 'link') {
				const rel = attr(n, 'rel').toLowerCase();
				if (rel === 'canonical') out.canonical ||= resolve(attr(n, 'href'));
				else if (rel === 'alternate' && attr(n, 'hreflang') && attr(n, 'hreflang') !== 'x-default') {
					out.languages.push(attr(n, 'hreflang').toLowerCase());
					const l = site.link(attr(n, 'href'), base);
					if (l && !links.has(l.key)) links.set(l.key, { ...l, text: '' });
				}
			} else if (name === 'a' || name === 'area') {
				const href = attr(n, 'href');
				const label = oneLine(spaced(n)).slice(0, 200) || oneLine(attr(n, 'aria-label') || attr(n, 'title')).slice(0, 200);
				if (/^mailto:/i.test(href)) {
					let m = href.slice(7).split('?')[0];
					try {
						m = decodeURIComponent(m);
					} catch {
						/* as written */
					}
					for (const e of m.split(/[,;]/)) if (okEmail(e.trim())) emails.add(e.trim().toLowerCase());
				} else if (/^tel:/i.test(href)) {
					const p = href.slice(4).replace(/%20/g, ' ').replace(/[^\d+() -]/g, '').trim();
					if (p.replace(/\D/g, '').length >= 5) phones.add(p);
				} else if (href && !/^(?:#|javascript:|data:|blob:|sms:|whatsapp:)/i.test(href)) {
					const l = site.link(href, base);
					if (l) {
						const had = links.get(l.key);
						if (!had) links.set(l.key, { ...l, text: label });
						else if (!had.text) had.text = label;
					} else {
						const abs = resolve(href);
						if (/^https?:/.test(abs) && !site.has(abs)) {
							const u = new URL(abs);
							if (SOCIAL.test(u.hostname) && u.pathname.length > 1 && !SHARE.test(abs)) social.add(abs.replace(/\/$/, ''));
							if (!external.has(abs)) external.set(abs, label);
						}
					}
				}
			} else if (name === 'img' && !skip) {
				const src = resolve(attr(n, 'src') || attr(n, 'data-src') || attr(n, 'data-lazy-src') || attr(n, 'srcset').split(/[\s,]+/)[0]);
				if (/^https?:/.test(src)) {
					// No alt at all is the problem; alt="" says "decoration" on purpose.
					if (n.attribs?.alt === undefined && attr(n, 'aria-hidden') !== 'true' && attr(n, 'role') !== 'presentation') out.noAlt += 1;
					if (!images.has(src)) images.set(src, oneLine(attr(n, 'alt')).slice(0, 300));
				}
			} else if (name === 'iframe') {
				const src = resolve(attr(n, 'src') || attr(n, 'data-src'));
				if (/^https?:/.test(src) && !/googletagmanager|recaptcha|doubleclick/i.test(src)) out.embeds.push(src.slice(0, 500));
			}
			if (/^(?:root|app|__next|__nuxt|gatsby-focus-wrapper|svelte)$/i.test(attr(n, 'id')) || name === 'app-root') appRoot = true;
			survey(kids(n), inner);
		}
	};
	survey(dom.children as ChildNode[], false);

	// ── Second pass: the text in reading order.
	const blocks: Block[] = [];
	let line = '';
	const flush = () => {
		const t = clean(line);
		line = '';
		if (!t || !/[\p{L}\p{N}]/u.test(t)) return;
		for (const p of t.split('\n')) if (/[\p{L}\p{N}]/u.test(p)) blocks.push({ type: 'paragraph', text: p.trim() });
	};
	/** 75,000<span>to 1,00,000</span>: styled apart, so read apart. A drop cap (<span>W</span>elcome) stays one word. */
	const apart = (before: string, after: string, tag: string) => /^(?:span|small|label|button|time)$/.test(tag) && /[\p{L}\p{N}]{2}$/u.test(before) && /^[\p{L}\p{N}]/u.test(after);
	/** Words run inline. Neighbouring elements get a space (<span>Price</span><span>500</span>), split letters don't. */
	const inline = (nodes: ChildNode[]): string => {
		let s = '';
		let prevEl = false;
		let prevTag = '';
		const spans = nodes.filter(isEl);
		const letters = spans.length >= 4 && spans.every(x => raw(x).length <= 1);
		for (const n of nodes) {
			if ((n as any).type === 'text') {
				const t = (n as any).data.replace(/\s+/g, ' ');
				if (prevEl && apart(s, t, prevTag)) s += ' ';
				s += t;
				if (t) prevEl = false;
				continue;
			}
			if (!isEl(n) || DROP.has(n.name) || hidden(n)) continue;
			if (n.name === 'br') {
				s += '\n';
				prevEl = false;
				continue;
			}
			if (n.name === 'img' || n.name === 'iframe' || n.name === 'video') continue;
			let t = inline(kids(n));
			if (n.name === 'a') {
				// A page's own links are kept as links; a file, an email or another website is worth its address in the text.
				const href = attr(n, 'href');
				const abs = resolve(href);
				const words = oneLine(t);
				if (/^mailto:/i.test(href)) {
					const e = href.slice(7).split('?')[0];
					if (words && okEmail(e) && !words.toLowerCase().includes(e.toLowerCase())) t += ` (${e})`;
				} else if (words.length > 2 && /^https?:/.test(abs) && !words.includes('://') && !SOCIAL.test(new URL(abs).hostname) && (!site.has(abs) || FILE_EXT.test(new URL(abs).pathname)) && abs.length < 300) t += ` (${abs})`;
			}
			if (t && (prevEl ? !letters && !/\s$/.test(s) && !/^\s/.test(t) : apart(s, t, n.name))) s += ' ';
			s += t;
			if (t) (prevEl = true), (prevTag = n.name);
		}
		return s;
	};
	const textOf = (n: Element) => oneLine(inline(kids(n)));
	const push = (b: Block) => {
		flush();
		blocks.push(b);
	};
	const heading = (level: number, text: string) => {
		if (/[\p{L}\p{N}]/u.test(text)) push({ type: 'heading', level: Math.max(1, Math.min(4, level)) as 1 | 2 | 3 | 4, text: text.slice(0, 500) });
	};
	let level = 1;
	const walk = (nodes: ChildNode[], inContent: boolean) => {
		// Whether the last thing added to `line` came from an element, as in inline().
		let prevEl = false;
		let prevTag = '';
		for (const n of nodes) {
			if ((n as any).type === 'text') {
				const t = (n as any).data.replace(/\s+/g, ' ');
				if (prevEl && apart(line, t, prevTag)) line += ' ';
				line += t;
				if (t) prevEl = false;
				continue;
			}
			if (!isEl(n) || DROP.has(n.name) || hidden(n)) continue;
			const name = n.name;
			if (chrome(n, inContent)) {
				flush();
				continue;
			}
			const h = /^h([1-6])$/.exec(name)?.[1] || (attr(n, 'role') === 'heading' ? attr(n, 'aria-level') || '2' : '');
			if (h) {
				const t = textOf(n);
				if (Number(h) === 1 && t) out.h1.push(t.slice(0, 300));
				level = Number(h) || 2;
				heading(level, t);
			} else if (name === 'summary' || (name === 'button' && (attr(n, 'aria-controls') || attr(n, 'aria-expanded')))) {
				// An accordion's title: a heading over the text it opens. One- or two-word menu buttons aren't.
				const t = textOf(n);
				if (name === 'summary' || t.length > 12) heading(Math.min(4, level + 1), t);
			} else if (name === 'button') {
				flush();
			} else if (name === 'ul' || name === 'ol') {
				list(n, inContent);
			} else if (name === 'table') {
				table(n, inContent);
			} else if (name === 'dl') {
				flush();
				const pairs: { key: string; value: string }[] = [];
				const read = (x: Element) => {
					for (const k of kids(x)) {
						if (!isEl(k)) continue;
						if (k.name === 'dt') pairs.push({ key: textOf(k).replace(/\s*[:：]$/, ''), value: '' });
						else if (k.name === 'dd' && pairs.length) pairs[pairs.length - 1].value = [pairs[pairs.length - 1].value, textOf(k)].filter(Boolean).join('; ');
						else if (k.name === 'div') read(k);
					}
				};
				read(n);
				const good = pairs.filter(p => p.key && p.value);
				// Long values are questions with answers, or terms with paragraphs: headings read better than pairs.
				if (good.some(p => p.value.length > 300)) for (const p of good) heading(level + 1, p.key), blocks.push({ type: 'paragraph', text: p.value });
				else if (good.length) push({ type: 'kv', pairs: good });
			} else if (name === 'br') {
				line += '\n';
				prevEl = false;
			} else if (name === 'hr') {
				flush();
			} else if (name === 'pre') {
				push({ type: 'paragraph', text: raw(n).trim().slice(0, 20_000) });
			} else if (name === 'address') {
				const t = textOf(n);
				if (t.length > 10 && t.length < 300) out.addresses.push(t);
				flush();
				walk(kids(n), inContent);
				flush();
			} else if (INLINE.has(name) && !hasBlock(n, cache)) {
				const t = inline([n]);
				if (t && (prevEl ? line && !/\s$/.test(line) && !/^\s/.test(t) : apart(line, t, name))) line += ' ';
				line += t;
				if (t) (prevEl = true), (prevTag = name);
			} else {
				flush();
				walk(kids(n), inContent || /^(?:main|article|section)$/.test(name) || attr(n, 'role') === 'main');
				flush();
				prevEl = false;
			}
		}
	};
	const list = (n: Element, inContent: boolean) => {
		flush();
		// role="list" on cards, or items holding headings, tables or several paragraphs: boxes on a page, not a list.
		const rich = (x: Element): boolean => kids(x).some(k => isEl(k) && !hidden(k) && (/^(?:h[1-6]|table|dl|article|section|figure|form)$/.test(k.name) || (k.name !== 'ul' && k.name !== 'ol' && rich(k))));
		const items = kids(n).filter((k): k is Element => isEl(k) && k.name === 'li');
		if (!items.length || items.some(rich)) return walk(kids(n), inContent);
		const read = (l: Element): string[] =>
			kids(l).flatMap(li => {
				if (!isEl(li) || DROP.has(li.name) || hidden(li)) return [];
				if (li.name === 'ul' || li.name === 'ol') return read(li);
				if (li.name !== 'li') return [];
				const nested: Element[] = [];
				// Neighbours on one line are read together, so inline() can space them.
				const own = (nodes: ChildNode[]): string => {
					let s = '';
					let line: ChildNode[] = [];
					const end = () => {
						s += inline(line);
						line = [];
					};
					for (const k of nodes) {
						if (!isEl(k) || (INLINE.has(k.name) && !hasBlock(k, cache))) {
							line.push(k);
							continue;
						}
						if (DROP.has(k.name) || hidden(k)) continue;
						end();
						if (k.name === 'ul' || k.name === 'ol') {
							nested.push(k);
							s += ' ';
						} else s += ` ${hasBlock(k, cache) ? own(kids(k)) : inline(kids(k))} `;
					}
					end();
					return s;
				};
				const t = oneLine(own(kids(li)));
				return [...(/[\p{L}\p{N}]/u.test(t) ? [t] : []), ...nested.flatMap(read)];
			});
		const texts = read(n);
		if (texts.length) blocks.push({ type: 'list', ordered: n.name === 'ol', items: texts });
	};
	const table = (n: Element, inContent: boolean) => {
		flush();
		const deep = (x: Element): boolean => kids(x).some(k => isEl(k) && (/^(?:h[1-6]|table|ul|ol|form|article|section)$/.test(k.name) || deep(k)));
		// A table that lays the page out holds the page's parts: read what's in it.
		if (deep(n) || attr(n, 'role') === 'presentation') return walk(kids(n), inContent);
		const cap = kids(n).find((k): k is Element => isEl(k) && k.name === 'caption');
		const t = tableOf(n);
		const got = tableBlocks(t.rows, t.sources);
		const first = got.find(b => b.type === 'table');
		if (cap && first?.type === 'table') first.caption = textOf(cap).slice(0, 300);
		blocks.push(...got);
	};
	walk(body ? kids(body) : (dom.children as ChildNode[]), false);
	flush();

	// The same text twice on one page: a phone and a computer version, or a carousel's copies.
	const seen = new Set<string>();
	let last = '';
	out.blocks = joinLetters(blocks).filter(b => {
		if (b.type === 'paragraph' && LOADING.test(b.text)) return !(out.loading = true);
		const k = blockKey(b);
		if (k === last || (k.length > 45 && b.type !== 'heading' && seen.has(k))) return false;
		seen.add(k);
		last = k;
		return true;
	});
	const text = out.blocks.map(plain).join('\n');

	// ── Structured data, and what only it says.
	const flat: any[] = [];
	const open = (x: any, depth = 0): void => {
		if (!x || typeof x !== 'object' || depth > 6 || flat.length > 200) return;
		if (Array.isArray(x)) return x.forEach(y => open(y, depth + 1));
		if (x['@type']) flat.push(x);
		if (x['@graph']) open(x['@graph'], depth + 1);
		if (x.mainEntity && typeof x.mainEntity === 'object' && !/FAQPage/.test(String(x['@type']))) open(x.mainEntity, depth + 1);
	};
	ld.forEach(x => open(x));
	for (const o of flat) {
		const d = dataOf(o);
		if (d) out.data.push(d);
		if (ORG.test(typeOf(o))) {
			for (const e of [].concat(o.email || [])) if (okEmail(String(e).replace(/^mailto:/i, ''))) emails.add(String(e).replace(/^mailto:/i, '').toLowerCase());
			for (const p of [].concat(o.telephone || [])) if (String(p).replace(/\D/g, '').length >= 5) phones.add(oneLine(String(p)));
			for (const s of [].concat(o.sameAs || [])) if (/^https?:/.test(String(s))) social.add(String(s).replace(/\/$/, ''));
			const a = addressOf(o.address);
			if (a) out.addresses.push(a);
			const h = hoursOf(o);
			if (h) out.hours.push(h);
			if (o.name && !out.siteName && /WebSite|Organization/i.test(typeOf(o))) out.siteName = oneLine(String(o.name)).slice(0, 200);
		}
	}
	out.data = out.data.slice(0, 30);
	const have = norm(text);
	const extra: Block[] = [];
	const several = out.data.filter(d => d.pairs.length).length > 1;
	for (const d of out.data) {
		const pairs = d.pairs.filter(p => !have.includes(norm(p.value)));
		if (pairs.length) extra.push({ type: 'kv', pairs: d.name && !pairs.some(p => p.key === 'Name') && several ? [{ key: 'Name', value: d.name }, ...pairs] : pairs });
		for (const f of d.faq || []) if (!have.includes(norm(f.a).slice(0, 80))) extra.push({ type: 'heading', level: 3, text: f.q }, { type: 'paragraph', text: f.a });
	}
	if (extra.length) out.blocks.push({ type: 'heading', level: 2, text: 'Details from the page’s data' }, ...extra);

	// Emails written as text: only at the site's own domain, because pages show made-up ones.
	for (const m of text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,24}/gi)) if (okEmail(m[0]) && ownEmail(m[0], url)) emails.add(m[0].toLowerCase());

	out.words = countWords(text);
	// Almost no text, on a page an app framework draws. A short page that says a little is only short.
	out.needsJs = scripts > 0 && ((out.words < 15 && appRoot) || (out.words < 40 && /enable javascript|javascript is (?:required|disabled)|requires javascript/i.test(noscript)));
	out.app = appRoot;
	out.links = [...links.values()].slice(0, 1000);
	out.external = [...external].slice(0, 200).map(([u, t]) => ({ url: u.slice(0, 800), text: t }));
	out.images = [...images].slice(0, 200).map(([src, alt]) => ({ src: src.slice(0, 800), alt }));
	out.embeds = [...new Set(out.embeds)].slice(0, 30);
	out.emails = [...emails].slice(0, 30);
	out.phones = [...phones].slice(0, 30);
	out.social = [...social].slice(0, 30);
	out.addresses = [...new Set(out.addresses.map(a => oneLine(a).slice(0, 300)))].slice(0, 20);
	out.hours = [...new Set(out.hours)].slice(0, 5);
	out.languages = [...new Set(out.languages)].slice(0, 40);
	out.h1 = out.h1.slice(0, 10);
	return out;
};

/** D, O, N, A, T, E, each in its own box to be animated: one word. Numbers stay apart (a list of pages). */
const joinLetters = (blocks: Block[]): Block[] => {
	const out: Block[] = [];
	const one = (b?: Block) => b?.type === 'paragraph' && /^\p{L}\p{M}*$/u.test(b.text);
	for (let i = 0; i < blocks.length; i++) {
		let j = i;
		while (one(blocks[j])) j++;
		if (j - i < 3) {
			out.push(blocks[i]);
			continue;
		}
		out.push({ type: 'paragraph', text: blocks.slice(i, j).map(plain).join('') });
		i = j - 1;
	}
	return out;
};

export const sha = (s: string) => crypto.createHash('sha1').update(s).digest('base64').slice(0, 16);
export const countWords = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);
/** A block's words, for counting and comparing. */
export const plain = (b: Block): string => {
	switch (b.type) {
		case 'heading':
		case 'paragraph':
			return b.text;
		case 'list':
			return b.items.join('\n');
		case 'table':
			return [b.caption || '', b.header.join(' '), ...b.rows.map(r => r.join(' '))].filter(Boolean).join('\n');
		case 'kv':
			return b.pairs.map(p => `${p.key}: ${p.value}`).join('\n');
		default:
			return '';
	}
};
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
/** The same words in the same kind of block. */
export const blockKey = (b: Block) => `${b.type[0]}:${norm(plain(b))}`;

const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[a-z]{2,24}$/i.test(e) && e.length <= 80 && !/\.(?:png|jpe?g|gif|webp|svg|avif|css|js)$/i.test(e) && !/@(?:example\.|sentry|.*wixpress|domain\.com|email\.com|yourdomain|2x)/i.test(e);
const ownEmail = (e: string, url: string) => {
	const host = new URL(url).hostname.replace(/^www\./, '');
	const at = e.split('@')[1].toLowerCase();
	return at === host || at.endsWith(`.${host}`) || host.endsWith(`.${at}`);
};

const ORG = /Organization|Business|Store|Restaurant|Clinic|Dentist|Physician|Hotel|Shop|Corporation|Service|School|WebSite|Hospital|Agency|Bakery|Cafe/i;
const typeOf = (o: any) => [].concat(o?.['@type'] || []).map(String).join(' ').replace(/https?:\/\/schema\.org\//g, '');
const str = (v: any): string => {
	if (v === null || v === undefined || typeof v === 'boolean') return '';
	if (typeof v === 'string' || typeof v === 'number') return oneLine(String(v).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'));
	if (Array.isArray(v)) return [...new Set(v.map(str).filter(Boolean))].slice(0, 12).join(', ');
	return str(v.name ?? v['@value'] ?? v.value ?? '');
};
const addressOf = (a: any): string => {
	const one = Array.isArray(a) ? a[0] : a;
	if (!one) return '';
	if (typeof one === 'string') return oneLine(one);
	return [one.streetAddress, one.addressLocality, one.addressRegion, one.postalCode, one.addressCountry].map(str).filter(Boolean).join(', ');
};
const DAY: Record<string, string> = { monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri', saturday: 'Sat', sunday: 'Sun' };
const hoursOf = (o: any): string => {
	if (o.openingHours) return str(o.openingHours);
	return []
		.concat(o.openingHoursSpecification || [])
		.map((s: any) => {
			const days = [].concat(s?.dayOfWeek || []).map((d: any) => DAY[String(d?.['@id'] || d).split('/').pop()!.toLowerCase()] || str(d)).join(', ');
			return s?.opens && s?.closes ? `${days} ${String(s.opens).slice(0, 5)}–${String(s.closes).slice(0, 5)}`.trim() : '';
		})
		.filter(Boolean)
		.join('; ');
};

/** The useful fields of the kinds of structured data worth answering from. Breadcrumbs, search boxes and logos aren't. */
const dataOf = (o: any): PageData | null => {
	const type = typeOf(o);
	const pairs: { key: string; value: string }[] = [];
	const add = (key: string, v: any) => {
		const value = str(v).slice(0, 2000);
		if (value) pairs.push({ key, value });
	};
	if (/FAQPage/i.test(type)) {
		const faq = []
			.concat(o.mainEntity || [])
			.map((q: any) => ({ q: str(q?.name || q?.text).slice(0, 500), a: str(q?.acceptedAnswer?.text ?? q?.acceptedAnswer?.[0]?.text).slice(0, 5000) }))
			.filter(f => f.q && f.a);
		return faq.length ? { type: 'FAQPage', pairs: [], faq: faq.slice(0, 100) } : null;
	}
	if (/Product/i.test(type)) {
		add('Name', o.name);
		add('Brand', o.brand);
		add('SKU', o.sku);
		add('Description', o.description);
		const offers: any[] = [].concat(o.offers || []);
		const money = (p: any, c: any) => (str(p) ? `${str(p)}${c ? ` ${str(c)}` : ''}` : '');
		const first = offers[0] || {};
		if (first.lowPrice) add('Price', `${money(first.lowPrice, first.priceCurrency)}${first.highPrice && first.highPrice !== first.lowPrice ? ` to ${money(first.highPrice, first.priceCurrency)}` : ''}`);
		else add('Price', [...new Set(offers.map(x => money(x?.price ?? x?.priceSpecification?.price ?? x?.priceSpecification?.[0]?.price, x?.priceCurrency ?? x?.priceSpecification?.priceCurrency ?? x?.priceSpecification?.[0]?.priceCurrency)).filter(Boolean))]);
		add('Availability', [...new Set(offers.map(x => str(x?.availability).split('/').pop()!.replace(/([a-z])([A-Z])/g, '$1 $2')).filter(Boolean))]);
		if (o.aggregateRating?.ratingValue) add('Rating', `${str(o.aggregateRating.ratingValue)}${o.aggregateRating.reviewCount || o.aggregateRating.ratingCount ? ` from ${str(o.aggregateRating.reviewCount || o.aggregateRating.ratingCount)} reviews` : ''}`);
	} else if (/Event/i.test(type)) {
		add('Name', o.name);
		add('Starts', o.startDate);
		add('Ends', o.endDate);
		add('Place', [str(o.location), addressOf(o.location?.address)].filter(Boolean).join(', '));
		add('Description', o.description);
	} else if (/JobPosting/i.test(type)) {
		add('Name', o.title);
		add('Company', o.hiringOrganization);
		add('Apply by', o.validThrough);
		add('Description', o.description);
	} else if (/Article|BlogPosting|News/i.test(type)) {
		add('Name', o.headline || o.name);
		add('Author', o.author);
		add('Published', String(o.datePublished || '').slice(0, 10));
	} else if (/Recipe|Course|SoftwareApplication|Service$|Book|Movie|VideoObject/i.test(type) && !/WebSite/i.test(type)) {
		add('Name', o.name);
		add('Description', o.description);
	} else if (ORG.test(type) && !/WebSite/i.test(type)) {
		add('Name', o.name);
		add('Description', o.description);
		add('Phone', o.telephone);
		add('Email', o.email);
		add('Address', addressOf(o.address));
		add('Opening hours', hoursOf(o));
		add('Price range', o.priceRange);
	} else return null;
	return pairs.length > 1 ? { type: type.split(' ')[0], name: str(o.name || o.headline || o.title).slice(0, 300), pairs } : null;
};
