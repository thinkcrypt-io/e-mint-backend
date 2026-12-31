import type { Person } from '../sms.js';
import { hasBangla } from '../sms.js';
import { fontStack, type Brand } from './brand.js';
import { esc } from './clean.js';
import { plainText } from './plain.js';
import { fill } from './tags.js';
import { LAYOUTS, blocksOf, type Block, type EmailDoc, type EmailSettings, type FooterBlock, type Layout, type Picture, type Product, type Row } from './types.js';

/**
 * A design as the email people get (docs/marketing/EMAIL_SMS.md E9, ES-11). It writes the tables MJML would — sections of
 * inline-block columns that stack on a phone, and "ghost" tables for Outlook, which draws with Word and knows neither
 * max-width nor inline-block — without MJML itself: that holds about 100 MB on a 512 MB server, and writes twice the HTML
 * where Gmail cuts an email at 102 KB.
 *
 * Drawn once per campaign (`renderEmail`), with people's details, their unsubscribe link and the links still marked;
 * `personalize` puts one person's in, which is only text replacing.
 */

export type Rendered = {
	html: string;
	text: string;
	/** The web links in it, in order, each once: what clicks are counted by. */
	links: string[];
};

const MUTED = '#6b7280';
const LINE = '#e5e7eb';
/** Space around a block, and at the sides of a row. */
const PAD = 8;
const SIDE = 16;
/** Where a person's own unsubscribe address goes. */
const UNSUBSCRIBE = '%%unsubscribe%%';

type Look = Brand & { width: number; stack: string };
type Ctx = { look: Look; /** px across the inside of the column. */ px: number; stacks: boolean };

const lookOf = (s: EmailSettings, b: Brand): Look => {
	const own: any = Object.fromEntries((['page', 'card', 'text', 'heading', 'link', 'button', 'buttonText', 'font'] as const).filter(k => s[k]).map(k => [k, s[k]]));
	const look = { ...b, ...own };
	return { ...look, width: s.width || 600, stack: fontStack(look.font) };
};

/** For Outlook only. */
const mso = (html: string) => `<!--[if mso | IE]>${html}<![endif]-->`;
const TABLE = 'border="0" cellpadding="0" cellspacing="0" role="presentation"';

const words = (html: string, look: Look, o: { size?: number; color?: string; align?: string; line?: number } = {}) =>
	`<div style="font-family:${look.stack};font-size:${o.size || 15}px;line-height:${o.line || 1.6};text-align:${o.align || 'left'};color:${o.color || look.text};">${html}</div>`;

/** The look mail apps keep, on the tags words may hold. */
const styled = (html: string, look: Look, link = look.link) => {
	// The last paragraph leaves no space of its own under it.
	const last = html.endsWith('</p>') ? html.lastIndexOf('<p>') : -1;
	return (last < 0 ? html : `${html.slice(0, last)}<p style="margin:0;">${html.slice(last + 3)}`)
		.replace(/<p>/g, '<p style="margin:0 0 12px;">')
		.replace(/<(ul|ol)>/g, '<$1 style="margin:0 0 12px;padding-left:22px;">')
		.replace(/<li>/g, '<li style="margin:0 0 4px;">')
		.replace(/<a href=/g, `<a target="_blank" style="color:${link};text-decoration:underline;" href=`);
};

const lines = (text: string) => esc(text).replace(/\n/g, '<br>');
const anchor = (href: string | undefined, inside: string) => (href ? `<a href="${esc(href)}" target="_blank" style="text-decoration:none;">${inside}</a>` : inside);

/** One line of a column: Outlook keeps a cell's padding, never a div's. */
const cell = (html: string, o: { pad?: string; align?: string; background?: string } = {}) =>
	`<tr><td align="${o.align || 'left'}"${o.background ? ` bgcolor="${o.background}"` : ''} style="font-size:0;padding:${o.pad ?? `${PAD}px`};word-break:break-word;${o.background ? `background:${o.background};` : ''}">${html}</td></tr>`;

/** A picture `px` wide: Outlook reads the attribute, the rest shrink with the screen. `grow`: fills a phone when columns stack. */
const picture = (src: string, alt: string, px: number, o: { href?: string; radius?: number; grow?: boolean } = {}) => {
	const c = o.grow ? ' class="wide"' : '';
	const img = `<img src="${esc(src)}" alt="${esc(alt)}" width="${px}" style="display:block;width:100%;height:auto;border:0;outline:none;text-decoration:none;font-size:13px;${o.radius ? `border-radius:${o.radius}px;` : ''}">`;
	return `<table ${TABLE}${c} style="border-collapse:collapse;border-spacing:0;"><tr><td${c} style="width:${px}px;">${anchor(o.href, img)}</td></tr></table>`;
};

const button = (label: string, href: string, look: Look, o: { background?: string; color?: string; radius?: number; wide?: boolean; small?: boolean } = {}) => {
	const back = o.background || look.button;
	const pad = o.small ? '8px 14px' : '12px 24px';
	const round = `border-radius:${o.radius ?? look.radius}px;`;
	return `<table ${TABLE} style="border-collapse:separate;line-height:100%;${o.wide ? 'width:100%;' : ''}"${o.wide ? ' width="100%"' : ''}><tr><td align="center" bgcolor="${back}" valign="middle" style="background:${back};${round}mso-padding-alt:${pad};"><a href="${esc(href)}" target="_blank" style="display:${o.wide ? 'block' : 'inline-block'};background:${back};color:${o.color || look.buttonText};font-family:${look.stack};font-size:${o.small ? 13 : 15}px;font-weight:bold;line-height:120%;text-decoration:none;padding:${pad};mso-padding-alt:0;${round}">${esc(label)}</a></td></tr></table>`;
};

/** Side by side on a phone too: pictures and products read well small. */
const grid = <T>(items: T[], columns: number, draw: (item: T, px: number) => string, px: number) => {
	const each = Math.floor(px / columns);
	const share = `${Math.floor(10000 / columns) / 100}%`;
	const rows: string[] = [];
	for (let i = 0; i < items.length; i += columns) {
		const cells = items.slice(i, i + columns).map(item => `<td width="${share}" valign="top" style="width:${share};padding:${PAD / 2}px;">${draw(item, each - PAD)}</td>`);
		while (cells.length < columns) cells.push(`<td width="${share}" style="width:${share};padding:${PAD / 2}px;"></td>`);
		rows.push(`<tr>${cells.join('')}</tr>`);
	}
	return `<table ${TABLE} width="100%" style="width:100%;border-collapse:collapse;">${rows.join('')}</table>`;
};

const productWords = (p: Product, look: Look, label: string | undefined, align: string) => {
	const price = [p.price && `<strong>${esc(p.price)}</strong>`, p.was && `<span style="color:${MUTED};text-decoration:line-through;">${esc(p.was)}</span>`].filter(Boolean).join(' &nbsp;');
	const name = anchor(p.href, `<span style="color:${look.heading};">${esc(p.title)}</span>`);
	return [
		words(name, look, { size: 14, align, line: 1.4 }),
		price && words(price, look, { size: 14, align }),
		label && p.href && `<table ${TABLE}${align === 'center' ? ' align="center"' : ''} style="margin:${align === 'center' ? '6px auto 0' : '6px 0 0'};"><tr><td>${button(label, p.href, look, { small: true })}</td></tr></table>`,
	]
		.filter(Boolean)
		.join('');
};

/** A YouTube film's own picture, when none was chosen. */
const filmPicture = (href: string) => {
	const id = href.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/)?.[1];
	return id && `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
};

const footer = (b: Partial<FooterBlock>, look: Look) => {
	const color = b.color || MUTED;
	const own = b.html ? `<div style="margin:0 0 12px;">${styled(b.html, look, color)}</div>` : '';
	const parts = [
		`<strong>${esc(look.name)}</strong>`,
		look.address && lines(look.address),
		`${lines(b.why || whyOf(look))} <a href="${UNSUBSCRIBE}" target="_blank" style="color:${color};text-decoration:underline;">${esc(b.unsubscribe || 'Unsubscribe')}</a>`,
	].filter(Boolean);
	return cell(words(own + parts.map(p => `<div style="margin:0 0 6px;">${p}</div>`).join(''), look, { size: 12, color, align: b.align || 'center' }), { pad: padOf(b as Block) });
};
export const whyOf = (b: { name: string }) => `You get this because you’re on the list of ${b.name}.`;

const padOf = (b: Block) => (b.padding ? `${b.padding[0]}px ${b.padding[1]}px` : undefined);

const drawBlock = (b: Block, { look, px, stacks }: Ctx): string => {
	const pad = padOf(b);
	const inside = Math.max(40, Math.round(px - (b.padding?.[1] ?? PAD) * 2));
	switch (b.type) {
		case 'header': {
			const logo = b.hideLogo ? undefined : b.logo || look.logo;
			const title = b.title ?? (logo ? '' : look.name);
			const tall = b.logoHeight || look.logoHeight;
			const align = b.align || 'left';
			const color = b.color || look.headerText;
			const img = logo ? `<img src="${esc(logo)}" alt="${esc(look.name)}" height="${tall}" style="display:inline-block;height:${tall}px;width:auto;max-width:100%;border:0;vertical-align:middle;">` : '';
			if (!img && !title) return '';
			return cell(
				(img ? words(anchor(look.website, img), look, { align, color, line: 1 }) : '') + (title ? words(`<strong>${lines(title)}</strong>`, look, { size: 20, line: 1.3, align, color }) : ''),
				{ pad: pad ?? `18px ${SIDE + PAD}px`, align, background: b.background || look.header }
			);
		}
		case 'heading': {
			if (!b.text.trim()) return '';
			const level = b.level || 2;
			const size = { 1: 28, 2: 22, 3: 18 }[level];
			const h = `<h${level} style="margin:0;font-size:${size}px;line-height:1.3;font-weight:bold;">${lines(b.text)}</h${level}>`;
			return cell(words(h, look, { size, line: 1.3, color: b.color || look.heading, align: b.align }), { pad });
		}
		case 'text':
			return b.html ? cell(words(styled(b.html, look), look, { size: b.size, color: b.color, align: b.align }), { pad }) : '';
		case 'image':
			return b.src ? cell(picture(b.src, b.alt, Math.round((inside * (b.width || 100)) / 100), { href: b.href, radius: b.radius, grow: stacks && !b.width }), { pad, align: b.align || 'center' }) : '';
		case 'button':
			return b.label.trim() && b.href ? cell(button(b.label, b.href, look, b), { pad, align: b.align || 'center' }) : '';
		case 'divider': {
			const rule = `border-top:${b.thickness || 1}px solid ${b.color || LINE};`;
			return cell(`<table ${TABLE} width="100%" style="width:100%;"><tr><td style="${rule}font-size:0;line-height:0;">&nbsp;</td></tr></table>`, { pad });
		}
		case 'space':
			return `<tr><td height="${b.height}" style="height:${b.height}px;font-size:0;line-height:${b.height}px;mso-line-height-rule:exactly;">&#8202;</td></tr>`;
		case 'video': {
			if (!b.href) return '';
			const src = b.picture || filmPicture(b.href);
			const label = b.label || 'Watch the video';
			const link = `<a href="${esc(b.href)}" target="_blank" style="color:${look.link};font-weight:bold;text-decoration:none;">&#9654;&nbsp; ${esc(label)}</a>`;
			return cell((src ? `${picture(src, label, inside, { href: b.href, grow: stacks })}<div style="height:8px;line-height:8px;font-size:0;">&#8202;</div>` : '') + words(link, look, { align: b.align || 'center' }), { pad });
		}
		case 'gallery': {
			const images = b.images.filter(i => i.src);
			return images.length ? cell(grid<Picture>(images, b.columns || 3, (i, w) => picture(i.src, i.alt, w, { href: i.href, grow: true }), inside), { pad }) : '';
		}
		case 'quote':
			if (!b.text.trim()) return '';
			return cell(
				`<table ${TABLE} width="100%" style="width:100%;"><tr><td style="border-left:4px solid ${look.button};padding:4px 0 4px 16px;">${words(`<em>${lines(b.text)}</em>`, look, { size: 18, line: 1.5, align: b.align })}${b.by ? words(`&mdash; ${esc(b.by)}`, look, { size: 13, color: MUTED, align: b.align }) : ''}</td></tr></table>`,
				{ pad }
			);
		case 'social': {
			const links = b.links.filter(l => l.url && l.name);
			const one = (l: { name: string; url: string }) => `<a href="${esc(l.url)}" target="_blank" style="color:${look.link};font-weight:bold;text-decoration:none;">${esc(l.name)}</a>`;
			return links.length ? cell(words(links.map(one).join(' &nbsp;&middot;&nbsp; '), look, { size: 14, align: b.align || 'center' }), { pad }) : '';
		}
		case 'products': {
			const items = b.items.filter(p => p.title || p.image);
			if (!items.length) return '';
			if ((b.columns || 2) > 1)
				return cell(grid<Product>(items, b.columns || 2, (p, w) => (p.image ? `${picture(p.image, p.title, w, { href: p.href, grow: true })}<div style="height:8px;line-height:8px;font-size:0;">&#8202;</div>` : '') + productWords(p, look, b.button, b.align || 'center'), inside), { pad });
			// One a line: the picture beside the words.
			const side = Math.min(140, Math.round(inside / 3));
			return items
				.map(p => cell(`<table ${TABLE} width="100%" style="width:100%;"><tr>${p.image ? `<td width="${side}" valign="middle" style="width:${side}px;padding-right:16px;">${picture(p.image, p.title, side, { href: p.href })}</td>` : ''}<td valign="middle">${productWords(p, look, b.button, b.align || 'left')}</td></tr></table>`, { pad }))
				.join('');
		}
		case 'coupon': {
			if (!b.code.trim()) return '';
			const color = b.color || look.button;
			const inner = [
				b.text && words(lines(b.text), look, { align: 'center' }),
				words(`<strong style="letter-spacing:2px;">${esc(b.code)}</strong>`, look, { size: 24, line: 1.6, align: 'center', color }),
				b.note && words(lines(b.note), look, { size: 12, align: 'center', color: MUTED }),
			];
			return cell(`<table ${TABLE} width="100%" style="width:100%;border-collapse:separate;"><tr><td align="center" style="border:2px dashed ${color};border-radius:${look.radius}px;padding:14px 16px;">${inner.filter(Boolean).join('')}</td></tr></table>`, { pad });
		}
		case 'footer':
			return footer(b, look);
	}
};

const drawRow = (row: Row, look: Look): string => {
	const shares = LAYOUTS[row.layout];
	const all = row.columns.flatMap(c => c.blocks);
	// A header alone is a bar from edge to edge.
	const bar = all.length > 0 && all.every(b => b.type === 'header');
	const [down, side] = row.padding || (bar ? [0, 0] : [PAD, SIDE]);
	const back = row.background || look.card;
	const width = look.width - side * 2;
	const valign = row.middle ? 'middle' : 'top';
	const columns = shares.map((share, i) => {
		const px = Math.floor(width * share);
		const body = row.columns[i].blocks.map(b => drawBlock(b, { look, px, stacks: shares.length > 1 })).join('');
		const name = shares.length > 1 ? ` class="c${Math.round(share * 100)}"` : '';
		return {
			body,
			html: `${mso(`${i ? '</td>' : `<table ${TABLE} width="${width}"><tr>`}<td valign="${valign}" width="${px}" style="vertical-align:${valign};width:${px}px;">`)}<div${name} style="display:inline-block;width:100%;vertical-align:${valign};font-size:0;text-align:left;direction:ltr;"><table ${TABLE} width="100%" style="vertical-align:${valign};">${body || '<tr><td></td></tr>'}</table></div>`,
		};
	});
	if (!columns.some(c => c.body)) return '';
	return `${mso(`<table align="center" ${TABLE} width="${look.width}" style="width:${look.width}px;" bgcolor="${back}"><tr><td style="line-height:0;font-size:0;mso-line-height-rule:exactly;">`)}<div style="background:${back};margin:0 auto;max-width:${look.width}px;"><table align="center" ${TABLE} width="100%" bgcolor="${back}" style="background:${back};width:100%;"><tr><td style="direction:ltr;font-size:0;padding:${down}px ${side}px;text-align:center;">${columns.map(c => c.html).join('')}${mso('</td></tr></table>')}</td></tr></table></div>${mso('</td></tr></table>')}`;
};

/** Blank after the preview line, so the inbox doesn't carry on with the email's first words. */
const HUSH = '&#847;&zwnj;&nbsp;'.repeat(50);

const classes = (doc: EmailDoc) => {
	const used = new Set(doc.rows.flatMap(r => (LAYOUTS[r.layout as Layout].length > 1 ? LAYOUTS[r.layout as Layout].map(s => Math.round(s * 100)) : [])));
	const exact: Record<number, string> = { 33: '33.33%', 50: '50%', 67: '66.66%' };
	return [...used].map(n => `.c${n}{width:${exact[n]}!important;max-width:${exact[n]};}`).join('');
};

export const renderEmail = (doc: EmailDoc, brand: Brand, o: { subject?: string; preview?: string } = {}): Rendered => {
	const look = lookOf(doc.settings, brand);
	const all = blocksOf(doc);
	const own = all.find(b => b.type === 'footer') as FooterBlock | undefined;
	const rows = doc.rows.map(r => drawRow(r, look));
	if (!own) rows.push(drawRow({ id: 'end', layout: '1', background: look.page, columns: [{ blocks: [{ id: 'footer', type: 'footer' }] }] }, look));
	const body = rows.join('');
	// A price's ৳ alone doesn't make it Bangla.
	const lang = hasBangla(body.replace(/৳/g, '')) ? 'bn' : 'en';
	const css = classes(doc);
	const html = `<!doctype html>
<html lang="${lang}" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><title>${esc(o.subject || brand.name)}</title><!--[if !mso]><!--><meta http-equiv="X-UA-Compatible" content="IE=edge"><!--<![endif]--><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><style type="text/css">#outlook a{padding:0;}body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}table,td{mso-table-lspace:0;mso-table-rspace:0;}img{-ms-interpolation-mode:bicubic;}${css ? `@media only screen and (min-width:480px){${css}}` : ''}@media only screen and (max-width:479px){table.wide{width:100%!important;}td.wide{width:auto!important;}}</style><!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]--></head>
<body style="margin:0;padding:0;word-spacing:normal;background:${look.page};" bgcolor="${look.page}">${o.preview ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:${look.page};mso-hide:all;">${esc(o.preview)}${HUSH}</div>` : ''}<div role="article" aria-roledescription="email" lang="${lang}" style="background:${look.page};padding:16px 0;">${body}</div></body></html>`;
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
