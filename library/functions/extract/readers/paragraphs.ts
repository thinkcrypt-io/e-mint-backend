/**
 * Plain text → paragraphs, lists and headings, without layout. Used for text files and, until DX-02 reads layout,
 * for a PDF page's text layer. A line break inside a paragraph is a wrap, not a new paragraph, unless the line
 * ends a sentence well short of the page width.
 */
import type { Block } from '../types.js';

const BULLET = /^\s*(?:[•●▪◦‣∙·\-–—*]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+/;
const ORDERED = /^\s*\(?(?:\d{1,3}|[a-zA-Z])[.)]\s+/;

export const textBlocks = (text: string, page?: number, markdown = false): Block[] => {
	const blocks: Block[] = [];
	const lines = String(text || '')
		.replace(/\r/g, '')
		.split('\n')
		.map(l => l.replace(/[ \t]+/g, ' ').trimEnd());
	const widest = Math.max(1, ...lines.map(l => l.trim().length));
	let para: string[] = [];
	let list: { ordered: boolean; items: string[] } | null = null;
	const flushPara = () => {
		if (para.length) blocks.push({ type: 'paragraph', text: para.join(' ').replace(/\s+/g, ' ').trim(), ...(page && { page }) });
		para = [];
	};
	const flushList = () => {
		if (list?.items.length) blocks.push({ type: 'list', ordered: list.ordered, items: list.items, ...(page && { page }) });
		list = null;
	};
	for (const raw of lines) {
		const line = raw.trim();
		if (!line) {
			flushPara();
			flushList();
			continue;
		}
		const md = markdown ? line.match(/^(#{1,4})\s+(.+)$/) : null;
		if (md) {
			flushPara();
			flushList();
			blocks.push({ type: 'heading', level: md[1].length as 1 | 2 | 3 | 4, text: md[2].trim(), ...(page && { page }) });
			continue;
		}
		if (BULLET.test(line)) {
			flushPara();
			const ordered = ORDERED.test(line);
			if (!list || list.ordered !== ordered) {
				flushList();
				list = { ordered, items: [] };
			}
			list.items.push(line.replace(BULLET, '').trim());
			continue;
		}
		// A wrapped continuation of the last list item.
		if (list && /^[\p{Ll}\d]/u.test(line)) {
			list.items[list.items.length - 1] += ` ${line}`;
			continue;
		}
		flushList();
		para.push(line);
		if (/[.!?:।]["')\]]?$/u.test(line) && line.length < widest * 0.7) flushPara();
	}
	flushPara();
	flushList();
	return blocks;
};
