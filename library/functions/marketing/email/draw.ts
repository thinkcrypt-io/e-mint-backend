import { FONTS, blocksOf, sharesOf, sidesOf, type Block, type Brand, type Column, type CountdownBlock, type EmailDoc, type EmailSettings, type FooterBlock, type Hide, type Picture, type Point, type Product, type Row, type Sides } from './types.js';

/**
 * How a design is drawn (docs/marketing/EMAIL_SMS.md E9, ES-11, ES-12). The tables MJML would write — rows of inline-block
 * columns that stack on a phone, and "ghost" tables for Outlook, which draws with Word and knows neither max-width nor
 * inline-block — without MJML itself: that holds about 100 MB on a 512 MB server, and writes half as much HTML again
 * where Gmail cuts an email at 102 KB.
 *
 * It needs nothing from the server on purpose. mint-tenant has the same file (src/app/marketing/_email/draw.ts, with
 * types.ts), so the designer shows the real email while it's made. Change both: marketing-email-design.mjs compares them.
 */

const MUTED = '#6b7280';
const LINE = '#e5e7eb';
/** Space around a block, and at the sides of a row. */
const PAD = 8;
const SIDE = 16;
/** Where a person's own unsubscribe address goes. */
export const UNSUBSCRIBE = '%%unsubscribe%%';

/** The social icons and the countdown, drawn by our server when an email is opened. */
export const ART = 'https://api.mintapp.cloud/public/email';

export type Look = Brand & { width: number; stack: string; muted: string; /** The headings' font, and the words' size. */ headStack: string; size: number };
/** `sketch`: in the designer, a block still being made shows as an outline instead of not at all. */
export type Ctx = { look: Look; /** px across the inside of the column. */ px: number; stacks: boolean; sketch?: boolean };

export const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ------------------------------------------------------------- colours */

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** 1 (the same colour) to 21 (black on white). */
export const contrast = (a: string, b: string) => {
	const light = (hex: string) => {
		const [r, g, bl] = rgb(hex).map(n => n / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
	return (x + 0.05) / (y + 0.05);
};

/** A colour as it's chosen: #hex, or one of the brand's, which follows the brand when it changes. */
export const toneOf = (v: string | undefined, look: Pick<Brand, 'button' | 'buttonText' | 'card'>): string | undefined => {
	if (v === 'brand') return look.button;
	if (v === 'onBrand') return look.buttonText;
	if (v !== 'soft') return v;
	const card = rgb(look.card);
	return `#${rgb(look.button).map((c, i) => Math.round(c * 0.1 + card[i] * 0.9).toString(16).padStart(2, '0')).join('')}`;
};

/** Below this, words are hard to read on a background. */
export const READABLE = 3;

/** The look on a coloured row: words and buttons that would be lost on it change to ones that can be read. */
export const lookOn = (look: Look, back: string): Look => {
	const best = contrast('#ffffff', back) > contrast('#111827', back) ? '#ffffff' : '#111827';
	// Where the words or the headings are lost, the other has to be easy to read to stay: a dark heading over white words looks
	// like a mistake.
	const need = Math.min(contrast(look.text, back), contrast(look.heading, back)) < READABLE ? 4.5 : READABLE;
	const fit = (c: string) => (contrast(c, back) < need ? best : c);
	const lost = contrast(look.button, back) < 1.5;
	return { ...look, text: fit(look.text), heading: fit(look.heading), link: fit(look.link), muted: fit(look.muted), ...(lost && { button: best, buttonText: best === '#ffffff' ? '#111827' : '#ffffff' }) };
};

/** Small print: grey, or on a dark email a quieter kind of its words' colour. */
const smallOn = ({ text, card }: Brand) => {
	if (contrast(MUTED, card) >= 4) return MUTED;
	const back = rgb(card);
	const quiet = `#${rgb(text).map((c, i) => Math.round(c * 0.7 + back[i] * 0.3).toString(16).padStart(2, '0')).join('')}`;
	return contrast(quiet, card) >= 4 ? quiet : text;
};

export const lookOf = (s: EmailSettings, b: Brand): Look => {
	const own: any = Object.fromEntries((['page', 'card', 'text', 'heading', 'link', 'button', 'buttonText', 'font'] as const).filter(k => s[k]).map(k => [k, s[k]]));
	const look = { ...b, ...own };
	const stack = (FONTS[look.font] || FONTS.sans).stack;
	return { ...look, ...(s.radius !== undefined && { radius: s.radius }), width: s.width || 600, size: s.size || 15, muted: smallOn(look), stack, headStack: (s.headingFont && FONTS[s.headingFont]?.stack) || stack };
};

/** Letters of another size on a phone: a class, which cssOf gives the size. */
const letters = (phone?: number) => (phone ? ` class="t${phone}"` : '');
/** A heading that fills a computer's screen takes a phone's over: it's made smaller there unless they chose its size. */
export const phoneSize = (size: number, own?: number): number | undefined => {
	const n = own || (size > 32 ? Math.max(28, Math.round(size * 0.7)) : size);
	return n === size ? undefined : n;
};
const LEVELS = { 1: 28, 2: 22, 3: 18 };
export const headingSize = (b: { level?: 1 | 2 | 3; size?: number }) => b.size || LEVELS[b.level || 2];

/** For Outlook only. */
const mso = (html: string) => `<!--[if mso | IE]>${html}<![endif]-->`;
const TABLE = 'border="0" cellpadding="0" cellspacing="0" role="presentation"';

const words = (html: string, look: Look, o: { size?: number; color?: string; align?: string; line?: number; phone?: number; stack?: string } = {}) =>
	`<div${letters(o.phone)} style="font-family:${o.stack || look.stack};font-size:${o.size || look.size}px;line-height:${o.line || 1.6};text-align:${o.align || 'left'};color:${o.color || look.text};">${html}</div>`;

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

const button = (label: string, href: string, look: Look, o: { background?: string; color?: string; radius?: number; wide?: boolean; size?: 's' | 'm' | 'l'; outline?: boolean } = {}) => {
	const back = o.background || look.button;
	const pad = { s: '8px 14px', m: '12px 24px', l: '16px 34px' }[o.size || 'm'];
	// A line around it: its colour is the words' and the line's, and what's behind shows through.
	const fill = o.outline ? '' : `background:${back};`;
	const line = o.outline ? `border:2px solid ${back};` : '';
	const round = `border-radius:${o.radius ?? look.radius}px;`;
	return `<table ${TABLE} style="border-collapse:separate;line-height:100%;${o.wide ? 'width:100%;' : ''}"${o.wide ? ' width="100%"' : ''}><tr><td align="center"${o.outline ? '' : ` bgcolor="${back}"`} valign="middle" style="${fill}${line}${round}mso-padding-alt:${pad};"><a href="${esc(href)}" target="_blank" style="display:${o.wide ? 'block' : 'inline-block'};${fill}color:${o.outline ? back : o.color || look.buttonText};font-family:${look.stack};font-size:${{ s: 13, m: 15, l: 18 }[o.size || 'm']}px;font-weight:bold;line-height:120%;text-decoration:none;padding:${pad};mso-padding-alt:0;${round}">${esc(label)}</a></td></tr></table>`;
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
	const price = [p.price && `<strong>${esc(p.price)}</strong>`, p.was && `<span style="color:${look.muted};text-decoration:line-through;">${esc(p.was)}</span>`].filter(Boolean).join(' &nbsp;');
	const name = anchor(p.href, `<span style="color:${look.heading};">${esc(p.title)}</span>`);
	return [
		words(name, look, { size: 14, align, line: 1.4 }),
		price && words(price, look, { size: 14, align }),
		label && p.href && `<table ${TABLE}${align === 'center' ? ' align="center"' : ''} style="margin:${align === 'center' ? '6px auto 0' : '6px 0 0'};"><tr><td>${button(label, p.href, look, { size: 's' })}</td></tr></table>`,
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
	const color = toneOf(b.color, look) || look.muted;
	const own = b.html ? `<div style="margin:0 0 12px;">${styled(b.html, look, color)}</div>` : '';
	const parts = [
		`<strong>${esc(look.name)}</strong>`,
		look.address && lines(look.address),
		`${lines(b.why || look.why || whyOf(look))} <a href="${UNSUBSCRIBE}" target="_blank" style="color:${color};text-decoration:underline;">${esc(b.unsubscribe || look.unsubscribe || 'Unsubscribe')}</a>`,
	].filter(Boolean);
	return cell(words(own + parts.map(p => `<div style="margin:0 0 6px;">${p}</div>`).join(''), look, { size: 12, color, align: b.align || 'center' }), { pad: padOf(b as Block) });
};
export const whyOf = (b: { name: string }) => `You get this because you’re on the list of ${b.name}.`;

const px4 = (p: Sides) => (p[0] === p[2] && p[1] === p[3] ? `${p[0]}px ${p[1]}px` : p.map(n => `${n}px`).join(' '));
const padOf = (b: Block) => (b.padding ? px4(sidesOf(b.padding)) : undefined);

/** Where a picture will be, in the designer. */
const ghost = (label: string, px: number, tall: number) =>
	`<div style="box-sizing:border-box;width:100%;max-width:${px}px;height:${tall}px;margin:0 auto;border:1px dashed #9ca3af;border-radius:4px;background:#f3f4f6;color:#4b5563;font:13px/${tall - 2}px Helvetica,Arial,sans-serif;text-align:center;overflow:hidden;">${label}</div>`;

/** A block's spacing: its own, or what it has when it doesn't choose. */
export const paddingOf = (b: Block): Sides => sidesOf(b.padding || (b.type === 'header' ? [18, SIDE + PAD] : [PAD, PAD]));

/* ------------------------------------------- points, icons, countdown */

const point = (p: Point, i: number, b: { numbers?: boolean; color?: string }, look: Look) => {
	const color = toneOf(b.color, look) || look.button;
	const on = contrast('#ffffff', color) >= READABLE ? '#ffffff' : '#111827';
	const mark = p.image
		? picture(p.image, '', 40, { radius: 6 })
		: b.numbers
			? `<table ${TABLE} style="border-collapse:separate;"><tr><td align="center" valign="middle" width="32" height="32" bgcolor="${color}" style="width:32px;height:32px;border-radius:16px;background:${color};font-family:${look.stack};font-size:15px;line-height:32px;font-weight:bold;color:${on};">${i + 1}</td></tr></table>`
			: words(esc(p.icon || '•'), look, { size: p.icon ? 24 : 20, line: 1.3, color, align: 'center' });
	const body = (p.title ? words(`<strong>${lines(p.title)}</strong>`, look, { size: look.size + 1, line: 1.4, color: look.heading }) : '') + (p.text ? words(lines(p.text), look, { line: 1.5 }) : '');
	return `<tr><td width="40" valign="top" style="width:40px;padding:6px 12px 6px 0;">${mark}</td><td valign="top" style="padding:6px 0;">${body}</td></tr>`;
};

/** A page's icon, by its address. Ones we don't know get a globe. */
export const iconOf = (url: string): string => {
	const host = url.replace(/^\w+:(\/\/)?/, '').split(/[/?#]/)[0].toLowerCase();
	if (/^mailto:/i.test(url)) return 'email';
	const hit = ([['facebook', /(^|\.)(facebook\.com|fb\.com|fb\.me)$/], ['messenger', /(^|\.)(messenger\.com|m\.me)$/], ['instagram', /(^|\.)(instagram\.com|instagr\.am)$/], ['x', /(^|\.)(x\.com|twitter\.com)$/], ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/], ['linkedin', /(^|\.)(linkedin\.com|lnkd\.in)$/], ['tiktok', /(^|\.)tiktok\.com$/], ['whatsapp', /(^|\.)(whatsapp\.com|wa\.me)$/], ['telegram', /(^|\.)(telegram\.(org|me)|t\.me)$/], ['pinterest', /(^|\.)(pinterest\.\w+|pin\.it)$/], ['threads', /(^|\.)threads\.(net|com)$/]] as const).find(([, at]) => at.test(host));
	return hit ? hit[0] : 'web';
};

export const COUNTED = { en: ['Days', 'Hours', 'Minutes'], bn: ['দিন', 'ঘণ্টা', 'মিনিট'] } as const;
/** What's left of a countdown, as its picture says it. */
export const leftOf = (until: string | undefined, now: number): [number, number, number] => {
	const m = Math.max(0, Math.floor(((until ? Date.parse(until) : 0) - now) / 60000) || 0);
	return [Math.min(999, Math.floor(m / 1440)), Math.floor(m / 60) % 24, m % 60];
};
export const digitsOf = (n: number, lang: 'en' | 'bn') => (lang === 'bn' ? String(n).padStart(2, '0').replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(n).padStart(2, '0'));
const COUNT_PX = 300;
/** The same as the picture (marketing/email/art.ts), as boxes: the designer can't wait for the server. */
const counting = (b: CountdownBlock, look: Look, back: string, color: string) => {
	const lang = b.lang || 'en';
	const boxes = leftOf(b.until, Date.now()).map((n, i) => `<td align="center" style="padding:0 5px;"><div style="width:90px;background:${back};border-radius:8px;padding:12px 0 9px;color:${color};font-family:'Noto Sans Bengali',Helvetica,Arial,sans-serif;text-align:center;"><div style="font-size:34px;line-height:40px;font-weight:bold;">${digitsOf(n, lang)}</div><div style="font-size:12px;line-height:18px;">${COUNTED[lang][i]}</div></div></td>`);
	return `<table ${TABLE} align="center" style="margin:0 auto;"><tr>${boxes.join('')}</tr></table>`;
};

/** A block as the rows of its column's table; '' when there's nothing to show yet. */
export const drawBlock = (b: Block, { look, px, stacks, sketch }: Ctx): string => {
	const pad = padOf(b);
	const sides = paddingOf(b);
	const inside = Math.max(40, Math.round(px - sides[1] - sides[3]));
	switch (b.type) {
		case 'header': {
			const logo = b.hideLogo ? undefined : b.logo || look.logo;
			const title = b.title ?? (logo ? '' : look.name);
			const tall = b.logoHeight || look.logoHeight;
			const align = b.align || 'left';
			const back = toneOf(b.background, look) || look.header;
			const color = toneOf(b.color, look) || (b.background ? lookOn({ ...look, heading: look.headerText }, back).heading : look.headerText);
			const img = logo ? `<img src="${esc(logo)}" alt="${esc(look.name)}" height="${tall}" style="display:inline-block;height:${tall}px;width:auto;max-width:100%;border:0;vertical-align:middle;">` : '';
			if (!img && !title && !sketch) return '';
			return cell(
				(img ? words(anchor(look.website, img), look, { align, color, line: 1 }) : '') + (title || !img ? words(`<strong>${lines(title || 'Your name')}</strong>`, look, { size: 20, line: 1.3, align, color }) : ''),
				{ pad: pad ?? `18px ${SIDE + PAD}px`, align, background: back }
			);
		}
		case 'heading': {
			if (!b.text.trim() && !sketch) return '';
			const level = b.level || 2;
			const size = headingSize(b);
			const phone = phoneSize(size, b.phone);
			const line = (b.line || 130) / 100;
			const h = `<h${level}${letters(phone)} style="margin:0;font-size:${size}px;line-height:${line};font-weight:${b.thin ? 'normal' : 'bold'};${b.spacing ? `letter-spacing:${b.spacing}px;` : ''}${b.caps ? 'text-transform:uppercase;' : ''}">${lines(b.text)}</h${level}>`;
			return cell(words(h, look, { size, phone, line, stack: look.headStack, color: toneOf(b.color, look) || look.heading, align: b.align }), { pad });
		}
		case 'text':
			return b.html || sketch ? cell(words(styled(b.html, look), look, { size: b.size, phone: phoneSize(b.size || look.size, b.phone), line: b.line ? b.line / 100 : undefined, color: toneOf(b.color, look), align: b.align }), { pad }) : '';
		case 'image':
			if (!b.src) return sketch ? cell(ghost('Choose a picture', inside, Math.min(220, Math.round(inside * 0.45))), { pad }) : '';
			return cell(picture(b.src, b.alt, Math.round((inside * (b.width || 100)) / 100), { href: b.href, radius: b.radius, grow: stacks && !b.width }), { pad, align: b.align || 'center' });
		case 'button':
			if (!sketch && !(b.label.trim() && b.href)) return '';
			return cell(button(b.label, b.href || '#', look, { ...b, background: toneOf(b.background, look), color: toneOf(b.color, look) }), { pad, align: b.align || 'center' });
		case 'divider': {
			const rule = `border-top:${b.thickness || 1}px ${b.style || 'solid'} ${toneOf(b.color, look) || LINE};`;
			return cell(`<table ${TABLE} width="100%" style="width:100%;"><tr><td style="${rule}font-size:0;line-height:0;">&nbsp;</td></tr></table>`, { pad });
		}
		case 'space':
			return `<tr><td height="${b.height}" style="height:${b.height}px;font-size:0;line-height:${b.height}px;mso-line-height-rule:exactly;">&#8202;</td></tr>`;
		case 'video': {
			const src = b.picture || (b.href && filmPicture(b.href));
			if (!b.href && !sketch) return '';
			const label = b.label || 'Watch the video';
			const link = `<a href="${esc(b.href || '#')}" target="_blank" style="color:${look.link};font-weight:bold;text-decoration:none;">&#9654;&nbsp; ${esc(label)}</a>`;
			const gap = '<div style="height:8px;line-height:8px;font-size:0;">&#8202;</div>';
			return cell((src ? picture(src, label, inside, { href: b.href, grow: stacks }) + gap : sketch ? ghost(b.href ? 'Choose a picture for the video' : 'Paste the video’s link', inside, 160) + gap : '') + words(link, look, { align: b.align || 'center' }), { pad });
		}
		case 'gallery': {
			const images = b.images.filter(i => i.src);
			const n = b.columns || 3;
			if (images.length) return cell(grid<Picture>(images, n, (i, w) => picture(i.src, i.alt, w, { href: i.href, grow: true }), inside), { pad });
			return sketch ? cell(grid([...Array(n)], n, (_i, w) => ghost('Picture', w, Math.min(130, w)), inside), { pad }) : '';
		}
		case 'quote':
			if (!b.text.trim() && !sketch) return '';
			return cell(
				`<table ${TABLE} width="100%" style="width:100%;"><tr><td style="border-left:4px solid ${look.button};padding:4px 0 4px 16px;">${words(`<em>${lines(b.text)}</em>`, look, { size: 18, line: 1.5, align: b.align })}${b.by ? words(`&mdash; ${esc(b.by)}`, look, { size: 13, color: look.muted, align: b.align }) : ''}</td></tr></table>`,
				{ pad }
			);
		case 'social': {
			const links = b.links.filter(l => l.url && l.name);
			const one = (l: { name: string; url: string }) => `<a href="${esc(l.url)}" target="_blank" style="color:${look.link};font-weight:bold;text-decoration:none;">${esc(l.name)}</a>`;
			const icon = (l: { name: string; url: string }) => `<a href="${esc(l.url)}" target="_blank" style="text-decoration:none;display:inline-block;padding:0 5px;"><img src="${look.art || ART}/icon/${iconOf(l.url)}-${b.look}.png" alt="${esc(l.name)}" width="32" height="32" style="display:inline-block;width:32px;height:32px;border:0;vertical-align:middle;font-size:12px;"></a>`;
			if (links.length && b.look) return cell(words(links.map(icon).join(''), look, { size: 14, align: b.align || 'center', line: 2.6 }), { pad });
			if (links.length) return cell(words(links.map(one).join(' &nbsp;&middot;&nbsp; '), look, { size: 14, align: b.align || 'center' }), { pad });
			return sketch ? cell(ghost('Add your social pages', inside, 40), { pad }) : '';
		}
		case 'products': {
			const items = b.items.filter(p => p.title || p.image);
			if (!items.length) return sketch ? cell(grid([1, 2], 2, (_i, w) => ghost('Product', w, Math.min(180, w)), inside), { pad }) : '';
			if ((b.columns || 2) > 1)
				return cell(grid<Product>(items, b.columns || 2, (p, w) => (p.image ? `${picture(p.image, p.title, w, { href: p.href, grow: true })}<div style="height:8px;line-height:8px;font-size:0;">&#8202;</div>` : '') + productWords(p, look, b.button, b.align || 'center'), inside), { pad });
			// One a line: the picture beside the words.
			const side = Math.min(140, Math.round(inside / 3));
			return items
				.map(p => cell(`<table ${TABLE} width="100%" style="width:100%;"><tr>${p.image ? `<td width="${side}" valign="middle" style="width:${side}px;padding-right:16px;">${picture(p.image, p.title, side, { href: p.href })}</td>` : ''}<td valign="middle">${productWords(p, look, b.button, b.align || 'left')}</td></tr></table>`, { pad }))
				.join('');
		}
		case 'coupon': {
			if (!b.code.trim() && !sketch) return '';
			const color = toneOf(b.color, look) || look.button;
			const inner = [
				b.text && words(lines(b.text), look, { align: 'center' }),
				words(`<strong style="letter-spacing:2px;">${esc(b.code.trim() || 'YOUR CODE')}</strong>`, look, { size: 24, line: 1.6, align: 'center', color }),
				b.note && words(lines(b.note), look, { size: 12, align: 'center', color: look.muted }),
			];
			return cell(`<table ${TABLE} width="100%" style="width:100%;border-collapse:separate;"><tr><td align="center" style="border:2px dashed ${color};border-radius:${look.radius}px;padding:14px 16px;">${inner.filter(Boolean).join('')}</td></tr></table>`, { pad });
		}
		case 'points': {
			const items = b.items.filter(p => p.title || p.text);
			const shown = items.length ? items : sketch ? [{ title: 'Your first point', text: 'Add your points in the settings.' }, { title: 'Your second point' }] : [];
			return shown.length ? cell(`<table ${TABLE} width="100%" style="width:100%;">${shown.map((p, i) => point(p, i, b, look)).join('')}</table>`, { pad }) : '';
		}
		case 'table': {
			const rows = b.rows.filter(r => r.some(c => c.trim()));
			if (!rows.length) return sketch ? cell(ghost('Fill in the table', inside, 90), { pad }) : '';
			const most = Math.max(...rows.map(r => r.length));
			// Light words: it's on a dark row.
			const dark = contrast(look.text, '#ffffff') < READABLE;
			const line = dark ? look.muted : LINE;
			const body = rows.map((r, i) => {
				const top = !!b.head && !i;
				const tint = b.stripes && !top && i % 2 === (b.head ? 0 : 1) && !dark ? '#f6f7f8' : '';
				const cells = Array.from({ length: most }, (_, c) => {
					const inner = words(top ? `<strong>${lines(r[c] || '')}</strong>` : lines(r[c] || ''), look, { size: b.size || 14, line: 1.45, align: b.ends && most > 1 && c === most - 1 ? 'right' : 'left', color: top ? look.heading : undefined });
					return `<td valign="top"${tint ? ` bgcolor="${tint}"` : ''} style="padding:9px 10px;border-bottom:${top ? 2 : 1}px solid ${line};${tint ? `background:${tint};` : ''}">${inner}</td>`;
				});
				return `<tr>${cells.join('')}</tr>`;
			});
			return cell(`<table border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;">${body.join('')}</table>`, { pad });
		}
		case 'menu': {
			const links = b.links.filter(l => l.label && (l.href || sketch));
			if (!links.length) return sketch ? cell(ghost('Add the links of your menu', inside, 40), { pad }) : '';
			const color = toneOf(b.color, look) || look.heading;
			return cell(words(links.map(l => `<a href="${esc(l.href || '#')}" target="_blank" style="display:inline-block;padding:4px 10px;color:${color};font-weight:bold;text-decoration:none;">${esc(l.label)}</a>`).join(' '), look, { size: b.size || 14, align: b.align || 'center' }), { pad });
		}
		case 'countdown': {
			if (!b.until && !sketch) return '';
			const back = toneOf(b.background, look) || look.button;
			const color = toneOf(b.color, look) || (contrast('#ffffff', back) >= READABLE ? '#ffffff' : '#111827');
			const above = b.text ? words(lines(b.text), look, { align: 'center' }) + '<div style="height:8px;line-height:8px;font-size:0;">&#8202;</div>' : '';
			if (sketch) return cell(above + counting(b, look, back, color), { pad, align: 'center' });
			const at = Math.floor(Date.parse(b.until!) / 1000);
			return cell(`${above}<img src="${look.art || ART}/left/${at}-${back.slice(1)}-${color.slice(1)}-${b.lang || 'en'}.png" alt="${esc(b.text || 'The time that is left')}" width="${COUNT_PX}" style="display:inline-block;width:${COUNT_PX}px;max-width:100%;height:auto;border:0;font-size:13px;">`, { pad, align: 'center' });
		}
		case 'footer':
			return footer(b, look);
	}
};

/** Behind a picture nobody chose a colour for: white words are easy to read on it, and it shows where pictures are off. */
const BEHIND = '#374151';
/** Between two cards, each side; and inside one. */
const GUTTER = 8;
const CARD = 8;
const classOf = (share: number) => `c${Math.round(share * 100)}`;

/** What a row's blocks are drawn with: its space, its colour, the look on it, and each column's px, class, card and look. */
export const frameOf = (row: Row, look: Look) => {
	const shares = sharesOf(row);
	const all = row.columns.flatMap(c => c.blocks);
	// A header alone is a bar from edge to edge.
	const bar = all.length > 0 && all.every(b => b.type === 'header');
	const sides = sidesOf(row.padding || (bar ? [0, 0] : [PAD, SIDE]));
	const own = toneOf(row.background, look) || (row.picture ? BEHIND : undefined);
	const width = look.width - sides[1] - sides[3];
	const on = own ? lookOn(look, own) : look;
	const many = shares.length > 1;
	return {
		sides,
		pad: px4(sides),
		width,
		back: own || look.card,
		look: on,
		valign: row.middle ? 'middle' : 'top',
		columns: shares.map((share, i) => {
			const c: Partial<Column> = row.columns[i] || {};
			const px = Math.floor(width * share);
			const back = toneOf(c.background, look);
			const inner = c.padding ?? CARD;
			return {
				px: back ? Math.max(40, px - GUTTER * 2 - inner * 2) : px,
				outer: px,
				share,
				name: many && !row.keep ? classOf(share) : '',
				look: back ? lookOn(look, back) : on,
				back: back || own || look.card,
				card: back ? { back, radius: c.radius ?? look.radius, padding: inner, gutter: GUTTER } : null,
			};
		}),
	};
};
/** How much of a colour lies over a picture: a colour most mail apps can see through, and Outlook leaves out. */
export const shadeOf = (row: Row, back: string) => (row.picture && row.shade ? `rgba(${rgb(back).join(',')},${row.shade / 100})` : '');
/** #rgb of a picture's address, safe inside style="". */
const behind = (src: string) => `background-image:url('${esc(src).replace(/'/g, '%27').replace(/[()]/g, c => (c === '(' ? '%28' : '%29'))}');background-size:cover;background-position:center;background-repeat:no-repeat;`;

/** Something not shown on one kind of screen. Outlook for Windows, which reads no such rule, is always a computer. */
const veil = (html: string, hide: Hide | undefined, tag: 'tr' | 'div') => {
	if (!hide || !html) return html;
	const inside = tag === 'tr' ? `<td style="padding:0;font-size:0;"><table ${TABLE} width="100%" style="width:100%;">${html}</table></td>` : html;
	if (hide === 'phone') return `<${tag} class="hp">${inside}</${tag}>`;
	return `<!--[if !mso]><!--><${tag} class="hc" style="display:none;">${inside}</${tag}><!--<![endif]-->`;
};

const drawRow = (row: Row, whole: Look, sketch?: boolean): string => {
	const { pad, back, width, valign, look, columns: cols } = frameOf(row, whole);
	// A phone's own row is never in Outlook for Windows, whose notes can't stand inside each other.
	const note = row.hide === 'computer' ? () => '' : mso;
	const many = cols.length > 1;
	const drawn = cols.map((c, i) => {
		const body = row.columns[i].blocks.map(b => veil(drawBlock(b, { look: c.look, px: c.px, stacks: many, sketch }), b.hide, 'tr')).join('');
		const table = `<table ${TABLE} width="100%" style="vertical-align:${valign};">${body || '<tr><td></td></tr>'}</table>`;
		const k = c.card;
		const held = k && (body || sketch) ? `<table ${TABLE} width="100%" style="width:100%;"><tr><td style="padding:${k.gutter}px;"><table ${TABLE} width="100%" bgcolor="${k.back}" style="width:100%;background:${k.back};border-radius:${k.radius}px;border-collapse:separate;"><tr><td style="padding:${k.padding}px;">${table}</td></tr></table></td></tr></table>` : table;
		return { ...c, body, held };
	});
	if (!drawn.some(c => c.body) && !row.picture) return '';
	// The last column first on a phone: written in that order, and read from right to left where they're side by side.
	const turned = !!row.reverse && many && !row.keep;
	const dir = turned ? 'rtl' : 'ltr';
	const order = turned ? [...drawn].reverse() : drawn;
	const columns = order.map((c, i) => `${note(`${i ? '</td>' : `<table ${TABLE} width="${width}"${turned ? ' dir="rtl"' : ''}><tr>`}<td valign="${valign}" width="${c.outer}" style="vertical-align:${valign};width:${c.outer}px;">`)}<div${c.name && ` class="${c.name}"`} style="display:inline-block;width:${row.keep && many ? `${Math.floor(c.share * 10000) / 100}%` : '100%'};vertical-align:${valign};font-size:0;text-align:left;direction:ltr;">${c.held}</div>`);
	const shade = shadeOf(row, back);
	const round = row.radius && !row.full ? `border-radius:${row.radius}px;` : '';
	const image = row.picture ? behind(row.picture) : '';
	const inside = `${columns.join('')}${note('</td></tr></table>')}`;
	const cellOf = (style: string, of: string) => `<td style="direction:${dir};font-size:0;${style}text-align:center;">${of}</td>`;
	const body = shade && !row.full ? cellOf(`${round}${row.full ? '' : image}padding:0;`, `<table ${TABLE} width="100%" style="width:100%;border-collapse:separate;"><tr>${cellOf(`${round}background:${shade};padding:${pad};`, inside)}</tr></table>`) : cellOf(`${round}${row.full ? '' : image}padding:${pad};`, inside);
	const colour = row.full && row.picture ? '' : `background:${back};`;
	const html = `${note(`<table align="center" ${TABLE} width="${look.width}" style="width:${look.width}px;" bgcolor="${back}"><tr><td style="line-height:0;font-size:0;mso-line-height-rule:exactly;">`)}<div style="${colour}margin:0 auto;max-width:${look.width}px;${round}"><table align="center" ${TABLE} width="100%"${colour && ` bgcolor="${back}"`} style="${colour}${round && `${round}border-collapse:separate;`}width:100%;"><tr>${body}</tr></table></div>${note('</td></tr></table>')}`;
	return veil(row.full ? `<table ${TABLE} width="100%" bgcolor="${back}" style="width:100%;background-color:${back};${image}"><tr><td align="center"${shade && ` style="background:${shade};"`}>${html}</td></tr></table>` : html, row.hide, 'div');
};

/** The footer an email without one gets. */
export const CLOSING: Row = { id: 'end', layout: '1', columns: [{ blocks: [{ id: 'footer', type: 'footer' }] }] };
export const closingRow = (look: Look): Row => ({ ...CLOSING, background: look.page });

/** Blank after the preview line, so the inbox doesn't carry on with the email's first words. */
const HUSH = '&#847;&zwnj;&nbsp;'.repeat(50);

/** Columns beside each other from 480 px, under each other on a phone, and what else a phone has of its own. */
const SHARES: Record<string, string> = { c33: '33.33%', c67: '66.66%' };
export const cssOf = (doc: EmailDoc, sketch?: boolean) => {
	const used = new Set(doc.rows.flatMap(r => (r.columns.length > 1 && !r.keep ? sharesOf(r).map(classOf) : [])));
	const columns = [...used].map(c => `.${c}{width:${SHARES[c] || `${c.slice(1)}%`}!important;max-width:${SHARES[c] || `${c.slice(1)}%`};}`).join('');
	const blocks = blocksOf(doc);
	const look = doc.settings.size || 15;
	const sizes = new Set(blocks.map(b => (b.type === 'heading' ? phoneSize(headingSize(b), b.phone) : b.type === 'text' ? phoneSize(b.size || look, b.phone) : undefined)).filter((n): n is number => !!n));
	const all = [...doc.rows, ...blocks];
	const phone = [
		'table.wide{width:100%!important;}td.wide{width:auto!important;}',
		...[...sizes].map(n => `.t${n}{font-size:${n}px!important;}`),
		// The designer shows what's hidden, marked; so do the small pictures of a design, where there's no phone.
		!sketch && all.some(x => x.hide === 'phone') && '.hp{display:none!important;}',
		!sketch && all.some(x => x.hide === 'computer') && 'div.hc{display:block!important;}tr.hc{display:table-row!important;}',
	]
		.filter(Boolean)
		.join('');
	return `#outlook a{padding:0;}body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}table,td{mso-table-lspace:0;mso-table-rspace:0;}img{-ms-interpolation-mode:bicubic;}${columns ? `@media only screen and (min-width:480px){${columns}}` : ''}@media only screen and (max-width:479px){${phone}}`;
};

/** The whole email, with people's details and the unsubscribe link still marked. */
export const drawEmail = (doc: EmailDoc, brand: Brand, o: { subject?: string; preview?: string; sketch?: boolean; /** Of an email: no footer is added. */ part?: boolean } = {}): string => {
	const look = lookOf(doc.settings, brand);
	const rows = doc.rows.map(r => drawRow(r, look, o.sketch));
	if (!o.part && !blocksOf(doc).some(b => b.type === 'footer')) rows.push(drawRow(closingRow(look), look));
	const body = rows.join('');
	// A price's ৳ alone doesn't make it Bangla.
	const lang = /[\u0980-\u09ff]/.test(body.replace(/৳/g, '')) ? 'bn' : 'en';
	return `<!doctype html>
<html lang="${lang}" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><title>${esc(o.subject || brand.name)}</title><!--[if !mso]><!--><meta http-equiv="X-UA-Compatible" content="IE=edge"><!--<![endif]--><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><style type="text/css">${cssOf(doc, o.sketch)}</style><!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]--></head>
<body style="margin:0;padding:0;word-spacing:normal;background:${look.page};" bgcolor="${look.page}">${o.preview ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:${look.page};mso-hide:all;">${esc(o.preview)}${HUSH}</div>` : ''}<div role="article" aria-roledescription="email" lang="${lang}" style="background:${look.page};padding:16px 0;">${body}</div></body></html>`;
};
