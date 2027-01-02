import { TenancyError } from '../../tenancy.function.js';
import { cleanColor, cleanImage, cleanLink, cleanWords } from './clean.js';
import { DOC_VERSION, FONTS, LAYOUTS, NARROWEST, TONES, blocksOf, type BlockType, type EmailDoc } from './types.js';

/**
 * A design as it's saved (docs/marketing/EMAIL_SMS.md ES-11): checked and cleaned, or a 400 naming what's wrong and where.
 * Something unfinished — a button with no link yet, an empty picture — is fine here, so a draft can save itself;
 * checks.ts says what's still missing before it's sent.
 */

export type DocIssue = { path: string; message: string };

export class EmailDocError extends TenancyError {
	/** Sent with the 400 (tenancy `handle`). */
	extra: { issues: DocIssue[] };
	constructor(issues: DocIssue[]) {
		const [first] = issues;
		super(400, `${first.message}${first.path ? ` (${first.path})` : ''}`, 'email_design');
		this.extra = { issues: issues.slice(0, 20) };
	}
}

const MAX = { rows: 80, blocks: 40, all: 200, words: 20_000 };
const ID = /^[\w-]{1,40}$/;
const NOTHING = Symbol('nothing');

type Check = (raw: any) => any;
const bad = (message: string): never => {
	throw message;
};
const words = (max: number): Check => v => (typeof v !== 'string' ? bad('This has to be text.') : v.length > max ? bad(`This can be ${max} characters at most.`) : v.replace(/\r\n?/g, '\n'));
const html: Check = v => cleanWords(words(MAX.words)(v));
const whole = (min: number, max: number): Check => v => (Number.isInteger(v) && v >= min && v <= max ? v : bad(`This is a whole number from ${min} to ${max}.`));
const oneOf = (...values: any[]): Check => v => (values.includes(v) ? v : bad(`This is one of ${values.join(', ')}.`));
const yes: Check = v => (typeof v === 'boolean' ? v : bad('This is true or false.'));
const color: Check = v => cleanColor(v) ?? bad('A colour is written like #1f2937.');
/** …or one of the brand's (TONES). */
const tone: Check = v => ((TONES as readonly string[]).includes(v) ? v : color(v));
const link: Check = v => cleanLink(v) ?? bad(String(v).includes('{{') ? 'A link can’t have a person’s details in it.' : 'A link starts with https://, like https://yourshop.com.');
const image: Check = v => cleanImage(v) ?? bad('A picture’s address starts with https://.');
const padding: Check = v => (Array.isArray(v) && (v.length === 2 || v.length === 4) && v.every(n => Number.isInteger(n) && n >= 0 && n <= 160) ? [...v] : bad('Space around is two whole numbers from 0 to 160, or four: top, right, bottom, left.'));
const HIDE = oneOf('phone', 'computer');
/** A time, in any form a date is written in; kept as ISO. */
const time: Check = v => {
	const at = typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v) : null;
	return at && Number.isFinite(at.getTime()) && at.getTime() < Date.now() + 3 * 365 * 86_400_000 ? at.toISOString() : bad('The time is written like 2027-01-31T18:00:00Z, three years ahead at most.');
};
const cells: Check = v => {
	if (!Array.isArray(v) || v.some(r => !Array.isArray(r))) return bad('A table is a list of rows, each a list of words.');
	if (v.length > 40) return bad('A table can have 40 rows at most.');
	if (v.some(r => r.length > 5)) return bad('A table can have 5 columns at most.');
	return v.map(r => r.map((c: any) => words(300)(c ?? '')));
};
const record: Check = v => (typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) ? v : bad('This isn’t a record.'));

/** Fields always there, empty when nothing's given, so an editor can rely on them. */
type Fields = Record<string, Check>;
const list = (max: number, fields: Fields, always: Record<string, any> = {}): Check => v => {
	if (!Array.isArray(v)) return bad('This is a list.');
	if (v.length > max) return bad(`This can have ${max} at most.`);
	return v.map((item, i) => {
		try {
			return { ...always, ...take(item, fields) };
		} catch (e: any) {
			if (typeof e !== 'string') throw e;
			return bad(`Number ${i + 1}: ${e}`);
		}
	});
};

/** One object's known fields, checked. Throws the first problem as text. */
const take = (raw: any, fields: Fields): any => {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('This is an object.');
	const out: any = {};
	for (const key of Object.keys(raw)) if (!Object.prototype.hasOwnProperty.call(fields, key)) bad(`“${key.slice(0, 40)}” isn’t a setting here.`);
	for (const [key, check] of Object.entries(fields)) {
		const v = raw[key];
		if (v !== undefined && v !== null && v !== '') out[key] = check(v);
	}
	return out;
};

const ALIGN = oneOf('left', 'center', 'right');
const LETTERS: Fields = { size: whole(11, 80), phone: whole(11, 60), line: whole(90, 240) };
export const BLOCKS: Record<BlockType, { fields: Fields; always?: Record<string, any> }> = {
	header: { fields: { logo: image, hideLogo: yes, logoHeight: whole(16, 160), title: words(200), background: tone, color: tone } },
	heading: { fields: { text: words(500), level: oneOf(1, 2, 3), color: tone, ...LETTERS, spacing: whole(-3, 12), thin: yes, caps: yes }, always: { text: '' } },
	text: { fields: { html, color: tone, ...LETTERS }, always: { html: '' } },
	image: { fields: { src: image, alt: words(300), href: link, width: whole(5, 100), radius: whole(0, 60) }, always: { alt: '' } },
	button: { fields: { label: words(120), href: link, background: tone, color: tone, radius: whole(0, 60), wide: yes, size: oneOf('s', 'm', 'l'), outline: yes }, always: { label: '' } },
	divider: { fields: { color: tone, thickness: whole(1, 12), style: oneOf('dashed', 'dotted') } },
	space: { fields: { height: whole(4, 200) }, always: { height: 24 } },
	video: { fields: { href: link, picture: image, label: words(120) } },
	gallery: { fields: { images: list(18, { src: image, alt: words(300), href: link }, { alt: '' }), columns: oneOf(2, 3) }, always: { images: [] } },
	quote: { fields: { text: words(2000), by: words(200) }, always: { text: '' } },
	social: { fields: { links: list(10, { name: words(40), url: link }, { name: '' }), look: oneOf('color', 'dark', 'light') }, always: { links: [] } },
	products: { fields: { items: list(12, { title: words(200), image, price: words(40), was: words(40), href: link, record }, { title: '' }), columns: oneOf(1, 2, 3), button: words(60) }, always: { items: [] } },
	coupon: { fields: { code: words(60), text: words(300), note: words(300), color: tone }, always: { code: '' } },
	points: { fields: { items: list(12, { icon: words(16), image, title: words(200), text: words(600) }, { title: '' }), numbers: yes, color: tone }, always: { items: [] } },
	table: { fields: { rows: cells, head: yes, stripes: yes, ends: yes, size: whole(11, 24) }, always: { rows: [] } },
	menu: { fields: { links: list(8, { label: words(40), href: link }, { label: '' }), color: tone, size: whole(11, 24) }, always: { links: [] } },
	countdown: { fields: { until: time, text: words(300), color: tone, background: tone, lang: oneOf('en', 'bn') } },
	footer: { fields: { html, why: words(300), unsubscribe: words(60), color: tone } },
};

const SETTINGS: Fields = { width: whole(480, 700), size: whole(12, 22), radius: whole(0, 60), font: oneOf(...Object.keys(FONTS)), headingFont: oneOf(...Object.keys(FONTS)), page: color, card: color, text: color, heading: color, link: color, button: color, buttonText: color };

const ROW: Fields = { background: tone, picture: image, shade: whole(0, 90), full: yes, radius: whole(0, 60), padding, middle: yes, hide: HIDE, reverse: yes, keep: yes };
const COLUMN: Fields = { background: tone, radius: whole(0, 60), padding: whole(0, 60) };
const widthsOf = (count: number): Check => v =>
	Array.isArray(v) && v.length === count && count > 1 && v.every(n => Number.isInteger(n) && n >= NARROWEST) && v.reduce((a, n) => a + n, 0) === 100 ? [...v] : bad(`The columns’ widths are whole numbers from ${NARROWEST}, 100 together.`);

/** The design to save, or EmailDocError with every problem found. */
export const checkDoc = (input: any): EmailDoc => {
	const issues: DocIssue[] = [];
	const at = <T>(path: string, run: () => T): T | typeof NOTHING => {
		try {
			return run();
		} catch (e) {
			if (typeof e !== 'string') throw e;
			issues.push({ path, message: e });
			return NOTHING;
		}
	};
	const ids = new Set<string>();
	const idOf = (raw: any) => {
		if (typeof raw?.id !== 'string' || !ID.test(raw.id)) return bad('Every row and block needs its own id.');
		if (ids.has(raw.id)) return bad(`The id “${raw.id}” is used twice.`);
		ids.add(raw.id);
		return raw.id;
	};
	if (!input || typeof input !== 'object' || Array.isArray(input)) throw new EmailDocError([{ path: '', message: 'There’s no design in this.' }]);
	if (input.version !== undefined && input.version !== DOC_VERSION) throw new EmailDocError([{ path: 'version', message: 'This design was made by a newer version of Mint.' }]);
	if (!Array.isArray(input.rows)) throw new EmailDocError([{ path: 'rows', message: 'A design is a list of rows.' }]);
	if (input.rows.length > MAX.rows) throw new EmailDocError([{ path: 'rows', message: `An email can have ${MAX.rows} rows at most.` }]);

	const settings = at('settings', () => take(input.settings ?? {}, SETTINGS));
	const block = (raw: any, path: string) =>
		at(path, () => {
			const type = raw?.type as BlockType;
			if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(BLOCKS, type)) return bad(`There’s no “${String(type).slice(0, 40)}” block. Use one of ${Object.keys(BLOCKS).join(', ')}.`);
			const { fields, always } = BLOCKS[type];
			const { id: _id, type: _type, ...rest } = raw;
			return { id: idOf(raw), type, ...always, ...take(rest, { ...fields, padding, align: ALIGN, hide: HIDE }) };
		});
	const rows = input.rows.map((raw: any, r: number) => {
		const path = `row ${r + 1}`;
		return at(path, () => {
			const { id: _id, layout = '1', columns, ...rest } = raw && typeof raw === 'object' ? raw : ({} as any);
			const id = idOf(raw);
			if (!Object.prototype.hasOwnProperty.call(LAYOUTS, layout)) return bad(`A row’s layout is one of ${Object.keys(LAYOUTS).join(', ')}.`);
			const count = LAYOUTS[layout as keyof typeof LAYOUTS].length;
			if (!Array.isArray(columns) || columns.length !== count) return bad(`This row needs ${count} column${count === 1 ? '' : 's'}.`);
			return {
				id,
				layout,
				...take(rest, { ...ROW, widths: widthsOf(count) }),
				columns: columns.map((c: any, i: number) => {
					if (!Array.isArray(c?.blocks)) return bad(`Column ${i + 1} has no list of blocks.`);
					if (c.blocks.length > MAX.blocks) return bad(`A column can have ${MAX.blocks} blocks at most.`);
					const { blocks: _blocks, ...own } = c;
					return { ...take(own, COLUMN), blocks: c.blocks.map((b: any, n: number) => block(b, `${path}, ${count > 1 ? `column ${i + 1}, ` : ''}block ${n + 1}`)) };
				}),
			};
		});
	});
	if (issues.length) throw new EmailDocError(issues);
	const doc = { version: DOC_VERSION, settings, rows } as EmailDoc;
	const all = blocksOf(doc);
	if (all.length > MAX.all) throw new EmailDocError([{ path: '', message: `An email can have ${MAX.all} blocks at most.` }]);
	if (all.filter(b => b.type === 'footer').length > 1) throw new EmailDocError([{ path: '', message: 'An email has one footer.' }]);
	return doc;
};
