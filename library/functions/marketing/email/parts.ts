import type { Row } from './types.js';

/** What the ready designs (starters.ts) and the ready sections (sections.ts) are written with. */

export type Lang = 'en' | 'bn';
/** English, Bangla. */
export type T = (en: string, bn: string) => string;
export const inLang =
	(lang: Lang): T =>
	(en, bangla) =>
		lang === 'bn' ? bangla : en;

/** Blocks and rows without their ids, which are numbered at the end. */
export const row = (blocks: any[], o: any = {}): Row => ({ layout: '1', ...o, columns: [{ blocks }] }) as any;
/** A column is its blocks, or a card: { blocks, background… }. */
export const cols = (layout: Row['layout'], columns: any[], o: any = {}): Row => ({ layout, ...o, columns: columns.map(c => (Array.isArray(c) ? { blocks: c } : c)) }) as any;
export const heading = (text: string, o: any = {}) => ({ type: 'heading', text, level: 2, ...o });
export const words = (html: string, o: any = {}) => ({ type: 'text', html, ...o });
export const picture = (alt: string, o: any = {}) => ({ type: 'image', alt, ...o });
export const button = (label: string, o: any = {}) => ({ type: 'button', label, ...o });
export const p = (...lines: string[]) => lines.map(l => `<p>${l}</p>`).join('');
export const mid = { align: 'center' };
/** A band in the brand's colour, and in a light tint of it. */
export const band = { background: 'brand', padding: [24, 16] };
export const soft = { background: 'soft', padding: [16, 16] };
export const bn = (n: number) => String(n).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]);

export const numbered = (rows: Row[]): Row[] => {
	let n = 0;
	return rows.map(r => ({ ...r, id: `r${++n}`, columns: r.columns.map(c => ({ ...c, blocks: c.blocks.map((b: any) => ({ ...b, id: `b${++n}` })) })) })) as Row[];
};

const BLANK = /\[[^\[\]\n]{1,80}\]/g;
export const blanksOf = (text: string) => text.match(BLANK) || [];
/** The same blank however it's typed. */
export const sameBlank = (b: string) => b.toLowerCase().normalize('NFC');
