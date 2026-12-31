import { FONTS, LAYOUTS, blocksOf, type Block, type Brand, type EmailDoc, type EmailSettings, type FooterBlock, type Picture, type Product, type Row } from './types.js';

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

export type Look = Brand & { width: number; stack: string; muted: string };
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

export const lookOf = (s: EmailSettings, b: Brand): Look => {
	const own: any = Object.fromEntries((['page', 'card', 'text', 'heading', 'link', 'button', 'buttonText', 'font'] as const).filter(k => s[k]).map(k => [k, s[k]]));
	const look = { ...b, ...own };
	return { ...look, width: s.width || 600, muted: MUTED, stack: (FONTS[look.font] || FONTS.sans).stack };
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
	const price = [p.price && `<strong>${esc(p.price)}</strong>`, p.was && `<span style="color:${look.muted};text-decoration:line-through;">${esc(p.was)}</span>`].filter(Boolean).join(' &nbsp;');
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

const padOf = (b: Block) => (b.padding ? `${b.padding[0]}px ${b.padding[1]}px` : undefined);

/** Where a picture will be, in the designer. */
const ghost = (label: string, px: number, tall: number) =>
	`<div style="box-sizing:border-box;width:100%;max-width:${px}px;height:${tall}px;margin:0 auto;border:1px dashed #9ca3af;border-radius:4px;background:#f3f4f6;color:#4b5563;font:13px/${tall - 2}px Helvetica,Arial,sans-serif;text-align:center;overflow:hidden;">${label}</div>`;

/** The spacing a block has when it doesn't choose its own: [top and bottom, left and right]. */
export const paddingOf = (b: Block): [number, number] => b.padding || (b.type === 'header' ? [18, SIDE + PAD] : [PAD, PAD]);

/** A block as the rows of its column's table; '' when there's nothing to show yet. */
export const drawBlock = (b: Block, { look, px, stacks, sketch }: Ctx): string => {
	const pad = padOf(b);
	const inside = Math.max(40, Math.round(px - paddingOf(b)[1] * 2));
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
			const size = { 1: 28, 2: 22, 3: 18 }[level];
			const h = `<h${level} style="margin:0;font-size:${size}px;line-height:1.3;font-weight:bold;">${lines(b.text)}</h${level}>`;
			return cell(words(h, look, { size, line: 1.3, color: toneOf(b.color, look) || look.heading, align: b.align }), { pad });
		}
		case 'text':
			return b.html || sketch ? cell(words(styled(b.html, look), look, { size: b.size, color: toneOf(b.color, look), align: b.align }), { pad }) : '';
		case 'image':
			if (!b.src) return sketch ? cell(ghost('Choose a picture', inside, Math.min(220, Math.round(inside * 0.45))), { pad }) : '';
			return cell(picture(b.src, b.alt, Math.round((inside * (b.width || 100)) / 100), { href: b.href, radius: b.radius, grow: stacks && !b.width }), { pad, align: b.align || 'center' });
		case 'button':
			if (!sketch && !(b.label.trim() && b.href)) return '';
			return cell(button(b.label, b.href || '#', look, { ...b, background: toneOf(b.background, look), color: toneOf(b.color, look) }), { pad, align: b.align || 'center' });
		case 'divider': {
			const rule = `border-top:${b.thickness || 1}px solid ${toneOf(b.color, look) || LINE};`;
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
		case 'footer':
			return footer(b, look);
	}
};

/** What a row's blocks are drawn with: its space, its colour, the look on it, and each column's px and class. */
export const frameOf = (row: Row, look: Look) => {
	const shares = LAYOUTS[row.layout];
	const all = row.columns.flatMap(c => c.blocks);
	// A header alone is a bar from edge to edge.
	const bar = all.length > 0 && all.every(b => b.type === 'header');
	const [down, side] = row.padding || (bar ? [0, 0] : [PAD, SIDE]);
	const own = toneOf(row.background, look);
	const width = look.width - side * 2;
	return {
		down,
		side,
		width,
		back: own || look.card,
		look: own ? lookOn(look, own) : look,
		valign: row.middle ? 'middle' : 'top',
		columns: shares.map(share => ({ px: Math.floor(width * share), name: shares.length > 1 ? `c${Math.round(share * 100)}` : '' })),
	};
};

const drawRow = (row: Row, whole: Look, sketch?: boolean): string => {
	const { down, side, back, width, valign, look, columns: cols } = frameOf(row, whole);
	const columns = cols.map(({ px, name }, i) => {
		const body = row.columns[i].blocks.map(b => drawBlock(b, { look, px, stacks: cols.length > 1, sketch })).join('');
		return {
			body,
			html: `${mso(`${i ? '</td>' : `<table ${TABLE} width="${width}"><tr>`}<td valign="${valign}" width="${px}" style="vertical-align:${valign};width:${px}px;">`)}<div${name && ` class="${name}"`} style="display:inline-block;width:100%;vertical-align:${valign};font-size:0;text-align:left;direction:ltr;"><table ${TABLE} width="100%" style="vertical-align:${valign};">${body || '<tr><td></td></tr>'}</table></div>`,
		};
	});
	if (!columns.some(c => c.body)) return '';
	return `${mso(`<table align="center" ${TABLE} width="${look.width}" style="width:${look.width}px;" bgcolor="${back}"><tr><td style="line-height:0;font-size:0;mso-line-height-rule:exactly;">`)}<div style="background:${back};margin:0 auto;max-width:${look.width}px;"><table align="center" ${TABLE} width="100%" bgcolor="${back}" style="background:${back};width:100%;"><tr><td style="direction:ltr;font-size:0;padding:${down}px ${side}px;text-align:center;">${columns.map(c => c.html).join('')}${mso('</td></tr></table>')}</td></tr></table></div>${mso('</td></tr></table>')}`;
};

/** The footer an email without one gets. */
export const CLOSING: Row = { id: 'end', layout: '1', columns: [{ blocks: [{ id: 'footer', type: 'footer' }] }] };
export const closingRow = (look: Look): Row => ({ ...CLOSING, background: look.page });

/** Blank after the preview line, so the inbox doesn't carry on with the email's first words. */
const HUSH = '&#847;&zwnj;&nbsp;'.repeat(50);

/** Columns beside each other from 480 px, under each other on a phone. */
const COLUMNS: Record<string, string> = { c33: '33.33%', c50: '50%', c67: '66.66%' };
export const cssOf = (doc: EmailDoc) => {
	const used = new Set(doc.rows.flatMap(r => (LAYOUTS[r.layout].length > 1 ? LAYOUTS[r.layout].map(share => `c${Math.round(share * 100)}`) : [])));
	const columns = [...used].map(c => `.${c}{width:${COLUMNS[c]}!important;max-width:${COLUMNS[c]};}`).join('');
	return `#outlook a{padding:0;}body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}table,td{mso-table-lspace:0;mso-table-rspace:0;}img{-ms-interpolation-mode:bicubic;}${columns ? `@media only screen and (min-width:480px){${columns}}` : ''}@media only screen and (max-width:479px){table.wide{width:100%!important;}td.wide{width:auto!important;}}`;
};

/** The whole email, with people's details and the unsubscribe link still marked. */
export const drawEmail = (doc: EmailDoc, brand: Brand, o: { subject?: string; preview?: string; sketch?: boolean } = {}): string => {
	const look = lookOf(doc.settings, brand);
	const rows = doc.rows.map(r => drawRow(r, look, o.sketch));
	if (!blocksOf(doc).some(b => b.type === 'footer')) rows.push(drawRow(closingRow(look), look));
	const body = rows.join('');
	// A price's ৳ alone doesn't make it Bangla.
	const lang = /[\u0980-\u09ff]/.test(body.replace(/৳/g, '')) ? 'bn' : 'en';
	return `<!doctype html>
<html lang="${lang}" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><title>${esc(o.subject || brand.name)}</title><!--[if !mso]><!--><meta http-equiv="X-UA-Compatible" content="IE=edge"><!--<![endif]--><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><style type="text/css">${cssOf(doc)}</style><!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]--></head>
<body style="margin:0;padding:0;word-spacing:normal;background:${look.page};" bgcolor="${look.page}">${o.preview ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:${look.page};mso-hide:all;">${esc(o.preview)}${HUSH}</div>` : ''}<div role="article" aria-roledescription="email" lang="${lang}" style="background:${look.page};padding:16px 0;">${body}</div></body></html>`;
};
