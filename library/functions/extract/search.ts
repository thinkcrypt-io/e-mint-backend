/**
 * Finding the entries of a big knowledge base that answer a question, without AI: the super admin's test chat
 * (webExtract/chat.ts) and Hades himself (chatbot/generated.ts) both look here.
 */
import { tidyTitle, wideIn } from './knowledge.js';

export type Known = { _id: any; kind: string; title: string; content: string; page: string; url: string; pageTitle: string };

/** Tokens of the best matches sent from a knowledge base that's too big to send whole. */
const PART = 25_000;

export const tokens = (s: string) => {
	const wide = wideIn(s);
	return (s.length - wide) / 2.8 + wide * 1.1;
};

/** Words by how they start, so "deliveries" finds "delivery" and a Bangla ending doesn't hide the word. */
const terms = (s: string) =>
	tidyTitle(s)
		.split(' ')
		.filter(w => w.length > 1)
		.map(w => (w.length > 5 ? w.slice(0, 5) : w.replace(/s$/, '')));

/** The entries that match best (BM25, a title counting twice), as many as fit, in the knowledge base's own order. */
export const bestOf = (entries: Known[], query: string, room = PART) => {
	const want = [...new Set(terms(query))];
	const docs = entries.map(e => {
		const list = terms(`${e.title} ${e.title} ${e.content}`);
		const n = new Map<string, number>();
		for (const t of list) n.set(t, (n.get(t) || 0) + 1);
		return { size: list.length, n };
	});
	const average = docs.reduce((n, d) => n + d.size, 0) / (docs.length || 1) || 1;
	const rare = new Map(
		want.map(t => {
			const has = docs.filter(d => d.n.has(t)).length;
			return [t, Math.log(1 + (docs.length - has + 0.5) / (has + 0.5))];
		})
	);
	const scored = docs
		.map((d, i) => ({ i, score: want.reduce((sum, t) => sum + (rare.get(t)! * (d.n.get(t) || 0) * 2.2) / ((d.n.get(t) || 0) + 1.2 * (0.25 + (0.75 * d.size) / average)), 0) }))
		.filter(d => d.score > 0)
		.sort((a, b) => b.score - a.score || a.i - b.i);
	const keep: number[] = [];
	let used = 0;
	for (const { i } of scored) {
		const size = tokens(`${entries[i].title}\n${entries[i].content}\n${entries[i].pageTitle} ${entries[i].url}`) + 10;
		if (used + size > room) continue;
		used += size;
		keep.push(i);
	}
	return keep.sort((a, b) => a - b).map(i => entries[i]);
};
