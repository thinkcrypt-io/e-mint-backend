/** Blocks → Markdown, plain text and knowledge chunks (DX-07). */
import type { Block, Chunk } from './types.js';

const cell = (s: string) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

export const blockMarkdown = (b: Block): string => {
	switch (b.type) {
		case 'heading':
			return `${'#'.repeat(b.level)} ${b.text}`;
		case 'paragraph':
			return b.text;
		case 'list':
			return b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : '-'} ${it}`).join('\n');
		case 'table': {
			const width = Math.max(b.header.length, ...b.rows.map(r => r.length), 1);
			const pad = (r: string[]) => Array.from({ length: width }, (_, i) => cell(r[i] ?? ''));
			const head = b.header.length ? pad(b.header) : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
			const lines = [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...b.rows.map(r => `| ${pad(r).join(' | ')} |`)];
			return [b.caption ? `**${b.caption}**` : '', ...lines].filter(Boolean).join('\n');
		}
		case 'kv':
			return b.pairs.map(p => `**${p.key}:** ${p.value}`).join('\n');
		case 'pagebreak':
			return `<!-- page ${b.page} -->`;
	}
};

export const blockText = (b: Block): string => {
	switch (b.type) {
		case 'heading':
		case 'paragraph':
			return b.text;
		case 'list':
			return b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : '•'} ${it}`).join('\n');
		case 'table':
			return [b.header.join('\t'), ...b.rows.map(r => r.join('\t'))].filter(Boolean).join('\n');
		case 'kv':
			return b.pairs.map(p => `${p.key}: ${p.value}`).join('\n');
		case 'pagebreak':
			return '';
	}
};

export const toMarkdown = (blocks: Block[]) => blocks.map(blockMarkdown).filter(Boolean).join('\n\n').trim();
export const toText = (blocks: Block[]) => blocks.map(blockText).filter(Boolean).join('\n\n').trim();

// Chunks are what a bot reads: cut by structure, sized for one idea each.
const TARGET = 1200; // a chunk is closed once it reaches this…
const MAX = 1500; // …and never grows past this (a single sentence or table row longer than it is cut)
const MIN = 300; // pieces smaller than this join a neighbour (headings kept inside the text)
const TABLE_ROWS = 25;

type Source = Chunk['source'];
type Piece = { text: string; page?: number; overlap?: boolean };
type Part = { trail: string[]; text: string; pages: number[]; sheet?: string; rows?: [number, number]; table?: boolean };

/** Rows as "Header: value" lines — what a bot answers from best. Empty rows go. */
const tableLines = (header: string[], rows: string[][]) =>
	rows.map(r => (header.length ? r.map((v, i) => (v ? `${header[i] || `Column ${i + 1}`}: ${v}` : '')) : r).filter(Boolean).join('; '));

/** Text longer than MAX, cut at sentence ends (. ! ? । or a line break), then at spaces, then anywhere. */
export const cutLong = (text: string, max = MAX): string[] => {
	if (text.length <= max) return [text];
	const sentences = text.match(/[^.!?।\n]+(?:[.!?।]+["'’”)\]]?|\n)\s*|[^.!?।\n]+$/gu) || [text];
	const out: string[] = [];
	let cur = '';
	const add = (s: string) => {
		if (cur && cur.length + s.length > max) out.push(cur.trim()), (cur = '');
		cur += s;
	};
	for (const s of sentences) {
		if (s.length <= max) add(s);
		else
			for (let rest = s; rest; ) {
				let cut = rest.length <= max ? rest.length : rest.lastIndexOf(' ', max);
				if (cut < max / 2) cut = Math.min(rest.length, max);
				add(rest.slice(0, cut));
				rest = rest.slice(cut);
				if (rest) out.push(cur.trim()), (cur = '');
			}
	}
	if (cur.trim()) out.push(cur.trim());
	return out.filter(Boolean);
};

/** Lines (list items, pairs, table rows) in groups of at most MAX characters. A line over MAX is cut. */
const groupLines = (lines: string[], max = MAX, most = Infinity): string[][] => {
	const groups: string[][] = [];
	let cur: string[] = [];
	let size = 0;
	for (const line of lines.flatMap(l => cutLong(l, max))) {
		if (cur.length && (size + line.length + 1 > max || cur.length >= most)) groups.push(cur), (cur = []), (size = 0);
		cur.push(line);
		size += line.length + 1;
	}
	if (cur.length) groups.push(cur);
	return groups;
};

const bulleted = (items: string[], ordered: boolean) => items.map((it, i) => `${ordered ? `${i + 1}.` : '•'} ${it}`);

/**
 * Knowledge chunks. Each section (the blocks under one heading) is packed into chunks of up to MAX characters,
 * split at paragraph, item or row ends; a split paragraph section repeats one short paragraph across the cut.
 * Tables too big to sit in the text go in chunks of at most 25 rows (and MAX characters), as `Header: value`
 * lines with the caption on each. Then pieces under MIN characters join the piece before them when it is beside
 * them in the outline (same section, a sibling, parent or child) and the two fit in MAX; headings below the shared
 * trail go into the text.
 */
export const toChunks = (blocks: Block[]): Chunk[] => {
	const parts: Part[] = [];
	// used: some chunk sits under this heading. A heading that never gets one (two headings in a row, a heading
	// at the end) is kept as a line of text in its parent's section, so no words are lost.
	const stack: { level: number; text: string; used?: boolean }[] = [];
	let trail: string[] = [];
	let buf: Piece[] = [];
	let sheet: string | undefined;
	const size = () => buf.reduce((n, p) => n + p.text.length + 2, 0);
	const flush = (keepOverlap = false) => {
		if (!buf.some(p => !p.overlap)) return void (buf = []);
		parts.push({ trail, text: buf.map(p => p.text).join('\n\n'), pages: buf.map(p => p.page).filter((n): n is number => !!n), ...(sheet && { sheet }) });
		stack.forEach(e => (e.used = true));
		const last = buf[buf.length - 1];
		buf = keepOverlap && last.text.length < TARGET / 2 ? [{ ...last, overlap: true }] : [];
	};
	const add = (piece: Piece, overlap = false) => {
		if (buf.length && size() + piece.text.length > MAX) {
			const room = MAX - size();
			// A short lead-in (a title line, "Notes:") takes the first sentences of a long paragraph rather than
			// becoming a chunk of its own.
			if (overlap && !buf.some(p => p.overlap) && size() < MIN && room > MIN) {
				const [head, ...rest] = cutLong(piece.text, room);
				buf.push({ ...piece, text: head });
				flush(true);
				for (const t of cutLong(rest.join(' '))) add({ ...piece, text: t }, overlap);
				return;
			}
			flush(overlap);
			// The repeated paragraph only stays if there is room for it.
			if (size() + piece.text.length > MAX) buf = [];
		}
		buf.push(piece);
		if (size() >= TARGET) flush(overlap);
	};
	const closeTo = (level: number, page?: number) => {
		flush();
		const empty: string[] = [];
		while (stack.length && stack[stack.length - 1].level >= level) {
			const e = stack.pop()!;
			if (!e.used) empty.unshift(e.text);
		}
		if (!empty.length) return;
		trail = stack.map(h => h.text);
		add({ text: empty.join('\n'), page });
		flush();
	};
	for (const b of blocks) {
		if (b.type === 'pagebreak') continue;
		if (b.type === 'heading') {
			closeTo(b.level, b.page);
			stack.push({ level: b.level, text: b.text });
			trail = stack.map(h => h.text); // skipped levels leave no gaps
			continue;
		}
		const page = b.page;
		if (b.type === 'table') {
			if (b.sheet !== sheet) flush(), (sheet = b.sheet);
			const lines = tableLines(b.header, b.rows).filter(Boolean);
			const whole = [b.caption, ...lines].filter(Boolean).join('\n');
			// A small table stays with the text around it ("Prices below:" + the rows).
			if (whole && whole.length <= MAX / 2) {
				add({ text: whole, page });
				continue;
			}
			flush();
			let from = 0;
			for (const g of groupLines(lines, MAX - (b.caption?.length || 0) - 1, TABLE_ROWS)) {
				const rows: [number, number] = [from + 1, from + g.length];
				from += g.length;
				parts.push({ trail, text: [b.caption, ...g].filter(Boolean).join('\n'), pages: page ? [page] : [], table: true, rows, ...(sheet && { sheet }) });
				stack.forEach(e => (e.used = true));
			}
			continue;
		}
		if (b.type === 'paragraph') for (const t of cutLong(b.text)) add({ text: t, page }, true);
		else if (b.type === 'list') for (const g of groupLines(bulleted(b.items, b.ordered))) add({ text: g.join('\n'), page });
		else if (b.type === 'kv') for (const g of groupLines(b.pairs.map(p => `${p.key}: ${p.value}`))) add({ text: g.join('\n'), page });
	}
	closeTo(0);
	return joinSmall(parts).map((p, i) => {
		const pages = [...new Set(p.pages)].sort((x, y) => x - y);
		const source: Source = {
			...(pages.length && { page: pages[0] }),
			...(pages.length > 1 && { pages: [pages[0], pages[pages.length - 1]] as [number, number] }),
			...(p.sheet && { sheet: p.sheet }),
			...(p.rows && { rows: p.rows }),
		};
		return { id: `c${i + 1}`, heading: p.trail, text: p.text, chars: p.text.length, source };
	});
};

const common = (a: string[], b: string[]) => {
	let n = 0;
	while (n < a.length && n < b.length && a[n] === b[n]) n++;
	return a.slice(0, n);
};

/** Small neighbouring sections joined (see toChunks). Table row chunks and different sheets never join. */
const joinSmall = (parts: Part[]): Part[] => {
	const out: Part[] = [];
	for (const p of parts) {
		const prev = out[out.length - 1];
		const c = prev && common(prev.trail, p.trail);
		// Headings below the shared trail go into the text, so nothing is lost. (An already joined part's trail is
		// what its sections share, so its label heads all of them.)
		const text = (q: Part) => [q.trail.slice(c.length).join(' › '), q.text].filter(Boolean).join('\n');
		const joined = prev && `${text(prev)}\n\n${text(p)}`;
		if (
			prev && c.length >= Math.max(prev.trail.length, p.trail.length) - 1 && // same section, siblings, or parent and child
			!prev.table && !p.table && prev.sheet === p.sheet && (prev.text.length < MIN || p.text.length < MIN) && joined.length <= MAX
		) {
			out[out.length - 1] = { trail: c, text: joined, pages: [...prev.pages, ...p.pages], ...(p.sheet && { sheet: p.sheet }) };
			continue;
		}
		out.push(p);
	}
	return out;
};
