/** A page cut at its headings into the sections a person ticks (docs/web-extraction WX-05). Pure. */
import type { Block, Chunk } from '../extract/types.js';
import { toChunks } from '../extract/output.js';
import { titled } from './audit.js';
import { countWords, plain, sha } from './page.js';

/** `at`: where its blocks are in the page's `blocks`. */
export type Section = { id: string; title: string; words: number; at: number[] };
type Page = { title?: string; blocks?: Block[]; shared?: number[]; chunks?: Chunk[]; hash?: string };

const name = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

/**
 * One section per heading that has something under it; a heading with only another heading under it opens that one's
 * section. The page's shared text isn't in any. A section's id is its heading (and its place among equal ones), so
 * it's the same section when the website is read again, wherever it has moved to.
 */
export const sectionsOf = (p: Page): Section[] => {
	const blocks = p.blocks || [];
	const drop = new Set(p.shared || []);
	const out: { title: string; at: number[]; body: boolean }[] = [];
	blocks.forEach((b, i) => {
		if (drop.has(i) || b.type === 'pagebreak') return;
		let cur = out[out.length - 1];
		if (b.type === 'heading') {
			if (!cur || cur.body) out.push({ title: b.text, at: [i], body: false });
			else {
				cur.title = b.text;
				cur.at.push(i);
			}
			return;
		}
		if (!cur) out.push((cur = { title: '', at: [], body: false }));
		cur.at.push(i);
		cur.body = true;
	});
	const times = new Map<string, number>();
	return out.map(({ title, at }) => {
		const k = title ? sha(name(title)).slice(0, 12) : 'start';
		const n = (times.get(k) || 0) + 1;
		times.set(k, n);
		return { id: n > 1 ? `${k}.${n}` : k, title: title.slice(0, 300), words: countWords(at.map(i => plain(blocks[i])).join('\n')), at };
	});
};

/** The text of the ticked sections (all of the page's own when `ids` is null): how much, its hash, and its chunks. */
export const pickOf = (p: Page, ids: string[] | null) => {
	const blocks = p.blocks || [];
	const want = ids && new Set(ids);
	const got = sectionsOf(p).filter(s => !want || want.has(s.id));
	const own = got.flatMap(s => s.at).map(i => blocks[i]);
	const text = own.map(plain).join('\n');
	return { sections: got.map(s => s.id), words: countWords(text), hash: sha(text), chunks: () => (own.length ? toChunks(titled(p.title, own)) : []) };
};
