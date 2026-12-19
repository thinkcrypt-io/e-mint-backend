/** Blocks → Markdown, plain text and knowledge chunks. DX-07 refines the chunker; this is its first cut. */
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

const TARGET = 1200;
const MAX = 1500;
const TABLE_ROWS = 25;

/** Rows as "Header: value" lines — what a bot answers from best. */
const tableLines = (header: string[], rows: string[][]) =>
	rows.map(r => (header.length ? r.map((v, i) => (v ? `${header[i] || `Column ${i + 1}`}: ${v}` : '')).filter(Boolean).join('; ') : r.filter(Boolean).join('; ')));

export const toChunks = (blocks: Block[]): Chunk[] => {
	const chunks: Chunk[] = [];
	const trail: string[] = [];
	let buf: string[] = [];
	let page: number | undefined;
	const push = (text: string, source: Chunk['source']) => {
		const t = text.trim();
		if (t) chunks.push({ id: `c${chunks.length + 1}`, heading: [...trail], text: t, chars: t.length, source });
	};
	const flush = () => {
		if (buf.length) push(buf.join('\n\n'), { ...(page && { page }) });
		buf = [];
	};
	for (const b of blocks) {
		if (b.type === 'pagebreak') continue;
		if (b.type === 'heading') {
			flush();
			trail.length = Math.min(trail.length, b.level - 1);
			trail[b.level - 1] = b.text;
			trail.length = b.level;
			page = b.page;
			continue;
		}
		if (b.type === 'table') {
			flush();
			const lines = tableLines(b.header, b.rows);
			for (let i = 0; i < lines.length; i += TABLE_ROWS)
				push([b.caption, ...lines.slice(i, i + TABLE_ROWS)].filter(Boolean).join('\n'), { ...(b.page && { page: b.page }), ...(b.sheet && { sheet: b.sheet }), rows: [i + 1, Math.min(i + TABLE_ROWS, lines.length)] });
			continue;
		}
		const text = blockText(b);
		const size = buf.reduce((n, s) => n + s.length + 2, 0);
		if (buf.length && size + text.length > MAX) {
			const last = buf[buf.length - 1];
			flush();
			// One paragraph of overlap keeps a split section readable on both sides.
			if (last.length < TARGET / 2) buf.push(last);
		}
		if (!buf.length) page = (b as any).page;
		if (text.length > MAX) {
			flush();
			for (const piece of splitLong(text)) push(piece, { ...(page && { page }) });
			continue;
		}
		buf.push(text);
	}
	flush();
	return chunks;
};

/** A paragraph longer than a chunk, cut at sentence ends. */
const splitLong = (text: string) => {
	const sentences = text.match(/[^.!?।]+[.!?।]+["')\]]?\s*|[^.!?।]+$/gu) || [text];
	const out: string[] = [];
	let cur = '';
	for (const s of sentences) {
		if (cur && cur.length + s.length > TARGET) {
			out.push(cur.trim());
			cur = '';
		}
		cur += s;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
};
