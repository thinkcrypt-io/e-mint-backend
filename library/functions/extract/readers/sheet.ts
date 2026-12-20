/**
 * Spreadsheets (docs/doc-extraction DX-04): .xlsx, .xlsm, .xls, and the HTML / XML 2003 files many systems export
 * with an .xls name, all read with SheetJS.
 *
 * Each visible sheet becomes a heading (when there are several) and its tables. A cell is read as Excel shows it
 * ("1,200", "৳60", "12%"), dates as ISO dates, a formula by its saved value. Within a sheet:
 * - a row with one cell (a title, "Delivery charges", a group label) is a heading, or a paragraph when long;
 * - a table starts at a row with two or more cells; its first row is the header when it's all text, otherwise the
 *   columns are named by letter; a blank row ends it only when a new header or a title follows;
 * - after a group label, rows that carry on the same columns keep the table's header;
 * - two columns whose first cells end in ":" are key-value pairs;
 * - cells merged down repeat in each row; cells merged across fill a header row (and two header rows under a merged
 *   heading are joined: "Price Small", "Price Large").
 * Hidden sheets are skipped with a warning; empty sheets silently.
 */
import type { Block, InputFile, ReaderResult, Warning } from '../types.js';
import { ExtractError, LIMITS } from '../types.js';

type Cell = { t?: string; v?: any; w?: string; f?: string; l?: { Target?: string } } | null | undefined;
export type Row = { r: number; cells: string[]; present: boolean[] };

const SENTENCE_END = /[.!?।]["'’”)\]]?$/u;
const NUMERIC = /^[-+(]?[৳$€£¥₹]?\s?[\d০-৯][\d০-৯,.\s]*%?\)?$|^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/;
const clean = (s: string) => s.replace(/[\u00a0\s]+/g, ' ').trim();
const colName = (c: number) => {
	let s = '';
	for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
	return s;
};
const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => {
	if (isNaN(d.getTime())) return '';
	const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
	const h = d.getUTCHours(), m = d.getUTCMinutes();
	return h || m ? `${day} ${pad(h)}:${pad(m)}` : day;
};

/** Sheet XML read at once (≈ 9 bytes of memory per byte); a bigger sheet is read up to a share of its rows. */
const SHEET_XML_BUDGET = Number(process.env.DOC_SHEET_XML_MB || 16) * 1024 * 1024;
const UNZIPPED_MAX = 200 * 1024 * 1024;
const OPTS = { type: 'buffer', dense: true, cellDates: true, sheetStubs: true, cellFormula: true, cellHTML: false, cellStyles: false };

const openError = (e: any) => {
	const msg = String(e?.message || e);
	if (/password|encrypt/i.test(msg)) return new ExtractError('That spreadsheet is password-protected. Remove the password in Excel and upload it again.');
	return new ExtractError('That spreadsheet couldn’t be opened. It may be damaged, or not really an Excel file.');
};

type SheetInfo = { name: string; hidden: boolean; size: number; rows?: number; path?: string };

/**
 * An .xlsx's sheets from the zip's directory, without unpacking them: names, hidden state, XML size, and (for a sheet
 * over the budget) its row count from the `<dimension>` at the top of its XML.
 */
const zipSheets = async (buffer: Buffer): Promise<SheetInfo[] | null> => {
	try {
		const JSZip: any = (await import('jszip')).default;
		const zip = await JSZip.loadAsync(buffer);
		// SheetJS unpacks the whole zip: refuse one that unpacks past the limit (also a guard against zip bombs).
		const unpacked: number = (Object.values(zip.files) as any[]).reduce((n: number, f: any) => n + (Number(f?._data?.uncompressedSize) || 0), 0);
		if (unpacked > UNZIPPED_MAX) throw new ExtractError(`That workbook is too big to read here (${Math.round(unpacked / 1048576)} MB unpacked). Save its sheets as CSV and upload those.`);
		const book: string = (await zip.file('xl/workbook.xml')?.async('string')) || '';
		const rels: string = (await zip.file('xl/_rels/workbook.xml.rels')?.async('string')) || '';
		if (!book) return null;
		const target: Record<string, string> = {};
		for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
			const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
			const t = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
			if (id && t) target[id] = t.startsWith('/') ? t.slice(1) : `xl/${t}`.replace(/\/[^/]+\/\.\.\//g, '/');
		}
		const out: SheetInfo[] = [];
		for (const m of book.matchAll(/<sheet\b[^>]*>/g)) {
			const attr = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(m[0])?.[1] || '';
			const name = attr('name').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
			const path = target[attr('r:id')];
			const entry = path ? zip.file(path) : null;
			const size = Number(entry?._data?.uncompressedSize) || 0;
			const info: SheetInfo = { name, hidden: /hidden/i.test(attr('state')), size, path };
			if (entry && size > SHEET_XML_BUDGET) {
				// The whole XML as one string, briefly: far less than parsing it.
				const xml: string = await entry.async('string');
				const ref = /<dimension ref="[A-Z]+\d+:[A-Z]+(\d+)"/.exec(xml.slice(0, 2048))?.[1];
				info.rows = ref ? Number(ref) : (xml.match(/<row\b/g) || []).length;
			}
			out.push(info);
		}
		return out;
	} catch (e) {
		if (e instanceof ExtractError) throw e;
		return null;
	}
};

export const readSheet = async (file: InputFile): Promise<ReaderResult> => {
	const XLSX: any = await import('xlsx');
	const isZip = file.buffer.subarray(0, 4).toString('hex') === '504b0304';
	const listed = isZip ? await zipSheets(file.buffer) : null;
	// .xlsx: one sheet parsed at a time, so only the biggest is ever in memory. Others (.xls, HTML, XML 2003): at once.
	let whole: any = null;
	let props: any = {};
	if (!listed) {
		try {
			whole = XLSX.read(file.buffer, OPTS);
		} catch (e) {
			throw openError(e);
		}
		props = whole.Props || {};
	}
	const infos: SheetInfo[] = listed || (whole.SheetNames || []).map((name: string, i: number) => ({ name, hidden: Number(whole.Workbook?.Sheets?.[i]?.Hidden) > 0, size: 0 }));

	const warnings: Warning[] = [];
	const blocks: Block[] = [];
	const hidden = infos.filter(s => s.hidden).map(s => s.name);
	if (hidden.length) warnings.push({ code: 'hidden_sheets', message: `${hidden.length === 1 ? 'A hidden sheet was' : `${hidden.length} hidden sheets were`} left out: ${hidden.join(', ')}.` });

	let budget = LIMITS.rows;
	let cut = false;
	let noValue = 0;
	let merged = false;
	const partly: string[] = [];
	const sheets: { name: string; rows: Row[]; across: Set<string> }[] = [];
	let visible = 0;
	for (const info of infos) {
		if (info.hidden) continue;
		if (++visible > LIMITS.sheets) {
			warnings.push({ code: 'truncated_sheets', message: `Only the first ${LIMITS.sheets} sheets were read.` });
			break;
		}
		let ws: any;
		if (listed) {
			// A sheet over the memory budget is read up to the share of its rows that fits.
			let sheetRowsCap = budget + 1;
			if (info.size > SHEET_XML_BUDGET && info.rows) {
				const fit = Math.max(1, Math.floor((info.rows * SHEET_XML_BUDGET) / info.size));
				if (fit < info.rows && fit < sheetRowsCap) {
					sheetRowsCap = fit;
					partly.push(`${info.name} (first ${fit.toLocaleString('en')} of ${info.rows.toLocaleString('en')} rows)`);
				}
			}
			let one: any;
			try {
				one = XLSX.read(file.buffer, { ...OPTS, sheets: [info.name], sheetRows: sheetRowsCap });
			} catch (e) {
				throw openError(e);
			}
			if (!Object.keys(props).length) props = one.Props || {};
			ws = one.Sheets[info.name];
		} else ws = whole.Sheets[info.name];
		if (!ws) continue;
		const read = sheetRows(ws, budget);
		ws = null;
		noValue += read.noValue;
		if (read.merged) merged = true;
		budget -= read.rows.length;
		if (read.cut) cut = true;
		if (read.rows.length) sheets.push({ name: info.name, rows: read.rows, across: read.across });
		if (budget <= 0) break;
	}
	whole = null;
	if (partly.length) warnings.push({ code: 'truncated_rows', message: `Too big to read whole: ${partly.join('; ')}. Split the sheet or save it as CSV to read all of it.` });
	if (cut) warnings.push({ code: 'truncated_rows', message: `Only the first ${LIMITS.rows.toLocaleString('en')} rows were read.` });
	if (noValue) warnings.push({ code: 'formula_without_value', message: `${noValue === 1 ? '1 formula has' : `${noValue} formulas have`} no saved value (the file was never calculated in Excel), so ${noValue === 1 ? 'it was' : 'they were'} left empty. Open and save it in Excel to keep the results.` });
	if (merged) warnings.push({ code: 'merged_cells', message: 'Some cells were merged: a cell merged down repeats in each row it covers, a merged heading fills the columns under it.' });

	const many = sheets.length > 1;
	for (const s of sheets) {
		if (many) blocks.push({ type: 'heading', level: 1, text: s.name });
		blocks.push(...sheetBlocks(s.rows, s.across, s.name, many ? 2 : 1));
	}

	const meta: NonNullable<ReaderResult['meta']> = { sheets: sheets.map(s => s.name) };
	if (clean(String(props.Title || ''))) meta.title = clean(String(props.Title));
	if (clean(String(props.Author || ''))) meta.author = clean(String(props.Author));
	if (props.CreatedDate) {
		const d = new Date(props.CreatedDate);
		if (!isNaN(d.getTime())) meta.created = d.toISOString();
	}
	return { blocks, meta, warnings };
};

/** A cell as Excel shows it. */
const cellText = (c: Cell): string => {
	if (!c) return '';
	let t = '';
	if (c.t === 'd' || c.v instanceof Date) t = isoDate(c.v instanceof Date ? c.v : new Date(c.v));
	else if (c.t === 'e' || c.t === 'z') t = '';
	else if (c.t === 'b') t = c.v ? 'Yes' : 'No';
	else t = c.w != null && c.w !== '' ? String(c.w) : c.v == null ? '' : String(c.v);
	t = clean(t);
	const href = String(c.l?.Target || '');
	if (t && /^(https?:|mailto:)/i.test(href)) {
		const bare = href.replace(/^mailto:/i, '');
		if (!bare.includes(t) && !t.includes(bare)) t = `${t} (${bare})`;
	}
	return t;
};

/** The sheet's non-empty rows, merged-down cells filled, merged-across cells noted. */
const sheetRows = (ws: any, budget: number) => {
	const data: Cell[][] = ws['!data'] || [];
	const across = new Set<string>();
	let noValue = 0;
	const grid: string[][] = [];
	const present: boolean[][] = [];
	data.forEach((row, r) => {
		if (!row) return;
		row.forEach((c, k) => {
			if (!c) return;
			const t = cellText(c);
			const formulaOnly = !!c.f && (c.t === 'z' || c.v == null);
			if (formulaOnly) noValue += 1;
			if (!t && !formulaOnly) return;
			(grid[r] ||= [])[k] = t;
			(present[r] ||= [])[k] = true;
		});
	});
	const merges: { s: { r: number; c: number }; e: { r: number; c: number } }[] = ws['!merges'] || [];
	for (const m of merges) {
		const v = grid[m.s.r]?.[m.s.c];
		if (!v) continue;
		for (let r = m.s.r + 1; r <= m.e.r; r++) {
			(grid[r] ||= [])[m.s.c] = v;
			(present[r] ||= [])[m.s.c] = true;
		}
		if (m.e.c > m.s.c) for (let c = m.s.c + 1; c <= m.e.c; c++) across.add(`${m.s.r}:${c}:${v}`);
	}
	const rows: Row[] = [];
	let cut = false;
	grid.forEach((cells, r) => {
		if (!cells) return;
		if (!present[r]?.some(Boolean)) return;
		if (rows.length >= budget) return void (cut = true);
		rows.push({ r, cells: Array.from(cells, x => x || ''), present: Array.from(present[r], x => !!x) });
	});
	return { rows, across, noValue, merged: merges.length > 0, cut };
};

const filled = (row: Row) => row.present.filter(Boolean).length;
const headerLike = (row: Row) => {
	const t = row.cells.filter(Boolean);
	return t.length >= 2 && t.every(x => !NUMERIC.test(x)) && t.every(x => x.length <= 80);
};

/** Rows → headings, tables and key-value blocks. */
/** Rows of a grid → headings, tables, kv, lists. Shared with CSV (readers/text.ts), where `sheet` is empty. */
export const sheetBlocks = (rows: Row[], across: Set<string>, sheet: string, top: 1 | 2): Block[] => {
	const out: Block[] = [];
	const width = Math.max(...rows.map(r => r.cells.length));
	let table: Row[] = [];
	let header: string[] | null = null; // the header of the last table, kept for rows after a group label
	let headerCols: number[] = [];

	const flush = () => {
		if (!table.length) return;
		const t = table;
		table = [];
		const continuing = header && !headerLike(t[0]) && t.every(r => r.cells.every((x, k) => !x || headerCols.includes(k)));
		const cols = continuing ? headerCols : [...new Set(t.flatMap(r => r.cells.map((x, k) => (r.present[k] ? k : -1))))].filter(k => k >= 0).sort((a, b) => a - b);
		const pick = (r: Row) => cols.map(k => r.cells[k] || '');
		let head: string[];
		let body: Row[];
		if (continuing) {
			head = header!;
			body = t;
		} else if (headerLike(t[0])) {
			head = pick(t[0]);
			// A header cell merged across fills the columns it covers.
			cols.forEach((k, i) => {
				if (head[i]) return;
				const from = cols.slice(0, i).reverse().find(j => head[cols.indexOf(j)]);
				if (from !== undefined && across.has(`${t[0].r}:${k}:${head[cols.indexOf(from)]}`)) head[i] = head[cols.indexOf(from)];
			});
			body = t.slice(1);
			// Two header rows under a merged heading: "Price" over "Small | Large" → "Price Small", "Price Large".
			const spans = cols.some(k => [...across].some(a => a.startsWith(`${t[0].r}:${k}:`)));
			if (spans && body.length && headerLike(body[0])) {
				const sub = pick(body[0]);
				head = head.map((h, i) => (sub[i] && sub[i] !== h ? clean(`${h} ${sub[i]}`) : h || sub[i]));
				body = body.slice(1);
			}
			head = head.map((h, i) => h || `Column ${colName(cols[i])}`);
		} else {
			head = cols.map(colName);
			body = t;
		}
		const data = body.map(pick).filter(r => r.some(Boolean));
		if (cols.length === 2 && [head, ...data].filter(r => /[:：]$/.test(r[0])).length >= (data.length + 1) * 0.6) {
			const pairs = (headerLike(t[0]) || continuing ? [head, ...data] : data).filter(r => r[0] || r[1]);
			out.push({ type: 'kv', pairs: pairs.map(r => ({ key: r[0].replace(/\s*[:：]$/, ''), value: r[1] })) });
			return;
		}
		if (!data.length) {
			out.push({ type: 'paragraph', text: head.filter(Boolean).join(' · ') });
			return;
		}
		out.push({ type: 'table', header: head, rows: data, ...(sheet && { sheet }) });
		header = head;
		headerCols = cols;
	};

	// Lone lines (one cell) outside a table. Back-to-back rows, 5+ of them (3+ in a one-column sheet), are a list (or
	// text when the lines are long). Otherwise (a form's name / address / title, spaced by blank rows) the first line
	// and the line right above a table are headings when short, the rest paragraphs.
	let lone: string[] = [];
	let loneRows: number[] = [];
	const flushLone = (beforeTable: boolean) => {
		if (!lone.length) return;
		const l = lone;
		const back2back = loneRows.every((r, k) => k === 0 || r - loneRows[k - 1] === 1);
		lone = [];
		loneRows = [];
		const listy = back2back && (l.length >= 5 || (width < 2 && l.length >= 3));
		if (listy && l.every(t => t.length <= 200)) return void out.push({ type: 'list', ordered: false, items: l });
		l.forEach((text, k) => {
			const short = text.length <= 80 && !SENTENCE_END.test(text);
			const head = !listy && short && (k === 0 || (beforeTable && k === l.length - 1));
			out.push(head ? { type: 'heading', level: top, text } : { type: 'paragraph', text });
		});
	};

	rows.forEach((row, i) => {
		const n = filled(row);
		const prev = rows[i - 1];
		const gap = prev ? row.r - prev.r > 1 : false;
		if (n === 1 && width >= 2) {
			const text = row.cells.find(Boolean) || '';
			if (!text) return; // a lone formula with no value
			// A lone number or date under a table is a data row (a total, a part-filled row), not a heading.
			// So is a label right under a table with nothing below it (a group label has rows under it).
			const next = rows[i + 1];
			const last = !next || next.r - row.r > 1;
			if (table.length && (NUMERIC.test(text) || !row.cells[0] || (!gap && last))) return void table.push(row);
			flush();
			lone.push(text);
			loneRows.push(row.r);
			return;
		}
		if (n === 1 && width < 2) {
			flush();
			const text = row.cells.find(Boolean) || '';
			if (text) lone.push(text), loneRows.push(row.r);
			return;
		}
		flushLone(true);
		// A blank row ends a table only when a new header follows (a text row over rows that aren't all text).
		if (table.length && gap && headerLike(row) && rows[i + 1] && !headerLike(rows[i + 1])) flush();
		table.push(row);
	});
	flush();
	flushLone(false);
	return fixHeadings(out, top);
};

/** The first title of a sheet stays at the top level; later lone lines sit one level below it. */
const fixHeadings = (blocks: Block[], top: 1 | 2): Block[] => {
	let seen = false;
	for (const b of blocks) {
		if (b.type !== 'heading') continue;
		if (!seen) {
			b.level = top === 1 ? 1 : 2;
			seen = true;
		} else b.level = (top === 1 ? 2 : 3) as 2 | 3;
	}
	return blocks;
};
