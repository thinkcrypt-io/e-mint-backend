/**
 * What's ticked on a website (docs/web-extraction WX-06) and how that compares with its knowledge base (WX-11).
 * A page's ticks are one `web-picks` document; they outlive its `web-pages`, which are replaced at each reading.
 */
import WebKnowledge from '../../models/tenancy/webKnowledge.model.js';
import WebPage from '../../models/tenancy/webPage.model.js';
import WebPick from '../../models/tenancy/webPick.model.js';
import { pickOf, sectionsOf } from './sections.js';
import type { Site } from './urls.js';

/** Pages that can be ticked: read, with text of their own. */
export const CAN_PICK = { state: 'done', outcome: 'ok', ownWords: { $gt: 0 } };
const LIGHT = { key: 1, kind: 1, url: 1, title: 1, order: 1, ownWords: 1, hash: 1 };
/** Pages first, then files, then the shared text. */
const place = (p: any) => (p.kind === 'shared' ? 20_000 : p.kind === 'file' ? 10_000 : 0) + (p.kind === 'shared' ? 0 : p.order || 0);

export type PickState = 'new' | 'in' | 'changed' | 'out' | '';
/** Where a page stands: to be written, in the knowledge base, changed since, or to be taken out. */
export const stateOf = (p?: any): PickState => {
	if (!p) return '';
	if (!p.ticked || p.state === 'gone') return p.built ? 'out' : '';
	if (!p.built) return p.state === 'ok' ? 'new' : '';
	return p.state === 'unread' || p.hash === p.built ? 'in' : 'changed';
};

const whole = (p: any) => ({ kind: p.kind, url: p.url, title: p.title || '', order: place(p), ticked: true, all: true, sections: [], words: p.ownWords || 0, hash: p.hash || '', state: 'ok' });
const put = (run: any, key: string, set: any) => ({ updateOne: { filter: { run, key }, update: { $set: set }, upsert: true } });

/** Untick: a page with entries stays on the list until the next build has taken them out. */
const untick = async (run: any, keys: string[]) => {
	const find = { run, key: { $in: keys } };
	await WebPick.updateMany(find, { $set: { ticked: false, all: false, sections: [] } });
	await WebPick.deleteMany({ ...find, ticked: false, built: '', job: { $exists: false } });
};

/** Tick or untick whole pages by name. Copies of another page are left out unless named one by one. */
export const pickPages = async (run: any, keys: string[], on: boolean) => {
	if (!on) return untick(run, keys);
	const pages: any[] = await WebPage.find({ run, ...CAN_PICK, key: { $in: keys } }, LIGHT).lean();
	for (let i = 0; i < pages.length; i += 500) await WebPick.bulkWrite(pages.slice(i, i + 500).map(p => put(run, p.key, whole(p))), { ordered: false });
};

/** The ticked sections of one page. All of them is the whole page, so sections added to it later come too. */
export const pickSections = async (run: any, page: any, ids: string[]) => {
	const all = sectionsOf(page).map(s => s.id);
	const got = all.filter(id => ids.includes(id));
	if (!got.length) return untick(run, [page.key]);
	const { words, hash } = pickOf(page, got);
	const part = got.length < all.length;
	await WebPick.bulkWrite([put(run, page.key, { ...whole(page), ...(part && { all: false, sections: got, words, hash }) })]);
};

/** What's ticked and what the next build would do, for the bar under the list. */
export const summaryOf = (picks: any[]) => {
	const of = (s: PickState) => picks.filter(p => stateOf(p) === s).length;
	const on = picks.filter(p => p.ticked && p.state !== 'gone');
	return { pages: on.length, words: on.reduce((n, p) => n + (p.words || 0), 0), new: of('new'), changed: of('changed'), out: of('out'), in: of('in') };
};
export const picksOf = (run: any): Promise<any[]> => WebPick.find({ run }, { key: 1, kind: 1, url: 1, title: 1, ticked: 1, all: 1, sections: 1, words: 1, hash: 1, built: 1, state: 1 }).lean() as any;

/**
 * After the website was read again: each ticked page's text as it is now, and which pages have gone. A page that
 * wasn't found is only gone when the whole website was read; otherwise nothing is known, and its entries stay.
 */
export const reconcilePicks = async (run: any, site: Site, how: { complete: boolean; files: boolean }) => {
	const picks: any[] = await WebPick.find({ run }).lean();
	for (let i = 0; i < picks.length; i += 100) {
		const some = picks.slice(i, i + 100);
		const pages = new Map((await WebPage.find({ run, key: { $in: some.map(p => p.key) } }, { ...LIGHT, outcome: 1, status: 1, to: 1 }).lean()).map((p: any) => [p.key, p]));
		const ops: any[] = [];
		const set = (p: any, data: any) => ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: data } } });
		for (const p of some) {
			const now = pages.get(p.key);
			if (now?.outcome === 'ok') {
				// Its text didn't come this time (a slow script, an empty answer): keep what there is.
				if (!now.ownWords) set(p, { state: 'unread' });
				else if (!p.ticked) set(p, { state: 'ok', url: now.url, title: now.title || '' });
				else if (p.all) set(p, whole(now));
				else {
					const full: any = await WebPage.findOne({ run, key: p.key }, { title: 1, blocks: 1, shared: 1 }).lean();
					const { sections, words, hash } = pickOf(full, p.sections);
					set(p, { ...whole(now), all: false, sections, words, hash, ticked: sections.length > 0 });
				}
				continue;
			}
			const moved = now?.outcome === 'redirect' && now.to && site.has(now.to) ? site.key(now.to) : '';
			const gone = now ? now.outcome === 'redirect' || (now.outcome === 'broken' && [404, 410].includes(now.status)) : p.kind === 'file' ? how.complete && how.files : how.complete;
			set(p, { state: gone ? 'gone' : 'unread' });
			// The page has a new address: what was ticked moves with it.
			if (moved && p.ticked && moved !== p.key && !(await WebPick.exists({ run, key: moved }))) {
				const target: any = await WebPage.findOne({ run, key: moved, ...CAN_PICK }).lean();
				if (target) await pickSections(run, target, p.all ? sectionsOf(target).map(s => s.id) : p.sections);
			}
		}
		if (ops.length) await WebPick.bulkWrite(ops, { ordered: false });
	}
	// Nothing left to say about these.
	await WebPick.deleteMany({ run, built: '', $or: [{ ticked: false }, { state: 'gone' }] });
};

export const deletePicks = (run: any) => Promise.all([WebPick.deleteMany({ run }), WebKnowledge.deleteMany({ run })]);
