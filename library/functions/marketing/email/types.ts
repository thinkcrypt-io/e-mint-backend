/**
 * An email's design (docs/marketing/EMAIL_SMS.md E9, ES-11): rows of one to three columns, each a list of blocks. The one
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
} as const;
export type Layout = keyof typeof LAYOUTS;

export type Align = 'left' | 'center' | 'right';
/** [top and bottom, left and right] in px. */
export type Padding = [number, number];

type Base = { id: string; padding?: Padding; align?: Align };
export type Picture = { src: string; alt: string; href?: string };
export type Product = { title: string; image?: string; price?: string; was?: string; href?: string; /** The record it was picked from. */ record?: string };

export type HeaderBlock = Base & { type: 'header'; logo?: string; hideLogo?: boolean; logoHeight?: number; title?: string; background?: string; color?: string };
export type HeadingBlock = Base & { type: 'heading'; text: string; level?: 1 | 2 | 3; color?: string };
/** `html` holds only clean.ts TAGS. */
export type TextBlock = Base & { type: 'text'; html: string; size?: number; color?: string };
/** `width`: % of the column. */
export type ImageBlock = Base & { type: 'image'; src?: string; alt: string; href?: string; width?: number; radius?: number };
export type ButtonBlock = Base & { type: 'button'; label: string; href?: string; background?: string; color?: string; radius?: number; wide?: boolean };
export type DividerBlock = Base & { type: 'divider'; color?: string; thickness?: number };
export type SpaceBlock = Base & { type: 'space'; height: number };
export type VideoBlock = Base & { type: 'video'; href?: string; picture?: string; label?: string };
export type GalleryBlock = Base & { type: 'gallery'; images: Picture[]; columns?: 2 | 3 };
export type QuoteBlock = Base & { type: 'quote'; text: string; by?: string };
export type SocialBlock = Base & { type: 'social'; links: { name: string; url: string }[] };
export type ProductsBlock = Base & { type: 'products'; items: Product[]; columns?: 1 | 2 | 3; button?: string };
export type CouponBlock = Base & { type: 'coupon'; code: string; text?: string; note?: string; color?: string };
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
	| FooterBlock;
export type BlockType = Block['type'];

export type Row = { id: string; layout: Layout; background?: string; padding?: Padding; middle?: boolean; columns: { blocks: Block[] }[] };

export type EmailSettings = { width?: number; font?: string; page?: string; card?: string; text?: string; heading?: string; link?: string; button?: string; buttonText?: string };

export type EmailDoc = { version: typeof DOC_VERSION; settings: EmailSettings; rows: Row[] };

/** Every block as it's read: rows down, columns across. */
export const blocksOf = (doc: EmailDoc): Block[] => doc.rows.flatMap(r => r.columns.flatMap(c => c.blocks));
