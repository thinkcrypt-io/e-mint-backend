/**
 * PDF layout without AI (docs/doc-extraction DX-02). pdf.js gives words with positions; this turns them into
 * headings, paragraphs, lists, tables and key-value pairs:
 *
 * 1. Words → lines by baseline, lines → cells where a gap is a column gap: much wider than the line's own word
 *    spacing, or a jump in the order the file writes its text (a two-column page writes one column, then the other).
 * 2. Repeated lines in the top and bottom margins (running headers, footers, page numbers) are dropped (document-wide).
 * 3. Two-column pages are read left column, then right, between full-width lines such as titles.
 * 4. Runs of aligned multi-cell lines become tables ("Label:  value" pairs become key-value blocks).
 * 5. Other lines become headings (bigger than the body text, or bold on their own line), list items and paragraphs.
 *
 * Rotated text (watermarks, side notes) is left out.
 */
import type { Block } from '../types.js';
import { bijoyFontNamed, convert } from '../bijoy.js';

type Item = { str: string; x0: number; x1: number; y: number; size: number; bold: boolean; i: number };
export type Cell = { text: string; x0: number; x1: number; bold: boolean };
export type Line = { cells: Cell[]; text: string; x0: number; x1: number; y: number; size: number; bold: boolean };
export type PageLines = { page: number; width: number; height: number; lines: Line[]; chars: number; bijoy?: number };

/** A line starting with a bullet or a number/letter and a dot or bracket. Symbol fonts' bullets live in U+F0xx. */
const BULLET = /^\s*(?:[•●▪◦‣∙·■□▫➢➤►✓✔\-–—*\uF0A7\uF0B7\uF076\uF0D8\uF0FC]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?[০-৯]{1,3}[.)।])\s+/;
const ORDERED = /^\s*\(?(?:\d{1,3}|[a-zA-Z]|[০-৯]{1,3})[.)।]\s+/;
const SENTENCE_END = /[.!?:।]["'’”)\]]?$/u;

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)];
};
const roundSize = (s: number) => Math.round(s * 2) / 2;
const mult = (m: number[], n: number[]) => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];

/** One page's lines, top to bottom, in page units with y growing downwards. */
export const readPageLines = async (pdf: any, n: number): Promise<PageLines> => {
	const page = await pdf.getPage(n);
	try {
		const vp = page.getViewport({ scale: 1 });
		const tc = await page.getTextContent();
		// Bold is only known once the page's fonts are loaded, which parsing its drawing instructions does.
		const bold: Record<string, boolean> = {};
		// Text drawn in a Bijoy font (SutonnyMJ…) is Bangla typed in Bijoy: converted span by span, so English set
		// in other fonts on the same page is never touched.
		const bijoyFont: Record<string, boolean> = {};
		try {
			await page.getOperatorList();
			for (const k of Object.keys(tc.styles || {})) {
				const f = page.commonObjs.get(k);
				bold[k] = !!f?.bold || !!f?.black || /bold|black|heavy|semibold|demi/i.test(String(f?.loadedName || f?.name || ''));
				bijoyFont[k] = bijoyFontNamed(`${f?.name || ''} ${f?.loadedName || ''}`);
			}
		} catch {
			/* fonts unknown: no bold */
		}
		const items: Item[] = [];
		let chars = 0;
		let bijoy = 0;
		(tc.items || []).forEach((it: any, i: number) => {
			let str = unspace(typeof it?.str === 'string' ? it.str : '');
			if (bijoyFont[it.fontName] && /[A-Za-z\u0080-\u2122]/.test(str)) {
				const u = convert(str);
				if (u !== str) (str = u), bijoy++;
			}
			if (!str.trim()) return;
			const m = mult(vp.transform, it.transform);
			const size = Math.hypot(m[2], m[3]);
			// Upright text only: rotated or mirrored text is a watermark or a side note.
			if (!size || m[0] <= 0 || Math.abs(m[1]) > 0.1 * Math.abs(m[0]) || Math.abs(m[2]) > 0.1 * Math.abs(m[3])) return;
			const x0 = m[4];
			// pdf.js gives the width in page units along the text, the same at scale 1 whatever the page's rotation.
			items.push({ str, x0, x1: x0 + Math.max(0, Number(it.width) || 0), y: m[5], size, bold: !!bold[it.fontName], i });
			chars += str.replace(/\s/g, '').length;
		});
		return { page: n, width: vp.width, height: vp.height, lines: toLines(items), chars, ...(bijoy && { bijoy }) };
	} finally {
		page.cleanup?.();
	}
};

/**
 * A letter-spaced word comes from pdf.js as one string with a space between letters ("C O N S I D E R E D",
 * kerned pairs stay together: "D AT E"). Mostly single letters split by single spaces → one word again.
 */
const unspace = (str: string) => {
	const t = str.trim();
	const parts = t.split(' ');
	if (parts.length < 2 || /\s{2,}/.test(t) || !parts.every(x => [...x].length <= 3)) return str;
	const singles = parts.filter(x => [...x].length === 1).length;
	// Spaced capitals ("T O", "D AT E") are labels; in mixed case only a longer run counts ("I am a" stays).
	const caps = !/\p{Ll}/u.test(t);
	const join = caps ? singles >= parts.length * 0.5 : parts.length >= 3 && singles >= parts.length * 0.7;
	return join ? str.replace(t, parts.join('')) : str;
};

const toLines = (items: Item[]): Line[] => {
	const sorted = [...items].sort((a, b) => a.y - b.y || a.x0 - b.x0);
	const groups: Item[][] = [];
	for (const it of sorted) {
		const g = groups[groups.length - 1];
		const ref = g?.[0];
		if (ref && Math.abs(it.y - ref.y) <= 0.35 * Math.min(it.size, ref.size)) g.push(it);
		else groups.push([it]);
	}
	return groups.map(g => {
		g.sort((a, b) => a.x0 - b.x0);
		const size = sizeOf(g);
		const gaps = g.slice(1).map((it, k) => it.x0 - g[k].x1);
		// The line's own word spacing, measured between one-word items (justified text spreads it); a column gap is
		// much wider than that. Files that write whole phrases as one item give no word gaps: a smaller floor then.
		const oneWord = (it: Item) => !/\s/.test(it.str.trim());
		const measured = gaps.filter((x, k) => x > 0.1 * size && x < 1.6 * size && oneWord(g[k]) && oneWord(g[k + 1]));
		const word = median(measured) || 0.3 * size;
		const floor = (measured.length ? 1.6 : 0.9) * size;
		const cells: Cell[] = [];
		let cur: Item[] = [g[0]];
		g.slice(1).forEach((it, k) => {
			const gap = gaps[k];
			const prev = g[k];
			const jump = Math.abs(it.i - prev.i) > 3;
			// A bullet or a list number before the text is part of the line, not a column.
			const marker = cells.length === 0 && cur.length === 1 && /^(?:[•●▪◦‣∙·■□▫➢➤►✓✔\-–—*\uF0A7\uF0B7\uF076\uF0D8\uF0FC]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])$/.test(cur[0].str.trim());
			if (!marker && ((gap >= floor && gap >= 1.8 * word) || (jump && gap >= 0.8 * size))) {
				cells.push(toCell(cur, size));
				cur = [it];
			} else cur.push(it);
		});
		cells.push(toCell(cur, size));
		const boldChars = g.reduce((n, it) => n + (it.bold ? it.str.length : 0), 0);
		const allChars = g.reduce((n, it) => n + it.str.length, 0);
		return {
			cells,
			text: cells.map(c => c.text).join(' '),
			x0: g[0].x0,
			x1: Math.max(...g.map(it => it.x1)),
			y: g[0].y,
			size,
			bold: allChars > 0 && boldChars / allChars >= 0.8,
		};
	});
};

/** The size most of a line's characters are set in. */
const sizeOf = (g: Item[]) => {
	const by = new Map<number, number>();
	for (const it of g) by.set(roundSize(it.size), (by.get(roundSize(it.size)) || 0) + it.str.length);
	return [...by.entries()].sort((a, b) => b[1] - a[1])[0][0];
};

const toCell = (g: Item[], size: number): Cell => {
	// Letter-spaced text ("I N V O I C E") draws each letter on its own: there a space is a gap clearly wider than
	// the spacing between letters, not any gap.
	const singles = g.filter(it => it.str.trim().length === 1).length;
	const gaps = g.slice(1).map((it, k) => it.x0 - g[k].x1);
	const spaced = g.length >= 4 && singles >= g.length * 0.6;
	const letter = spaced ? median(gaps.filter(x => x > 0)) : 0;
	const wordGap = spaced ? Math.max(0.15 * size, letter * 1.8) : 0.15 * size;
	let text = '';
	g.forEach((it, k) => {
		const prev = g[k - 1];
		const gap = prev ? it.x0 - prev.x1 : 0;
		if (prev && gap > wordGap && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
		text += it.str;
	});
	const boldChars = g.reduce((n, it) => n + (it.bold ? it.str.length : 0), 0);
	return { text: text.replace(/\s+/g, ' ').trim(), x0: g[0].x0, x1: Math.max(...g.map(it => it.x1)), bold: boldChars >= 0.8 * g.reduce((n, it) => n + it.str.length, 0) };
};

/** The body text size: the size most characters in the document are set in. */
export const bodySize = (pages: PageLines[]) => {
	const by = new Map<number, number>();
	for (const p of pages) for (const l of p.lines) by.set(l.size, (by.get(l.size) || 0) + l.text.length);
	return [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 11;
};

const MARGIN = 0.12;
const marginKey = (t: string) =>
	t
		.toLowerCase()
		.replace(/[0-9০-৯]+/g, '#')
		.replace(/\s+/g, ' ')
		.trim();
const PAGE_NO = /^(?:(?:page|p\.|পৃষ্ঠা)\s*)?(?:#|[ivxlc]+)(?:\s*(?:of|\/|-)\s*#)?$|^[-–—]\s*#\s*[-–—]$/i;

/**
 * Running headers and footers: a line in the top or bottom 12 % of the page that repeats (numbers aside) on at
 * least half the pages, and page numbers on their own. Removes them in place; returns how many went.
 */
export const dropRunningLines = (pages: PageLines[]) => {
	const withText = pages.filter(p => p.lines.length);
	const inMargin = (p: PageLines, l: Line) => l.y < p.height * MARGIN || l.y > p.height * (1 - MARGIN);
	const seen = new Map<string, Set<number>>();
	for (const p of withText)
		for (const l of p.lines) {
			if (!inMargin(p, l)) continue;
			const k = marginKey(l.text);
			if (!seen.has(k)) seen.set(k, new Set());
			seen.get(k)!.add(p.page);
		}
	const need = Math.max(2, Math.ceil(withText.length * 0.5));
	let dropped = 0;
	for (const p of withText) {
		const before = p.lines.length;
		p.lines = p.lines.filter((l, at) => {
			if (!inMargin(p, l)) return true;
			// A table's column headings repeat on every page too: kept when a row lined up with them follows.
			const next = p.lines[at + 1];
			if (l.cells.length >= 2 && next && next.cells.length >= 2 && next.y - l.y <= 4 * l.size && aligned(l, next)) return true;
			const k = marginKey(l.text);
			return !(PAGE_NO.test(k) || (withText.length >= 2 && (seen.get(k)?.size || 0) >= need));
		});
		dropped += before - p.lines.length;
	}
	return dropped;
};

/**
 * A two-column page: enough two-cell lines whose right cells start at the same x and whose cells are both about
 * a column wide (a table's or a label's cells aren't). Rewritten as single-cell lines: between full-width lines,
 * the left column top to bottom, then the right.
 */
export const unfoldColumns = (p: PageLines) => {
	const two = p.lines.filter(l => l.cells.length === 2);
	if (two.length < 6 || two.length < p.lines.length * 0.3) return false;
	const starts = two.map(l => l.cells[1].x0);
	const gutter = median(starts);
	const size = median(two.map(l => l.size));
	const aligned = starts.filter(x => Math.abs(x - gutter) <= size).length;
	if (aligned < two.length * 0.8 || gutter < p.width * 0.3 || gutter > p.width * 0.7) return false;
	const left0 = median(two.map(l => l.cells[0].x0));
	const right1 = Math.max(...two.map(l => l.cells[1].x1));
	const wideL = median(two.map(l => l.cells[0].x1 - l.cells[0].x0)) >= 0.6 * (gutter - left0);
	const wideR = median(two.map(l => l.cells[1].x1 - l.cells[1].x0)) >= 0.6 * (right1 - gutter);
	if (!wideL || !wideR) return false;
	const out: Line[] = [];
	let left: Line[] = [];
	let right: Line[] = [];
	const flush = () => {
		out.push(...left, ...right);
		left = [];
		right = [];
	};
	const asLine = (l: Line, c: Cell): Line => ({ ...l, cells: [c], text: c.text, x0: c.x0, x1: c.x1, bold: c.bold });
	for (const l of p.lines) {
		const isLeft = (c: Cell) => c.x1 <= gutter - size * 0.3;
		const isRight = (c: Cell) => c.x0 >= gutter - size;
		if (l.cells.every(c => isLeft(c) || isRight(c))) {
			for (const c of l.cells) (isRight(c) ? right : left).push(asLine(l, c));
			continue;
		}
		// Full width (a title, a closing paragraph): the columns above it end here.
		flush();
		out.push(l);
	}
	flush();
	p.lines = out;
	return true;
};

type Run = { lines: Line[]; start: number; end: number };

/** Column spans of a run of lines: the union of overlapping cell spans. */
const spans = (lines: Line[], size: number) => {
	const all = lines.flatMap(l => l.cells.map(c => [c.x0, c.x1] as [number, number])).sort((a, b) => a[0] - b[0]);
	const out: [number, number][] = [];
	for (const [a, b] of all) {
		const last = out[out.length - 1];
		if (last && a <= last[1] + size * 0.5) last[1] = Math.max(last[1], b);
		else out.push([a, b]);
	}
	return out;
};

/**
 * Table candidates: runs of multi-cell lines, evenly spaced (rows may sit up to 4 sizes apart, a ledger's often
 * do). A single-cell line just under a row, starting where one of that row's later cells starts, is that cell
 * wrapped (a long description in a statement) and joins it.
 */
const tableRuns = (lines: Line[]): Run[] => {
	const runs: Run[] = [];
	let cur: (Run & { pitches: number[]; lastRowY: number }) | null = null;
	const end = () => {
		if (cur) runs.push({ lines: cur.lines, start: cur.start, end: cur.end });
		cur = null;
	};
	lines.forEach((l, k) => {
		const prev = lines[k - 1];
		if (cur && prev) {
			const row = cur.lines[cur.lines.length - 1];
			const gap = l.y - prev.y;
			if (gap <= 1.8 * l.size) {
				// Starts where a later cell of the row starts and ends before the next one.
				const j = row.cells.findIndex((rc, i) => i >= 1 && Math.abs(rc.x0 - l.x0) <= l.size * 0.6 && l.x1 < (row.cells[i + 1]?.x0 ?? Infinity) - l.size * 0.5);
				if (j >= 1) {
					const cells = row.cells.map((rc, i) => (i === j ? { ...rc, text: joinLines([rc.text, l.text]), x1: Math.max(rc.x1, l.x1) } : rc));
					cur.lines[cur.lines.length - 1] = { ...row, cells, text: cells.map(x => x.text).join(' ') };
					cur.end = k;
					return;
				}
			}
			if (l.cells.length >= 2) {
				const pitch = l.y - cur.lastRowY;
				const typical = median(cur.pitches);
				const even = !cur.pitches.length || pitch <= typical * 1.6 + l.size;
				if (pitch <= 4 * Math.max(l.size, row.size) && even && aligned(row, l)) {
					cur.lines.push(l);
					cur.pitches.push(pitch);
					cur.lastRowY = l.y;
					cur.end = k;
					return;
				}
			}
		}
		end();
		if (l.cells.length >= 2) cur = { lines: [l], start: k, end: k, pitches: [], lastRowY: l.y };
	});
	end();
	return runs;
};

/**
 * Rows of one table share columns: at least half of each line's cells start or end where a cell of the other does,
 * or overlap just one cell of the other that overlaps nothing else of theirs (centred headings).
 */
const aligned = (a: Line, b: Line) => {
	const tol = Math.max(a.size, b.size);
	const over = (c: Cell, d: Cell) => c.x0 < d.x1 && d.x0 < c.x1;
	const share = (x: Line, y: Line) =>
		x.cells.filter(c => {
			if (y.cells.some(d => Math.abs(c.x0 - d.x0) <= tol || Math.abs(c.x1 - d.x1) <= tol)) return true;
			const hits = y.cells.filter(d => over(c, d));
			return hits.length === 1 && x.cells.filter(e => over(e, hits[0])).length === 1;
		}).length / x.cells.length;
	return Math.min(share(a, b), share(b, a)) >= 0.5;
};

const toTable = (run: Run, page: number): Block | null => {
	const size = median(run.lines.map(l => l.size));
	const cols = spans(run.lines, size);
	const most = Math.max(...run.lines.map(l => l.cells.length));
	if (cols.length < 2 || cols.length < most) return null;
	if (run.lines.length < 3 && !(run.lines.length === 2 && cols.length >= 3)) return null;
	const rows = run.lines.map(l => {
		const row = cols.map(() => '');
		for (const c of l.cells) {
			const mid = (c.x0 + c.x1) / 2;
			let j = cols.findIndex(([a, b]) => mid >= a - size * 0.5 && mid <= b + size * 0.5);
			if (j < 0) j = cols.length - 1;
			row[j] = row[j] ? `${row[j]} ${c.text}` : c.text;
		}
		return row;
	});
	// "Label:  value" lines are key-value pairs, not a table.
	if (cols.length === 2 && rows.filter(r => /[:：]$/.test(r[0])).length >= rows.length * 0.6)
		return { type: 'kv', pairs: rows.map(r => ({ key: r[0].replace(/[:：]$/, '').trim(), value: r[1] })), page };
	return { type: 'table', header: rows[0], rows: rows.slice(1), page };
};

export type HeadingSizes = number[];

/** Sizes clearly bigger than the body text, largest first: their order is the heading level. */
export const headingSizes = (pages: PageLines[], body: number): HeadingSizes => {
	const sizes = new Set<number>();
	for (const p of pages) for (const l of p.lines) if (isBig(l, body)) sizes.add(l.size);
	return [...sizes].sort((a, b) => b - a);
};
// A line of several cells is a table row or a letterhead unless it's clearly large.
const isBig = (l: Line, body: number) => l.size >= body * (l.cells.length > 1 ? 1.5 : 1.15) && l.text.length <= 150;

/** One page's lines → blocks. */
export const pageBlocks = (p: PageLines, body: number, levels: HeadingSizes): Block[] => {
	const page = p.page;
	const blocks: Block[] = [];
	const lines = p.lines;
	const tables = new Map<number, { block: Block; end: number }>();
	for (const run of tableRuns(lines)) {
		const block = toTable(run, page);
		if (block) tables.set(run.start, { block, end: run.end });
	}
	const levelOf = (l: Line): 1 | 2 | 3 | 4 => {
		const i = levels.indexOf(l.size);
		return (i < 0 ? Math.min(4, levels.length + 1) : Math.min(4, i + 1)) as 1 | 2 | 3 | 4;
	};

	let para: Line[] = [];
	let list: { ordered: boolean; items: string[]; x0: number; textX: number; last: Line } | null = null;
	const flushPara = () => {
		if (para.length) blocks.push({ type: 'paragraph', text: joinLines(para.map(l => l.text)), page });
		para = [];
	};
	const flushList = () => {
		if (list?.items.length) blocks.push({ type: 'list', ordered: list.ordered, items: list.items, page });
		list = null;
	};
	const flush = () => {
		flushPara();
		flushList();
	};
	let lastWasHeadingLine = -2;
	const gapTo = (a: Line | undefined, b: Line) => (a ? b.y - a.y - a.size * 1.2 : Infinity);

	for (let k = 0; k < lines.length; k++) {
		const t = tables.get(k);
		if (t) {
			flush();
			blocks.push(t.block);
			k = t.end;
			continue;
		}
		const l = lines[k];
		const prev = lines[k - 1];
		const next = lines[k + 1];
		// Headings: bigger than the body, or bold at body size on a short line of its own.
		const boldHead =
			l.cells.length === 1 && l.bold && l.size >= body * 0.95 && l.text.length <= 80 && !/[.,;]$/.test(l.text) && !BULLET.test(l.text) && (!next || !next.bold || gapTo(l, next) > l.size * 0.6);
		if (isBig(l, body) || boldHead) {
			flush();
			const last = blocks[blocks.length - 1];
			// A heading wrapped onto a second line.
			if (last?.type === 'heading' && prev && prev.size === l.size && prev.bold === l.bold && gapTo(prev, l) < l.size * 0.5 && lastWasHeadingLine === k - 1)
				last.text += ` ${l.text}`;
			else blocks.push({ type: 'heading', level: isBig(l, body) ? levelOf(l) : (Math.min(4, levels.length + 1) as 1 | 2 | 3 | 4), text: l.text, page });
			lastWasHeadingLine = k;
			continue;
		}
		if (BULLET.test(l.text)) {
			flushPara();
			const ordered = ORDERED.test(l.text);
			if (!list || list.ordered !== ordered || gapTo(list.last, l) > l.size * 1.2) {
				flushList();
				list = { ordered, items: [], x0: l.x0, textX: l.x0, last: l };
			}
			list.items.push(l.text.replace(BULLET, '').trim());
			list.last = l;
			continue;
		}
		// A wrapped list item: indented past the bullet, close below.
		if (list && l.x0 > list.x0 + l.size * 0.4 && gapTo(list.last, l) <= l.size * 0.6) {
			list.items[list.items.length - 1] = joinLines([list.items[list.items.length - 1], l.text]);
			list.last = l;
			continue;
		}
		flushList();
		const last = para[para.length - 1];
		if (last) {
			const right = Math.max(...para.map(x => x.x1), l.x1);
			const shortEnd = SENTENCE_END.test(last.text) && last.x1 < right - (right - last.x0) * 0.15;
			const indented = l.x0 > last.x0 + l.size * 1.2;
			if (gapTo(last, l) > l.size * 0.6 || Math.abs(last.size - l.size) > 0.5 || shortEnd || indented) flushPara();
		}
		para.push(l);
	}
	flush();
	return blocks;
};
/** Wrapped lines → one string; a hyphen at a line end before a lower-case letter is a split word. */
export const joinLines = (parts: string[]) =>
	parts
		.reduce((acc, t) => (!acc ? t : /\p{L}-$/u.test(acc) && /^\p{Ll}/u.test(t) ? acc.slice(0, -1) + t : `${acc} ${t}`), '')
		.replace(/\s+/g, ' ')
		.trim();
