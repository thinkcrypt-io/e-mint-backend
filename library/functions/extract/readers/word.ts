/**
 * Word files (docs/doc-extraction DX-03).
 *
 * DOCX: mammoth turns the document into plain HTML from its styles (Title, Heading 1…, lists, tables), and that HTML
 * is walked into blocks: headings, paragraphs, lists (nested items flattened), tables (layout tables split at their
 * full-width rows, merged cells handled), "Label:" tables as key-value pairs, a short paragraph in bold on its own as a heading, links kept with their
 * address, footnotes as "[1] …" paragraphs at the end. Headers, footers and comments are left out; pictures are counted, not read.
 *
 * DOC (Word 97–2003): word-extractor gives the text without styles: one line per paragraph, table rows as cells
 * between tabs, list items as "\t•\t…". Headings are guessed from short lines without a full stop.
 */
import type { ChildNode, Element } from 'domhandler';
import type { Block, InputFile, ReaderResult, Warning } from '../types.js';
import { ExtractError } from '../types.js';

const SENTENCE_END = /[.!?:;,।]["'’”)\]]?$/u;
const clean = (s: string) => s.replace(/[\u00a0\s]+/g, ' ').trim();

// ───────────────────────── DOCX ─────────────────────────

export const readDocx = async (file: InputFile): Promise<ReaderResult> => {
	const mammoth: any = (await import('mammoth')).default || (await import('mammoth'));
	const { parseDocument } = await import('htmlparser2');
	const warnings: Warning[] = [];
	let pictures = 0;
	let html: string;
	try {
		const r = await mammoth.convertToHtml(
			{ buffer: file.buffer },
			{
				// Title and Subtitle aren't in mammoth's built-in map; marked so heading levels can start below them.
				styleMap: ["p[style-name='Title'] => h1.title:fresh", "p[style-name='Subtitle'] => h2.subtitle:fresh"],
				// Pictures aren't read (no OCR inside Word files yet): an empty image keeps the HTML small.
				convertImage: mammoth.images.imgElement(() => {
					pictures += 1;
					return Promise.resolve({ src: '' });
				}),
			},
		);
		html = r.value || '';
	} catch (e: any) {
		throw new ExtractError('That Word file couldn’t be opened. It may be damaged, or not really a .docx file.');
	}
	const dom = parseDocument(html);
	const blocks = tidy(docxBlocks(dom.children as ChildNode[], warnings));
	if (pictures) warnings.push({ code: 'images_skipped', message: `${pictures === 1 ? '1 picture was' : `${pictures} pictures were`} left out: text inside pictures isn’t read in Word files.` });
	return { blocks, meta: await docxMeta(file.buffer), warnings };
};

const isEl = (n: ChildNode): n is Element => (n as Element).type === 'tag';
const kids = (n: Element) => (n.children as ChildNode[]) || [];

/** The text of a node: links keep their web address, footnote marks stay as [1]. */
const textOf = (n: ChildNode): string => {
	if ((n as any).type === 'text') return (n as any).data || '';
	if (!isEl(n)) return '';
	if (n.name === 'br') return '\n';
	if (n.name === 'img') return '';
	const inner = kids(n).map(textOf).join('');
	if (n.name === 'a') {
		const href = String(n.attribs?.href || '');
		const t = clean(inner);
		if (/^(https?:|mailto:)/i.test(href) && t && !href.replace(/^mailto:/i, '').includes(t) && !t.includes(href)) return `${inner} (${href.replace(/^mailto:/i, '')})`;
	}
	if (n.name === 'p' || n.name === 'li') return `${inner}\n`;
	return inner;
};
const decode = (s: string) =>
	s
		.replace(/&nbsp;/g, ' ')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
		.replace(/&amp;/g, '&');
const text = (n: ChildNode) => clean(decode(textOf(n)));

/** A paragraph set wholly in bold (or bold + italic). */
const allBold = (n: Element) => {
	const visible = (x: ChildNode): string => ((x as any).type === 'text' ? (x as any).data : isEl(x) ? kids(x).map(visible).join('') : '');
	const boldText = (x: ChildNode, inBold: boolean): string => {
		if ((x as any).type === 'text') return inBold ? (x as any).data : '';
		if (!isEl(x)) return '';
		const b = inBold || x.name === 'strong' || x.name === 'b';
		return kids(x).map(k => boldText(k, b)).join('');
	};
	const all = clean(decode(visible(n)));
	return !!all && clean(decode(boldText(n, false))) === all;
};

const docxBlocks = (nodes: ChildNode[], warnings: Warning[]): Block[] => {
	const blocks: Block[] = [];
	const hasTitle = nodes.some(n => isEl(n) && /\btitle\b/.test(n.attribs?.class || ''));
	let lastLevel = 0;
	let merged = false;
	const level = (n: number) => Math.max(1, Math.min(4, n)) as 1 | 2 | 3 | 4;

	for (const n of nodes) {
		if (!isEl(n)) {
			const t = clean(decode((n as any).data || ''));
			if (t) blocks.push({ type: 'paragraph', text: t });
			continue;
		}
		const tag = n.name;
		const h = /^h([1-6])$/.exec(tag);
		if (h) {
			const t = text(n);
			if (!t) continue;
			const cls = n.attribs?.class || '';
			const lv = /\btitle\b/.test(cls) ? 1 : /\bsubtitle\b/.test(cls) ? 2 : Number(h[1]) + (hasTitle ? 1 : 0);
			lastLevel = level(lv);
			blocks.push({ type: 'heading', level: level(lastLevel), text: t });
			continue;
		}
		if (tag === 'ul' || tag === 'ol') {
			// Footnotes and endnotes (mammoth lists them at the end): "[1] text", matching the [1] mark in the text.
			const notes = kids(n).filter((li): li is Element => isEl(li) && /^(foot|end)note-/.test(li.attribs?.id || ''));
			if (notes.length) {
				notes.forEach((li, i) => {
					const t = text(li).replace(/\s*↑$/, '');
					const num = /-(\d+)$/.exec(li.attribs.id)?.[1] || String(i + 1);
					if (t) blocks.push({ type: 'paragraph', text: `[${num}] ${t}` });
				});
				continue;
			}
			const items = listItems(n);
			if (items.length) blocks.push({ type: 'list', ordered: tag === 'ol', items });
			continue;
		}
		if (tag === 'table') {
			const t = tableOf(n);
			if (t.merged) merged = true;
			blocks.push(...tableBlocks(t.rows, t.sources));
			continue;
		}
		const t = text(n);
		if (!t) continue;
		// A short line all in bold, on its own: a heading one level below the one it sits under.
		if (tag === 'p' && t.length <= 80 && !SENTENCE_END.test(t) && allBold(n)) {
			blocks.push({ type: 'heading', level: level(lastLevel + 1), text: t });
			continue;
		}
		for (const part of t.split(/\n+/)) if (clean(part)) blocks.push({ type: 'paragraph', text: clean(part) });
	}
	if (merged) warnings.push({ code: 'merged_cells', message: 'Some table cells were merged in Word: a merged heading fills the columns it covers, a cell merged down repeats in each row it covers.' });
	return blocks;
};

/** List items, nested lists flattened after their parent item. */
const listItems = (list: Element): string[] => {
	const out: string[] = [];
	for (const li of kids(list)) {
		if (!isEl(li) || li.name !== 'li') continue;
		const own = kids(li).filter(k => !(isEl(k) && (k.name === 'ul' || k.name === 'ol')));
		const t = clean(decode(own.map(textOf).join(' '))).replace(/\s*↑$/, '');
		if (t) out.push(t);
		for (const k of kids(li)) if (isEl(k) && (k.name === 'ul' || k.name === 'ol')) out.push(...listItems(k));
	}
	return out;
};

/** A table's rows, with cells merged across (colspan) or down (rowspan) filled with their text. */
export const tableOf = (table: Element) => {
	const trs: Element[] = [];
	const walk = (n: Element) => {
		for (const k of kids(n)) if (isEl(k)) k.name === 'tr' ? trs.push(k) : k.name === 'table' ? null : walk(k);
	};
	walk(table);
	const rows: string[][] = [];
	const sources: number[] = [];
	const down: Record<number, { text: string; left: number }> = {};
	let merged = false;
	for (const tr of trs) {
		const row: string[] = [];
		let col = 0;
		let own = 0;
		const fillDown = () => {
			while (down[col]?.left > 0) {
				row[col] = down[col].text;
				down[col].left -= 1;
				col += 1;
			}
		};
		for (const td of kids(tr)) {
			if (!isEl(td) || (td.name !== 'td' && td.name !== 'th')) continue;
			fillDown();
			const t = kids(td)
				.map(k => text(k))
				.filter(Boolean)
				.join(' ');
			const span = Math.max(1, Number(td.attribs?.colspan) || 1);
			const rspan = Math.max(1, Number(td.attribs?.rowspan) || 1);
			if (span > 1 || rspan > 1) merged = true;
			own += 1;
			// Merged across: the text fills the header row's cells (a heading over several columns); in other rows
			// it stays in its first cell, so a label isn't repeated.
			for (let i = 0; i < span; i++) {
				row[col] = i === 0 || rows.length === 0 ? t : '';
				if (rspan > 1) down[col] = { text: t, left: rspan - 1 };
				col += 1;
			}
		}
		fillDown();
		rows.push(Array.from(row, x => x || ''));
		sources.push(own);
	}
	return { rows, sources, merged };
};

/**
 * A Word table → blocks. Layout tables (forms, CVs) mix section rows, one cell across the whole width, with rows of
 * fields: a full-width row is a paragraph (a heading when it's a short "Label:"), and the rows between are tables,
 * key-value pairs ("Label:" in the first column) or, for one row, a line. Columns empty in every row are dropped.
 */
export const tableBlocks = (all: string[][], sources: number[]): Block[] => {
	const out: Block[] = [];
	const width = Math.max(0, ...all.map(r => r.length));
	let seg: string[][] = [];
	const flush = () => {
		const rows = seg.filter(r => r.some(Boolean)).map(r => [...r, ...Array(width - r.length).fill('')]);
		seg = [];
		if (!rows.length) return;
		const keep = rows[0].map((_, j) => rows.some(r => r[j]));
		const cut = rows.map(r => r.filter((_, j) => keep[j]));
		const w = cut[0].length;
		if (w === 1) return cut.forEach(r => out.push({ type: 'paragraph', text: r[0] }));
		const keyed = (r: string[]) => /[:：]$/.test(r[0]);
		if (w === 2 && cut.filter(keyed).length >= cut.length * 0.6) return out.push({ type: 'kv', pairs: cut.map(r => ({ key: r[0].replace(/[:：]$/, '').trim(), value: r[1] })) });
		if (cut.length === 1) {
			const cells = cut[0].filter(Boolean);
			// "Name: | Rafiq | Phone: | 017…" in one row: pairs.
			if (cells.length >= 2 && cells.length % 2 === 0 && cells.every((c, i) => i % 2 === 1 || /[:：]$/.test(c)))
				return out.push({ type: 'kv', pairs: cells.flatMap((c, i) => (i % 2 ? [] : [{ key: c.replace(/[:：]$/, '').trim(), value: cells[i + 1] }])) });
			return out.push({ type: 'paragraph', text: cells.join(' · ') });
		}
		out.push({ type: 'table', header: cut[0], rows: cut.slice(1) });
	};
	all.forEach((r, i) => {
		const filled = r.filter(Boolean);
		if (width > 1 && sources[i] === 1 && filled.length <= 1) {
			flush();
			const t = filled[0];
			if (t) out.push(t.length <= 60 && /[:：]$/.test(t) ? { type: 'heading', level: 3, text: t.replace(/\s*[:：]$/, '') } : { type: 'paragraph', text: t });
			return;
		}
		seg.push(r);
	});
	flush();
	return out;
};

/** Title, author and dates from docProps/core.xml; the page count Word last saved in docProps/app.xml. */
const docxMeta = async (buffer: Buffer): Promise<ReaderResult['meta']> => {
	const meta: NonNullable<ReaderResult['meta']> = {};
	try {
		const JSZip: any = (await import('jszip')).default;
		const zip = await JSZip.loadAsync(buffer);
		const core: string = (await zip.file('docProps/core.xml')?.async('string')) || '';
		const app: string = (await zip.file('docProps/app.xml')?.async('string')) || '';
		const tag = (xml: string, name: string) => {
			const m = new RegExp(`<${name}[^>]*>([^<]*)</${name}>`).exec(xml);
			return m ? decode(m[1]).trim() || undefined : undefined;
		};
		meta.title = tag(core, 'dc:title');
		meta.author = tag(core, 'dc:creator');
		meta.created = tag(core, 'dcterms:created');
		const pages = Number(tag(app, 'Pages'));
		if (pages > 0) meta.pages = pages;
	} catch {
		/* no metadata */
	}
	for (const k of Object.keys(meta) as (keyof typeof meta)[]) if (meta[k] === undefined) delete meta[k];
	return meta;
};

// ───────────────────────── HTML saved as .doc ─────────────────────────

/** Containers walked through; their children are what counts. */
const CONTAINERS = new Set(['html', 'body', 'div', 'section', 'article', 'main', 'center', 'font', 'span', 'form', 'blockquote', 'tbody', 'header', 'footer', 'nav', 'aside']);
const SKIP = new Set(['head', 'style', 'script', 'meta', 'title', 'link', 'noscript', 'xml', 'template', 'svg']);

/**
 * Word's "Save as Web Page" (and many systems' exports) give HTML named .doc. Read with the same walker as a .docx,
 * after flattening the containers Word wraps everything in.
 */
export const readWordHtml = async (file: InputFile): Promise<ReaderResult> => {
	const { parseDocument } = await import('htmlparser2');
	const head = file.buffer.subarray(0, 4096).toString('latin1');
	const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase() || 'utf-8';
	let html: string;
	try {
		html = new TextDecoder(charset === 'unicode' ? 'utf-16le' : charset).decode(file.buffer);
	} catch {
		html = file.buffer.toString('utf8');
	}
	const dom = parseDocument(html);
	const flat: ChildNode[] = [];
	const walk = (nodes: ChildNode[]) => {
		for (const n of nodes) {
			if (isEl(n)) {
				const name = n.name.toLowerCase().replace(/^[a-z]+:/, '');
				if (SKIP.has(name) || n.name.includes(':') && name !== 'p') continue;
				if (name === 'html' || name === 'body' || (CONTAINERS.has(name) && kids(n).some(k => isEl(k) && (/^(p|h[1-6]|ul|ol|table)$/.test(k.name) || CONTAINERS.has(k.name))))) {
					walk(kids(n));
					continue;
				}
			}
			flat.push(n);
		}
	};
	walk(dom.children as ChildNode[]);
	const warnings: Warning[] = [];
	const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
	const meta: ReaderResult['meta'] = title?.trim() ? { title: decode(title).trim() } : {};
	return { blocks: tidy(docxBlocks(flat, warnings)), meta, warnings };
};

// ───────────────────────── Shared clean-up ─────────────────────────

/** Typed list markers (not Word lists): "•", "-", "1.", "a)" and Word's HTML bullets "·", "o", "§". */
const TYPED_ITEM = /^(?:[•●▪◦‣∙·■□➢➤►✓✔\-–—*§Øo\uF0A7\uF0B7]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])[\s\u00a0]+/;
const TYPED_ORDERED = /^\(?(?:\d{1,3}|[a-zA-Z])[.)][\s\u00a0]+/;

/**
 * Drops paragraphs without a letter or digit (answer lines "____", "-"), and turns two or more paragraphs in a row
 * that start with a typed marker into a list. A lone "o " paragraph stays (it's a word, not a bullet).
 */
export const tidy = (blocks: Block[]): Block[] => {
	for (const b of blocks) if (b.type === 'paragraph') b.text = b.text.replace(/^[-_=*~]{3,}\s*/, '').replace(/\s*[-_=*~]{3,}$/, '');
	const kept = blocks.filter(b => b.type !== 'paragraph' || /[\p{L}\p{N}]/u.test(b.text));
	const out: Block[] = [];
	for (let i = 0; i < kept.length; i++) {
		const b = kept[i];
		const run: string[] = [];
		let j = i;
		while (j < kept.length && kept[j].type === 'paragraph' && TYPED_ITEM.test((kept[j] as any).text)) run.push((kept[j++] as any).text);
		if (run.length >= 2 && !(run.every(t => /^o\s/.test(t)) && run.length < 3)) {
			out.push({ type: 'list', ordered: run.filter(t => TYPED_ORDERED.test(t)).length > run.length / 2, items: run.map(t => t.replace(TYPED_ITEM, '').trim()) });
			i = j - 1;
			continue;
		}
		out.push(b);
	}
	return out;
};

// ───────────────────────── DOC ─────────────────────────

const DOC_BULLET = /^\t*(?:[•●▪◦‣∙·■□➢➤►✓✔\-–—*\uF0A7\uF0B7]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\t+/;
const DOC_ORDERED = /^\t*\(?(?:\d{1,3}|[a-zA-Z])[.)]\t+/;

export const readDoc = async (file: InputFile): Promise<ReaderResult> => {
	const WordExtractor: any = (await import('word-extractor' as string)).default;
	let doc: any;
	try {
		doc = await new WordExtractor().extract(file.buffer);
	} catch {
		throw new ExtractError('That Word file couldn’t be opened. It may be damaged, password-protected, or not really a .doc file.');
	}
	const body: string = doc.getBody() || '';
	const blocks = tidy(docBlocks(body));
	const notes = [doc.getFootnotes?.(), doc.getEndnotes?.()]
		.map((s: string) => String(s || ''))
		.join('\n')
		.split(/\n+/)
		.map(clean)
		.filter(Boolean);
	if (notes.length) blocks.push({ type: 'list', ordered: true, items: notes });
	const boxes = String(doc.getTextboxes?.({ includeHeadersAndFooters: false, includeBody: true }) || '')
		.split(/\n+/)
		.map(clean)
		.filter(Boolean);
	for (const t of boxes) blocks.push({ type: 'paragraph', text: t });
	return { blocks, meta: {} };
};

/** Lines → blocks: table rows (cells between tabs, ending in a tab), list items, headings guessed, paragraphs. */
export const docBlocks = (body: string): Block[] => {
	const lines = body.replace(/\r\n?/g, '\n').split('\n');
	const blocks: Block[] = [];
	let table: string[][] = [];
	let list: { ordered: boolean; items: string[] } | null = null;
	let headings = 0;
	const flushTable = () => {
		if (!table.length) return;
		const width = Math.max(...table.map(r => r.length));
		const rows = table.map(r => [...r, ...Array(width - r.length).fill('')]);
		table = [];
		if (width === 1) return rows.forEach(r => r[0] && blocks.push({ type: 'paragraph', text: r[0] }));
		if (rows.length === 1) return blocks.push({ type: 'paragraph', text: rows[0].filter(Boolean).join(' · ') });
		if (width === 2 && rows.filter(r => /[:：]$/.test(r[0])).length >= rows.length * 0.6)
			return blocks.push({ type: 'kv', pairs: rows.map(r => ({ key: r[0].replace(/[:：]$/, '').trim(), value: r[1] })) });
		blocks.push({ type: 'table', header: rows[0], rows: rows.slice(1) });
	};
	const flushList = () => {
		if (list?.items.length) blocks.push({ type: 'list', ordered: list.ordered, items: list.items });
		list = null;
	};
	lines.forEach((raw, k) => {
		const line = raw.replace(/[\u0007\u000b\f]/g, '\t');
		if (DOC_BULLET.test(line)) {
			flushTable();
			const ordered = DOC_ORDERED.test(line);
			if (!list || list.ordered !== ordered) {
				flushList();
				list = { ordered, items: [] };
			}
			const t = clean(line.replace(DOC_BULLET, ''));
			if (t) list.items.push(t);
			return;
		}
		// A table row: cells between tabs, ended by a tab (Word's end-of-cell mark).
		if (/\t$/.test(line) && clean(line)) {
			flushList();
			table.push(line.replace(/\t$/, '').split('\t').map(clean));
			return;
		}
		flushTable();
		flushList();
		const t = clean(line);
		if (!t) return;
		// No styles in a .doc: a short line without a full stop, followed by text, reads as a heading.
		const next = lines.slice(k + 1).find(x => clean(x));
		if (t.length <= 70 && !SENTENCE_END.test(t) && next !== undefined && !/^\p{Ll}/u.test(t)) {
			headings += 1;
			blocks.push({ type: 'heading', level: headings === 1 && k < 3 ? 1 : 2, text: t });
			return;
		}
		blocks.push({ type: 'paragraph', text: t });
	});
	flushTable();
	flushList();
	return blocks;
};
