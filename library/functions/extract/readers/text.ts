/**
 * Plain-text formats (docs/doc-extraction DX-05): CSV / TSV, JSON / JSON Lines, and text / Markdown.
 *
 * All three are decoded first: a byte-order mark says UTF-8 or UTF-16; without one, UTF-16 shows as every other byte
 * being zero; otherwise valid UTF-8 is UTF-8, and anything else is read as Windows-1252 (what Excel on Windows saves
 * as "CSV"), with an `encoding_guessed` warning.
 *
 * - CSV: papaparse guesses the delimiter (comma, tab, semicolon, pipe; a .tsv is tab), then the rows go through the
 *   spreadsheet rules (readers/sheet.ts), so an exported report with a title, blank rows and a total reads like the
 *   sheet it came from.
 * - JSON: an array of objects is a table (nested objects one level deep become "address.city" columns); an object's
 *   plain values are `kv` pairs, its nested objects and arrays headings named by their key; long strings paragraphs.
 *   JSON Lines (one object per line) is an array.
 * - Text / Markdown: headings (# and underlined), lists, pipe tables, code blocks, front matter (title → meta);
 *   Markdown's links, emphasis and images are reduced to plain words.
 */
import iconv from 'iconv-lite';
import Papa from 'papaparse';
import type { Block, InputFile, ReaderResult, Warning } from '../types.js';
import { ExtractError, LIMITS } from '../types.js';
import { textBlocks } from './paragraphs.js';
import type { Row } from './sheet.js';
import { sheetBlocks } from './sheet.js';

const clean = (s: string) => String(s ?? '').replace(/[\u00a0\s]+/g, ' ').trim();

/** The file's text, and a warning when its encoding had to be guessed. */
export const decode = (b: Buffer): { text: string; warning?: Warning } => {
	if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: b.subarray(3).toString('utf8') };
	if (b[0] === 0xff && b[1] === 0xfe) return { text: iconv.decode(b.subarray(2), 'utf16le') };
	if (b[0] === 0xfe && b[1] === 0xff) return { text: iconv.decode(b.subarray(2), 'utf16be') };
	// UTF-16 without a mark: ASCII letters leave every other byte zero.
	const sample = b.subarray(0, 4096);
	let evenZero = 0, oddZero = 0;
	for (let i = 0; i < sample.length; i++) if (sample[i] === 0) i % 2 ? oddZero++ : evenZero++;
	const half = sample.length / 2;
	if (oddZero > half * 0.3 && evenZero < half * 0.05) return { text: iconv.decode(b, 'utf16le') };
	if (evenZero > half * 0.3 && oddZero < half * 0.05) return { text: iconv.decode(b, 'utf16be') };
	try {
		return { text: new TextDecoder('utf-8', { fatal: true }).decode(b) };
	} catch {
		return {
			text: iconv.decode(b, 'win1252'),
			warning: { code: 'encoding_guessed', message: 'The file isn’t UTF-8, so it was read as Windows-1252 (Western European). If letters look wrong, save it as “CSV UTF-8” (or UTF-8 text) and upload it again.' },
		};
	}
};

// ─── CSV / TSV ───────────────────────────────────────────────────────────────

export const readCsv = async (file: InputFile): Promise<ReaderResult> => {
	const { text, warning } = decode(file.buffer);
	const warnings: Warning[] = warning ? [warning] : [];
	const tsv = /\.tsv$/i.test(String(file.originalname || ''));
	const parsed = Papa.parse<string[]>(text, {
		delimiter: tsv ? '\t' : '',
		delimitersToGuess: [',', '\t', ';', '|'],
		skipEmptyLines: false,
		preview: LIMITS.rows + 1,
	});
	const grid = parsed.data || [];
	if (!grid.length || (parsed.errors.length && grid.length <= 1 && parsed.errors.some(e => e.type === 'Quotes'))) {
		throw new ExtractError('That CSV file couldn’t be read. A quote may be left open; open it in Excel and save it as CSV again.');
	}
	const rows: Row[] = [];
	let cut = false;
	grid.forEach((cells, r) => {
		const c = (cells || []).map(clean);
		if (!c.some(Boolean)) return; // a blank row: the gap is kept by the row number
		if (rows.length >= LIMITS.rows) return void (cut = true);
		rows.push({ r, cells: c, present: c.map(Boolean) });
	});
	if (cut || grid.length > LIMITS.rows) warnings.push({ code: 'truncated_rows', message: `Only the first ${LIMITS.rows.toLocaleString('en')} rows were read.` });
	return { blocks: rows.length ? sheetBlocks(rows, new Set(), '', 1) : [], warnings };
};

// ─── JSON ────────────────────────────────────────────────────────────────────

const MAX_DEPTH = 6;
const LONG = 300; // a string longer than this is text (paragraphs), not a value

const isObj = (v: any): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const scalar = (v: any) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const valueText = (v: any): string => {
	if (v === null || v === undefined) return '';
	if (typeof v === 'boolean') return v ? 'Yes' : 'No';
	if (typeof v === 'string') return clean(v);
	if (typeof v === 'number') return String(v);
	if (Array.isArray(v) && v.every(scalar)) return v.map(valueText).filter(Boolean).join(', ');
	const s = JSON.stringify(v);
	return s.length > 200 ? `${s.slice(0, 199)}…` : s;
};

/** Where JSON.parse failed, as "line 4, column 12". */
const where = (text: string, e: any) => {
	const m = String(e?.message || '').match(/position (\d+)/);
	if (!m) return '';
	const before = text.slice(0, Number(m[1])).split('\n');
	return ` at line ${before.length}, column ${before[before.length - 1].length + 1}`;
};

const parseJson = (text: string): any => {
	const t = text.replace(/^\ufeff/, '');
	try {
		return JSON.parse(t);
	} catch (e) {
		// JSON Lines: one value per line.
		const lines = t.split(/\r?\n/).filter(l => l.trim());
		if (lines.length > 1) {
			try {
				return lines.map(l => JSON.parse(l));
			} catch {}
		}
		throw new ExtractError(`That JSON file has a mistake${where(t, e)}, so it couldn’t be read. Check it in a JSON validator and upload it again.`);
	}
};

export const readJson = async (file: InputFile): Promise<ReaderResult> => {
	const { text, warning } = decode(file.buffer);
	const warnings: Warning[] = warning ? [warning] : [];
	const data = parseJson(text);
	const out: Block[] = [];
	let budget = LIMITS.rows;
	let cut = false;

	/** An array of objects → a table: columns in first-seen order, nested objects one level deep as "a.b". */
	const table = (items: any[]) => {
		const cols: string[] = [];
		const add = (k: string) => !cols.includes(k) && cols.push(k);
		const take = items.slice(0, Math.max(0, budget));
		if (take.length < items.length) cut = true;
		budget -= take.length;
		for (const it of take) {
			if (!isObj(it)) continue;
			for (const [k, v] of Object.entries(it)) {
				if (isObj(v) && Object.values(v).every(scalar) && Object.keys(v).length) Object.keys(v).forEach(s => add(`${k}.${s}`));
				else add(k);
			}
		}
		const rows = take.map(it =>
			cols.map(c => {
				if (!isObj(it)) return c === cols[0] ? valueText(it) : '';
				if (c in it) return valueText(it[c]);
				const [a, ...b] = c.split('.');
				return isObj(it[a]) ? valueText(it[a][b.join('.')]) : '';
			}),
		);
		out.push({ type: 'table', header: cols, rows });
	};

	const tableLike = (a: any[]) => a.length > 0 && a.filter(isObj).length >= a.length * 0.8;
	const level = (n: number) => Math.min(4, Math.max(1, n)) as 1 | 2 | 3 | 4;

	const walk = (v: any, depth: number) => {
		if (scalar(v)) {
			const s = valueText(v);
			if (s) out.push(...(typeof v === 'string' && v.length > LONG ? textBlocks(v) : [{ type: 'paragraph' as const, text: s }]));
			return;
		}
		if (Array.isArray(v)) {
			if (tableLike(v)) return table(v);
			if (v.every(scalar)) {
				const items = v.map(valueText).filter(Boolean);
				if (items.length) out.push({ type: 'list', ordered: false, items });
				return;
			}
			v.forEach((it, i) => {
				out.push({ type: 'heading', level: level(depth + 1), text: `Item ${i + 1}` });
				depth + 1 >= MAX_DEPTH ? out.push({ type: 'paragraph', text: valueText(it) }) : walk(it, depth + 1);
			});
			return;
		}
		// An object: runs of plain values are kv pairs; nested objects, arrays and long text get a heading.
		let pairs: { key: string; value: string }[] = [];
		const flush = () => {
			if (pairs.length) out.push({ type: 'kv', pairs });
			pairs = [];
		};
		for (const [k, x] of Object.entries(v)) {
			const short = scalar(x) ? !(typeof x === 'string' && (x.length > LONG || x.includes('\n\n'))) : Array.isArray(x) && x.every(scalar) && valueText(x).length <= 200;
			if (short || depth + 1 >= MAX_DEPTH) {
				const s = valueText(x);
				if (s) pairs.push({ key: k, value: s });
				continue;
			}
			if ((isObj(x) && !Object.keys(x).length) || (Array.isArray(x) && !x.length)) continue;
			flush();
			out.push({ type: 'heading', level: level(depth + 1), text: k });
			walk(x, depth + 1);
		}
		flush();
	};
	walk(data, 0);
	if (cut) warnings.push({ code: 'truncated_rows', message: `Only the first ${LIMITS.rows.toLocaleString('en')} items were read.` });
	return { blocks: out, warnings };
};

// ─── Text / Markdown ─────────────────────────────────────────────────────────

/** Markdown's inline marks → plain words: links keep their address, images go. */
const inline = (s: string) =>
	s
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, t, u) => (t === u || /^#/.test(u) ? t : `${t} (${u})`))
		.replace(/<(https?:[^>]+)>/g, '$1')
		.replace(/(\*\*|__)(.+?)\1/g, '$2')
		.replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
		.replace(/`([^`]+)`/g, '$1')
		.replace(/~~(.+?)~~/g, '$1');

const pipeRow = (l: string) =>
	l
		.trim()
		.replace(/^\||\|$/g, '')
		.split(/(?<!\\)\|/)
		.map(c => clean(inline(c.replace(/\\\|/g, '|'))));

export const readText = async (file: InputFile): Promise<ReaderResult> => {
	const { text: raw, warning } = decode(file.buffer);
	const warnings: Warning[] = warning ? [warning] : [];
	const md = /\.(md|markdown)$/i.test(String(file.originalname || '')) || /^(#{1,4} |---\n)|\n#{1,4} |\n```|\n\|.*\|\s*\n\|\s*:?-{3,}/.test(raw);
	if (!md) return { blocks: textBlocks(raw, undefined, true), warnings };

	let text = raw.replace(/\r\n?/g, '\n');
	const meta: NonNullable<ReaderResult['meta']> = {};
	const blocks: Block[] = [];
	// Front matter: "---\ntitle: …\n---" at the top.
	const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
	if (fm) {
		const pairs = fm[1]
			.split('\n')
			.map(l => l.match(/^([\w -]+):\s*(.*)$/))
			.filter(Boolean)
			.map(m => ({ key: m![1].trim(), value: clean(m![2].replace(/^["']|["']$/g, '')) }))
			.filter(p => p.value);
		const title = pairs.find(p => /^title$/i.test(p.key));
		if (title) meta.title = title.value;
		const author = pairs.find(p => /^author$/i.test(p.key));
		if (author) meta.author = author.value;
		const rest = pairs.filter(p => p !== title);
		if (rest.length) blocks.push({ type: 'kv', pairs: rest });
		text = text.slice(fm[0].length);
	}

	const lines = text.split('\n');
	let prose: string[] = [];
	const flushProse = () => {
		if (prose.length) blocks.push(...textBlocks(prose.join('\n'), undefined, true));
		prose = [];
	};
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		// Fenced code: kept whole, line breaks and all.
		const fence = l.match(/^\s*(```|~~~)/);
		if (fence) {
			flushProse();
			const body: string[] = [];
			for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
			if (body.join('').trim()) blocks.push({ type: 'paragraph', text: body.join('\n').replace(/\s+$/, '') });
			continue;
		}
		// A pipe table: a row, then a |---|---| line.
		if (/\|/.test(l) && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1] || '') && (lines[i + 1] || '').includes('-')) {
			flushProse();
			const header = pipeRow(l);
			const rows: string[][] = [];
			for (i += 2; i < lines.length && /\|/.test(lines[i]) && lines[i].trim(); i++) rows.push(pipeRow(lines[i]));
			i--;
			blocks.push({ type: 'table', header, rows });
			continue;
		}
		// An underlined heading ("Title\n=====").
		const under = (lines[i + 1] || '').match(/^\s*(=+|-+)\s*$/);
		if (l.trim() && under && !/^\s*[-*+]\s/.test(l) && !prose.length) {
			blocks.push({ type: 'heading', level: under[1][0] === '=' ? 1 : 2, text: clean(inline(l.replace(/^#+\s*/, ''))) });
			i++;
			continue;
		}
		if (l.trim() && under && !/^\s*[-*+]\s/.test(l)) {
			flushProse();
			i--;
			continue;
		}
		// Rules and HTML comments go; quotes lose their ">".
		if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l) || /^\s*<!--.*-->\s*$/.test(l)) {
			prose.push('');
			continue;
		}
		prose.push(inline(l.replace(/^\s*>\s?/, '').replace(/^(\s*)[+]\s/, '$1- ')));
	}
	flushProse();
	return { blocks, meta, warnings };
};
