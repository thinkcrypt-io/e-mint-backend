/**
 * The end of a crawl (docs/web-extraction): which text the site's pages share, which pages are copies, what is wrong
 * with each page, and what the site says about itself. Pages are read from the database a few at a time, so a
 * site of thousands of pages never sits in memory.
 */
import WebExtraction from '../../models/tenancy/webExtraction.model.js';
import WebPage from '../../models/tenancy/webPage.model.js';
import { toChunks } from '../extract/output.js';
import type { Block } from '../extract/types.js';
import { blockKey, countWords, plain, sha } from './page.js';
import type { Site } from './urls.js';

/** Every problem a page can have. `bad` ones break something for a visitor or a search engine. */
export const ISSUES: Record<string, 'bad' | 'warn' | 'info'> = {
	broken: 'bad',
	unreachable: 'bad',
	broken_links: 'bad',
	missing_title: 'bad',
	needs_js: 'bad',
	partial_js: 'warn',
	refused: 'warn',
	duplicate_title: 'warn',
	missing_description: 'warn',
	missing_h1: 'warn',
	thin: 'warn',
	noindex: 'warn',
	slow: 'warn',
	images_without_alt: 'warn',
	not_linked: 'warn',
	duplicate_content: 'warn',
	duplicate_description: 'info',
	long_title: 'info',
	several_h1: 'info',
	not_in_sitemap: 'info',
	cut: 'info',
};

const SLOW_MS = 3000;
const THIN_WORDS = 50;
const LONG_TITLE = 65;
/** An app's page with less than this of its own probably brings the rest with JavaScript. */
const PARTIAL_WORDS = 40;

/** Blocks left once the shared ones go; a heading whose text all went goes with it. */
export const ownBlocks = (blocks: Block[], shared: Set<number>) => {
	const drop = new Set(shared);
	for (let i = 0; i < blocks.length; i++) {
		const h = blocks[i];
		if (h.type !== 'heading' || drop.has(i)) continue;
		let had = false, has = false;
		for (let j = i + 1; j < blocks.length; j++) {
			const b = blocks[j];
			if (b.type === 'heading') {
				if (b.level <= h.level) break;
				continue;
			}
			had = true;
			if (!shared.has(j)) {
				has = true;
				break;
			}
		}
		if (had && !has) drop.add(i);
	}
	return { own: blocks.filter((_, i) => !drop.has(i)), dropped: [...drop].sort((a, b) => a - b) };
};

/** A page's blocks for cutting into chunks: each chunk then says which page it's from, even without a heading of its own. */
export const titled = (title: string | undefined, own: Block[]): Block[] =>
	own[0]?.type === 'heading' && own[0].level === 1 ? own : [...(title ? [{ type: 'heading', level: 1, text: title } as Block] : []), ...own.map(b => (b.type === 'heading' && b.level === 1 ? { ...b, level: 2 as const } : b))];

type Tally = Map<string, { value: string; pages: number }>;
const count = (map: Tally, values: string[] | undefined, key = (v: string) => v.toLowerCase()) => {
	const seen = new Set<string>();
	for (const v of values || []) {
		const k = key(v);
		if (!k || seen.has(k)) continue;
		seen.add(k);
		const had = map.get(k);
		had ? (had.pages += 1) : map.set(k, { value: v, pages: 1 });
	}
};
const top = (map: Tally, n: number) => [...map.values()].sort((a, b) => b.pages - a.pages).slice(0, n);

export const finishSite = async (runId: any, site: Site, alive: () => void) => {
	const run: any = await WebExtraction.findById(runId).select('+sharedKeys').lean();
	// The page's own light facts, all pages at once.
	const all: any[] = await WebPage.find(
		{ run: runId, kind: { $ne: 'shared' } },
		{ kind: 1, key: 1, url: 1, outcome: 1, order: 1, depth: 1, title: 1, description: 1, h1: 1, canonical: 1, noindex: 1, needsJs: 1, words: 1, ms: 1, noAlt: 1, cut: 1, inSitemap: 1, textHash: 1, siteName: 1, lang: 1, languages: 1, emails: 1, phones: 1, social: 1, addresses: 1, hours: 1 }
	)
		.sort({ order: 1, _id: 1 })
		.lean();
	const pages = all.filter(p => p.kind === 'page');
	const ok = pages.filter(p => p.outcome === 'ok');
	const byKey = new Map(ok.map(p => [p.key, p]));

	// ── Copies: a page that names another as its original, then pages with the very same text.
	const copyOf = new Map<string, string>();
	for (const p of ok) {
		if (!p.canonical || !site.has(p.canonical)) continue;
		const to = site.key(p.canonical);
		// Two pages naming each other, or a chain, would leave no original: only one step, to a page that stands by itself.
		const original = byKey.get(to);
		if (to !== p.key && original && (!original.canonical || !site.has(original.canonical) || site.key(original.canonical) === to)) copyOf.set(p.key, to);
	}
	const firstWith = new Map<string, string>();
	for (const p of ok) {
		if (copyOf.has(p.key) || !p.words || p.words < 5) continue;
		const first = firstWith.get(p.textHash);
		first ? copyOf.set(p.key, first) : firstWith.set(p.textHash, p.key);
	}

	// ── Text on many pages. Long text on a fifth of them, short text ("Share", "Read more") on half.
	const originals = { run: runId, kind: 'page', outcome: 'ok', key: { $nin: [...copyOf.keys()] } };
	const nOriginals = ok.length - copyOf.size;
	const times = new Map<string, number>();
	for await (const p of WebPage.find(originals, { blocks: 1 }).lean().cursor({ batchSize: 20 })) {
		alive();
		for (const k of new Set(((p as any).blocks || []).map((b: Block) => sha(blockKey(b))) as string[])) times.set(k, (times.get(k) || 0) + 1);
	}
	const long = Math.max(3, Math.ceil(nOriginals * 0.2)), short = Math.max(3, Math.ceil(nOriginals * 0.5));
	// A page's main heading is its own even when others have the same one.
	// What was shared at the last reading stays so while two pages have it: otherwise a page or two more or less would
	// move it in and out of every page's text, and each would look changed to the knowledge base.
	const before = new Set<string>(run.sharedKeys || []);
	const isShared = (b: Block, k: string) => {
		const n = times.get(k) || 0;
		return !(b.type === 'heading' && b.level === 1) && (n >= (plain(b).length >= 40 ? long : short) || (n > 1 && before.has(k)));
	};

	const sharedBlocks: Block[] = [];
	const kept = new Set<string>();
	const linkedFrom = new Map<string, number>();
	const dead = new Map(pages.filter(p => ['broken', 'unreachable'].includes(p.outcome)).map(p => [p.key, p]));
	const deadFiles = all.filter(p => p.kind === 'file' && ['broken', 'unreachable'].includes(p.outcome));
	deadFiles.forEach(p => dead.set(p.key, p));
	const brokenOn = new Map<string, any[]>();
	const ownWords = new Map<string, number>();
	const partials = new Set<string>();
	let ops: any[] = [];
	const write = async (force = false) => {
		if (!ops.length || (!force && ops.length < 40)) return;
		await WebPage.bulkWrite(ops, { ordered: false });
		ops = [];
	};
	let chunks = 0, tables = 0, chars = 0, words = 0;
	for await (const doc of WebPage.find({ run: runId, kind: 'page', outcome: 'ok' }, { key: 1, title: 1, blocks: 1, links: 1, needsJs: 1, app: 1, loading: 1 }).sort({ order: 1, _id: 1 }).allowDiskUse(true).lean().cursor({ batchSize: 20 })) {
		alive();
		const p: any = doc;
		for (const l of p.links || []) if (l.key !== p.key) linkedFrom.set(l.key, (linkedFrom.get(l.key) || 0) + 1);
		const broken = (p.links || []).filter((l: any) => dead.has(l.key)).map((l: any) => ({ url: dead.get(l.key).url, text: l.text }));
		if (broken.length) brokenOn.set(p.key, broken.slice(0, 50));
		const copy = copyOf.has(p.key);
		const blocks: Block[] = p.blocks || [];
		const shared = new Set<number>();
		if (!copy)
			blocks.forEach((b, i) => {
				const k = sha(blockKey(b));
				if (!isShared(b, k)) return;
				shared.add(i);
				if (!kept.has(k)) kept.add(k), sharedBlocks.push(b);
			});
		const { own, dropped } = ownBlocks(blocks, shared);
		const text = own.map(plain).join('\n');
		const made = copy || !own.length ? [] : toChunks(titled(p.title, own));
		const w = countWords(text);
		ownWords.set(p.key, w);
		const partial = !p.needsJs && (!!p.loading || (!!p.app && w < PARTIAL_WORDS));
		if (partial) partials.add(p.key);
		if (!copy) {
			chunks += made.length;
			tables += own.filter(b => b.type === 'table').length;
			chars += text.length;
			words += w;
		}
		ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: { shared: dropped, chunks: made, ownWords: w, hash: sha(text), brokenLinks: broken.slice(0, 50), partial, ...(copy && { duplicateOf: byKey.get(copyOf.get(p.key)!)?.url }) } } } });
		await write();
	}
	await write(true);

	// ── The shared text, once.
	await WebPage.deleteMany({ run: runId, kind: 'shared' });
	if (sharedBlocks.length) {
		const text = sharedBlocks.map(plain).join('\n');
		const made = toChunks([{ type: 'heading', level: 1, text: 'On many pages of the website' }, ...sharedBlocks.map(b => (b.type === 'heading' && b.level === 1 ? { ...b, level: 2 as const } : b))]);
		await WebPage.create({ run: runId, kind: 'shared', key: '#shared', url: site.origin, title: 'Text shared by many pages', state: 'done', outcome: 'ok', order: 1000, blocks: sharedBlocks, chunks: made, words: countWords(text), ownWords: countWords(text), hash: sha(text) });
		chunks += made.length;
		words += countWords(text);
		chars += text.length;
	}

	// ── What's wrong with each page.
	const group = (field: string) => {
		const m = new Map<string, number>();
		for (const p of ok) if (!copyOf.has(p.key) && !p.noindex && p[field]) m.set(p[field].toLowerCase(), (m.get(p[field].toLowerCase()) || 0) + 1);
		return m;
	};
	const titles = group('title'), descriptions = group('description');
	const hasSitemap = !!run.site?.sitemap?.found?.length;
	const tally: Record<string, number> = {};
	for (const p of all) {
		alive();
		const issues: string[] = [];
		const from = linkedFrom.get(p.key) || 0;
		if (['broken', 'unreachable', 'refused'].includes(p.outcome)) issues.push(p.outcome);
		if (p.kind === 'page' && p.outcome === 'ok') {
			const copy = copyOf.has(p.key);
			if (brokenOn.has(p.key)) issues.push('broken_links');
			if (p.needsJs) issues.push('needs_js');
			else if (partials.has(p.key)) issues.push('partial_js');
			if (p.noindex) issues.push('noindex');
			if (!p.title) issues.push('missing_title');
			else if (p.title.length > LONG_TITLE) issues.push('long_title');
			if (p.ms > SLOW_MS) issues.push('slow');
			if (p.noAlt) issues.push('images_without_alt');
			if (p.cut) issues.push('cut');
			if (copy) {
				// Pointing search engines to the original is how it's meant to be done; a copy that doesn't is a problem.
				if (!p.canonical || site.key(p.canonical) === p.key) issues.push('duplicate_content');
			} else if (!p.noindex) {
				if (p.title && titles.get(p.title.toLowerCase())! > 1) issues.push('duplicate_title');
				if (!p.description) issues.push('missing_description');
				else if (descriptions.get(p.description.toLowerCase())! > 1) issues.push('duplicate_description');
				if (!p.needsJs) {
					if (!p.h1?.length) issues.push('missing_h1');
					else if (p.h1.length > 1) issues.push('several_h1');
					if ((p.words || 0) < THIN_WORDS) issues.push('thin');
				}
				if (hasSitemap && !p.inSitemap && !run.site.sitemap.capped) issues.push('not_in_sitemap');
			}
			if (p.inSitemap && !from && p.order > 0) issues.push('not_linked');
		}
		issues.forEach(i => (tally[i] = (tally[i] || 0) + 1));
		ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: { issues, linkedFrom: from, ...(p.depth === 99 && { depth: null }) } } } });
		await write();
	}
	await write(true);

	// ── What the site says about itself.
	const emails: Tally = new Map(), phones: Tally = new Map(), social: Tally = new Map(), addresses: Tally = new Map(), hours: Tally = new Map(), langs: Tally = new Map(), names: Tally = new Map();
	for (const p of ok) {
		count(emails, p.emails);
		count(phones, p.phones, v => v.replace(/\D/g, '').slice(-10));
		count(social, p.social, v => v.toLowerCase().replace(/^https?:\/\/(?:www\.)?/, ''));
		count(addresses, p.addresses, v => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''));
		count(hours, p.hours);
		count(langs, [p.lang, ...(p.languages || [])].filter(Boolean).map((l: string) => l.split('-')[0]));
		count(names, p.siteName ? [p.siteName] : []);
	}
	const home = ok.find(p => p.key === '/') || ok[0];
	const by = (o: string) => pages.filter(p => p.outcome === o).length;
	const files = all.filter(p => p.kind === 'file');
	const okFiles: any[] = await WebPage.find({ run: runId, kind: 'file', outcome: 'ok' }, { words: 1 }).lean();
	const nFileChunks: any[] = await WebPage.aggregate([{ $match: { run: run._id, kind: 'file', outcome: 'ok' } }, { $group: { _id: null, n: { $sum: { $size: { $ifNull: ['$chunks', []] } } } } }]);
	const siteName = top(names, 1)[0]?.value || '';
	const notes: string[] = [...(run.notes || [])];
	const js = tally.needs_js || 0;
	if (js) notes.push(`${js === 1 ? '1 page draws' : `${js.toLocaleString('en')} pages draw`} ${js === 1 ? 'its' : 'their'} text with JavaScript, so ${js === 1 ? 'its' : 'their'} text couldn’t be read.`);
	const variantPaths = ((await WebExtraction.findById(runId, { variantPaths: 1 }).lean()) as any)?.variantPaths || [];
	if (variantPaths.length) notes.push(`Only 20 versions were read of pages that differ just by what’s after the “?”: ${variantPaths.slice(0, 5).join(', ')}${variantPaths.length > 5 ? ` and ${variantPaths.length - 5} more` : ''}.`);

	return {
		...(siteName && { name: siteName.slice(0, 200) }),
		sharedKeys: [...kept].slice(0, 5000),
		notes,
		issues: tally,
		stats: {
			pages: ok.length, broken: by('broken'), unreachable: by('unreachable'), refused: by('refused'), blocked: by('blocked'), redirects: by('redirect'), skipped: by('skipped'), other: by('other') + by('unreadable'),
			copies: copyOf.size, files: okFiles.length, filesFound: files.length, words: words + okFiles.reduce((n, f) => n + (f.words || 0), 0), chars, tables, chunks: chunks + (nFileChunks[0]?.n || 0),
			sharedBlocks: sharedBlocks.length,
			ms: ok.length ? Math.round(ok.reduce((n, p) => n + (p.ms || 0), 0) / ok.length) : 0,
		},
		facts: {
			title: home?.title || '', description: home?.description || '', emails: top(emails, 10), phones: top(phones, 10), social: top(social, 12), addresses: top(addresses, 6), hours: top(hours, 3), languages: top(langs, 10),
		},
	};
};
