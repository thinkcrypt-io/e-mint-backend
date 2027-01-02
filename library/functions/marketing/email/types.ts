/**
 * An email's design (docs/marketing/EMAIL_SMS.md E9, ES-11): rows of one to four columns, each a list of blocks. The one
 * format the designer, the ready designs, the AI tools and the renderer share. Not a free canvas on purpose: nothing it
 * can hold breaks in Outlook or on a phone.
 *
 * A colour, font or logo left out is the brand's (brand.ts), so changing the brand changes every email that didn't
 * choose its own.
 */

export const DOC_VERSION = 1;

/** The fonts mail apps have, by key: a web font isn't shown by most of them. */
export const FONTS: Record<string, { label: string; stack: string }> = {
	sans: { label: 'Clean (Helvetica, Arial)', stack: "'Helvetica Neue',Helvetica,Arial,sans-serif" },
	system: { label: 'System (the reader’s own)', stack: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif" },
	serif: { label: 'Classic (Georgia)', stack: "Georgia,'Times New Roman',serif" },
	friendly: { label: 'Friendly (Trebuchet, Verdana)', stack: "'Trebuchet MS',Verdana,sans-serif" },
	mono: { label: 'Typewriter (Courier)', stack: "'Courier New',Courier,monospace" },
	book: { label: 'Bookish (Palatino)', stack: "'Palatino Linotype',Palatino,'Book Antiqua',Georgia,serif" },
	wide: { label: 'Wide (Verdana)', stack: 'Verdana,Geneva,sans-serif' },
	tight: { label: 'Compact (Tahoma)', stack: 'Tahoma,Geneva,Verdana,sans-serif' },
	bold: { label: 'Poster (Impact)', stack: "Impact,Haettenschweiler,'Arial Narrow Bold',sans-serif" },
};

/** What an email gets when its design doesn't choose its own (brand.ts makes it). */
export type Brand = {
	name: string;
	address: string;
	website?: string;
	logo?: string;
	logoHeight: number;
	header: string;
	headerText: string;
	page: string;
	card: string;
	text: string;
	heading: string;
	link: string;
	button: string;
	buttonText: string;
	/** A key of FONTS. */
	font: string;
	/** Corners of buttons and boxes, in px. */
	radius: number;
	/** The footer's words: why they get it, and the word they unsubscribe with. */
	why?: string;
	unsubscribe?: string;
	/** Its social pages, for a new social block. */
	social?: { name: string; url: string }[];
	/** Where a product opens, with {id} in it. */
	products?: string;
	/** Where the social icons and the countdown come from (routes-public/emailArt.ts). */
	art?: string;
};

/** Colours that follow the brand: its own, the words on it, and a light tint of it. Anything else is #hex. */
export const TONES = ['brand', 'onBrand', 'soft'] as const;

/** Each layout's column widths, of 1. */
export const LAYOUTS = {
	'1': [1],
	'1-1': [1 / 2, 1 / 2],
	'1-2': [1 / 3, 2 / 3],
	'2-1': [2 / 3, 1 / 3],
	'1-1-1': [1 / 3, 1 / 3, 1 / 3],
	'1-3': [1 / 4, 3 / 4],
	'3-1': [3 / 4, 1 / 4],
	'1-1-1-1': [1 / 4, 1 / 4, 1 / 4, 1 / 4],
} as const;
export type Layout = keyof typeof LAYOUTS;
/** A column is never narrower than this, in % of its row. */
export const NARROWEST = 15;

export type Align = 'left' | 'center' | 'right';
/** [top and bottom, left and right] in px, or each side: [top, right, bottom, left]. */
export type Padding = [number, number] | [number, number, number, number];
export type Sides = [number, number, number, number];
export const sidesOf = (p: Padding): Sides => (p.length === 4 ? p : [p[0], p[1], p[0], p[1]]);
/** Where something isn't shown. */
export type Hide = 'phone' | 'computer';

type Base = { id: string; padding?: Padding; align?: Align; hide?: Hide };
export type Picture = { src: string; alt: string; href?: string };
export type Product = { title: string; image?: string; price?: string; was?: string; href?: string; /** The record it was picked from. */ record?: string };

/** `size` and `phone` in px (on a phone; else the same, or smaller when it's big), `line` in % of the size. */
type Letters = { size?: number; phone?: number; line?: number };

export type HeaderBlock = Base & { type: 'header'; logo?: string; hideLogo?: boolean; logoHeight?: number; title?: string; background?: string; color?: string };
export type HeadingBlock = Base & { type: 'heading'; text: string; level?: 1 | 2 | 3; color?: string } & Letters & { /** Between letters, in px. */ spacing?: number; thin?: boolean; caps?: boolean };
/** `html` holds only clean.ts TAGS. */
export type TextBlock = Base & { type: 'text'; html: string; color?: string } & Letters;
/** `width`: % of the column. */
export type ImageBlock = Base & { type: 'image'; src?: string; alt: string; href?: string; width?: number; radius?: number };
export type ButtonBlock = Base & { type: 'button'; label: string; href?: string; background?: string; color?: string; radius?: number; wide?: boolean; size?: 's' | 'm' | 'l'; /** A line around it instead of a colour in it. */ outline?: boolean };
export type DividerBlock = Base & { type: 'divider'; color?: string; thickness?: number; style?: 'dashed' | 'dotted' };
export type SpaceBlock = Base & { type: 'space'; height: number };
export type VideoBlock = Base & { type: 'video'; href?: string; picture?: string; label?: string };
export type GalleryBlock = Base & { type: 'gallery'; images: Picture[]; columns?: 2 | 3 };
export type QuoteBlock = Base & { type: 'quote'; text: string; by?: string };
export type SocialBlock = Base & { type: 'social'; links: { name: string; url: string }[]; /** Words when left out. */ look?: 'color' | 'dark' | 'light' };
export type ProductsBlock = Base & { type: 'products'; items: Product[]; columns?: 1 | 2 | 3; button?: string };
export type CouponBlock = Base & { type: 'coupon'; code: string; text?: string; note?: string; color?: string };
/** Short points under each other: a small picture or an emoji beside each, or its number. */
export type Point = { icon?: string; image?: string; title: string; text?: string };
export type PointsBlock = Base & { type: 'points'; items: Point[]; numbers?: boolean; color?: string };
/** `head`: the first row is headings. `ends`: the last column is at the right, for prices. */
export type TableBlock = Base & { type: 'table'; rows: string[][]; head?: boolean; stripes?: boolean; ends?: boolean; size?: number };
export type MenuBlock = Base & { type: 'menu'; links: { label: string; href?: string }[]; color?: string; size?: number };
/** Counts down to `until` (an ISO time) as it is when the email is opened. `lang`: of the words under the numbers. */
export type CountdownBlock = Base & { type: 'countdown'; until?: string; text?: string; color?: string; background?: string; lang?: 'en' | 'bn' };
/** The business's name and address and the unsubscribe link are always in it; an email without one gets a plain one. */
export type FooterBlock = Base & { type: 'footer'; html?: string; why?: string; unsubscribe?: string; color?: string };

export type Block =
	| HeaderBlock
	| HeadingBlock
	| TextBlock
	| ImageBlock
	| ButtonBlock
	| DividerBlock
	| SpaceBlock
	| VideoBlock
	| GalleryBlock
	| QuoteBlock
	| SocialBlock
	| ProductsBlock
	| CouponBlock
	| PointsBlock
	| TableBlock
	| MenuBlock
	| CountdownBlock
	| FooterBlock;
export type BlockType = Block['type'];

/** One with a background is a card, with `padding` px inside it. */
export type Column = { blocks: Block[]; background?: string; radius?: number; padding?: number };
export type Row = {
	id: string;
	layout: Layout;
	/** The columns' own widths in %, 100 together; the layout's when left out. */
	widths?: number[];
	background?: string;
	/** Behind the blocks. `background` shows where it can't, and decides the words' colour. */
	picture?: string;
	/** How much of `background` lies over the picture, in %. */
	shade?: number;
	/** Its background goes to both edges of the window. */
	full?: boolean;
	radius?: number;
	padding?: Padding;
	middle?: boolean;
	hide?: Hide;
	/** On a phone the last column comes first. */
	reverse?: boolean;
	/** On a phone the columns stay beside each other. */
	keep?: boolean;
	columns: Column[];
};
/** Each column's share of its row, of 1. */
export const sharesOf = (row: Pick<Row, 'layout' | 'widths'>): number[] => (row.widths ? row.widths.map(w => w / 100) : [...LAYOUTS[row.layout]]);

/** `size`: of the words, in px. */
export type EmailSettings = { width?: number; size?: number; radius?: number; headingFont?: string; font?: string; page?: string; card?: string; text?: string; heading?: string; link?: string; button?: string; buttonText?: string };

export type EmailDoc = { version: typeof DOC_VERSION; settings: EmailSettings; rows: Row[] };

/** Every block as it's read: rows down, columns across. */
export const blocksOf = (doc: EmailDoc): Block[] => doc.rows.flatMap(r => r.columns.flatMap(c => c.blocks));
