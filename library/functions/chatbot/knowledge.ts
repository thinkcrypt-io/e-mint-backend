import mongoose from 'mongoose';
import ModelDefinition from '../../models/builder/modelDefinition.model.js';
import Organization from '../../models/tenancy/organization.model.js';
import { compiledModel, syncDynamicModels } from '../dynamicModels.function.js';
import { currentScope } from '../tenantScope.function.js';
import { liveFind } from '../drafts.function.js';
import { CHAT_ROUTES } from './kit.js';
import { generatedSources, generatedText, pageKey } from './generated.js';
import { siteBase, websitesText } from './websites.js';

/**
 * What a project's chatbot knows (docs/chatbot D5), as one text for the AI's instructions:
 *   - the business (the project's business details, or its organization's)
 *   - the active Chatbot knowledge articles — topic "rules" are instructions, the rest are facts
 *   - records of the project's own models picked on the Chatbot page: all of them, only some, or all but some
 *   - what Hades wrote from the project's files and websites (generated.ts): whole when it fits, else looked up for
 *     each question (`searched`)
 *   - every page of the websites listed there (websites.ts), last — the first to be trimmed
 * Kept for 2 minutes per project and settings version. Capped at the AI's share (MAX, or MAX_LARGE for the big
 * hosted models), the articles first.
 */
const TTL = 2 * 60 * 1000;
export const MAX = 150_000;
/** Claude, GPT and Gemini read far more (about 120k tokens here); Mint AI (a small model) keeps MAX. */
export const MAX_LARGE = 480_000;
export const maxFor = (provider?: string) => (provider && !['runpod', 'hades'].includes(provider) ? MAX_LARGE : MAX);
const PER_RECORD = 1500;
const cache = new Map<string, { at: number; out: Knowledge }>();

export type Knowledge = { rules: string; text: string; chars: number; trimmed: boolean; counts: { articles: number; records: number; pages?: number; entries?: number }; /** The entries didn't fit: look the question up (generated.ts). */ searched?: boolean };

/** Fields a bot never reads: secrets, files and links to other records. */
const SKIP_KINDS = new Set(['password', 'image', 'images', 'file', 'files', 'color', 'reference', 'references', 'icon', 'json', 'vseo', 'seo', 'location']);

export const plain = (v: any): string => {
	if (v === null || v === undefined || v === '') return '';
	if (typeof v === 'boolean') return v ? 'yes' : 'no';
	if (v instanceof Date) return v.toISOString().slice(0, 10);
	if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(', ');
	if (typeof v === 'object') {
		// Key-value pairs (WO-59) and other small objects
		if ('key' in v && 'value' in v) return `${plain(v.key)}: ${plain(v.value)}`;
		return Object.entries(v)
			.filter(([k]) => !k.startsWith('_'))
			.map(([k, x]) => `${k}: ${plain(x)}`)
			.join('; ')
			.slice(0, 500);
	}
	return String(v)
		.replace(/<(br|\/p|\/li|\/h\d)[^>]*>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/[ \t]+/g, ' ')
		.replace(/\n\s*\n+/g, '\n')
		.trim();
};

/** The fields a picked model offers the bot: what the Chatbot page lists. */
export const readableFields = (def: any) =>
	(def?.fields || []).filter((f: any) => f?.key && !SKIP_KINDS.has(f.kind)).map((f: any) => ({ key: f.key, label: f.label || f.key, kind: f.kind }));

/** A record's name for the picker: the model's display field, else its first filled text field. */
export const recordLabel = (def: any, r: any) => {
	const keys = [def?.displayField, 'name', 'title', ...(def?.fields || []).filter((f: any) => f.kind === 'text').map((f: any) => f.key)].filter(Boolean);
	for (const k of keys) {
		const v = plain(r?.[k]);
		if (v) return v.slice(0, 120);
	}
	return String(r?._id || '');
};

const businessText = async (project: any) => {
	let b = project?.business;
	if (!b?.name) {
		const org: any = await Organization.findById(project?.organization, { name: 1, business: 1 }).lean();
		b = org?.business?.name ? org.business : { name: org?.name };
	}
	const lines = [
		b?.name && `Name: ${b.name}`,
		b?.website && `Website: ${b.website}`,
		b?.phone && `Phone: ${b.phone}`,
		b?.email && `Email: ${b.email}`,
		b?.address && `Address: ${b.address}`,
	].filter(Boolean);
	return lines.length ? `## The business\n${lines.join('\n')}` : '';
};

const recordsText = async (src: any) => {
	const def: any = await ModelDefinition.findOne({ route: src.route, active: { $ne: false } }).lean();
	const Model = def ? compiledModel(def.name) : null;
	if (!Model) return { text: '', count: 0 };
	const offered = readableFields(def);
	const fields = src.fields?.length ? offered.filter((f: any) => src.fields.includes(f.key)) : offered;
	if (!fields.length) return { text: '', count: 0 };
	// Only what's live: switched-off records stay out
	const filter: any = {};
	for (const key of ['active', 'isActive']) if (def.fields.some((f: any) => f.key === key && f.kind === 'boolean')) filter[key] = { $ne: false };
	// Picked records: only these, or every one but these
	// ObjectIds, not strings: a model with drafts matches them inside its published copy, where nothing casts them
	const ids = (src.records || []).filter((x: any) => /^[a-f0-9]{24}$/i.test(String(x))).map((x: any) => new mongoose.Types.ObjectId(String(x)));
	if (src.mode === 'only') {
		if (!ids.length) return { text: '', count: 0 };
		filter._id = { $in: ids };
	} else if (src.mode === 'except' && ids.length) filter._id = { $nin: ids };
	// A model with drafts: the published version of each record (docs/cms)
	const rows: any[] = await liveFind(def, Model, { query: filter, sort: { createdAt: -1 }, limit: src.mode === 'only' ? ids.length : Math.min(Number(src.limit) || 100, 300) });
	if (!rows.length) return { text: '', count: 0 };
	const lines = rows.map(r =>
		`- ${fields
			.map((f: any): [string, string] => [f.label, plain(r[f.key])])
			.filter(([, v]: [string, string]) => v)
			.map(([l, v]: [string, string]) => `${l}: ${v}`)
			.join(' | ')}`.slice(0, PER_RECORD)
	);
	return { text: `## ${src.label || def.title || def.name}\n${lines.join('\n')}`, count: rows.length };
};

/** The websites' text (websites.ts) without the pages Hades has already written knowledge from. */
const without = (text: string, pages: Set<string>) => {
	if (!pages.size) return text;
	const kept = text.split(/^(?=### Page: |## The website )/m).filter(part => {
		const url = /^### Page: (\S+)/.exec(part)?.[1];
		return !url || !pages.has(pageKey(url));
	});
	// A website with no page left has only its heading.
	return kept.filter((part, i) => part.startsWith('### Page: ') || !part.startsWith('## The website ') || kept[i + 1]?.startsWith('### Page: ')).join('').trim();
};

export const buildKnowledge = async (project: any, settings: any, { fresh = false } = {}): Promise<Knowledge> => {
	const made = await generatedSources(project);
	const key = `${currentScope()?.project || 'admin'}:${new Date(settings?.updatedAt || 0).getTime()}:${made.version}`;
	const hit = cache.get(key);
	if (!fresh && hit && Date.now() - hit.at < TTL) return hit.out;

	await syncDynamicModels({});
	const kdef: any = await ModelDefinition.findOne({ route: CHAT_ROUTES.knowledge, active: { $ne: false } }).lean();
	const KModel = kdef ? compiledModel(kdef.name) : null;
	const articles: any[] = KModel ? await KModel.find({ active: { $ne: false } }).sort({ order: 1, createdAt: 1 }).limit(500).lean() : [];
	const rules = articles.filter(a => a.topic === 'rules').map(a => `- ${a.title}: ${plain(a.content)}`);
	const facts = articles.filter(a => a.topic !== 'rules').map(a => `### ${a.title}\n${plain(a.content)}`);

	const parts: string[] = [];
	const business = await businessText(project).catch(() => '');
	if (business) parts.push(business);
	if (facts.length) parts.push(`## Knowledge articles\n\n${facts.join('\n\n')}`);
	let records = 0;
	for (const src of settings?.sources || []) {
		const r = await recordsText(src).catch((e: any) => (console.error('chatbot source:', src.route, e?.message), { text: '', count: 0 }));
		if (r.text) parts.push(r.text);
		records += r.count;
	}

	const max = maxFor(settings?.provider);
	// Up to three fifths of the room, and never more than what's left after the facts above.
	const learned = await generatedText(made.sources, Math.min(max * 0.6, max - parts.join('\n\n').length));
	if (learned.text) parts.push(learned.text);

	// HD-33: a website the AI has analysed is read from its notes, not page by page
	const notes = settings?.hades?.siteMode === 'analysis' && settings?.hades?.siteAnalysis?.status === 'done' && settings.hades.siteAnalysis.text ? settings.hades.siteAnalysis : null;
	if (notes) parts.push(`# The website ${notes.website}, as read by AI on ${new Date(notes.doneAt).toISOString().slice(0, 10)}\nIf these notes and the facts above disagree, go by the facts above.\n\n${notes.text}`);
	const raw = (settings?.websites || []).filter((w: string) => !notes || siteBase(w) !== siteBase(notes.website));
	const sites = raw.length ? await websitesText(raw).catch(() => null) : null;
	const pages = sites?.text ? without(sites.text, learned.pages) : '';
	if (pages) parts.push(`# Websites, word for word\nIf a page here and the facts above disagree, go by the facts above.\n\n${pages}`);

	let text = parts.join('\n\n');
	const trimmed = text.length > max;
	if (trimmed) text = `${text.slice(0, max)}\n[…the rest didn’t fit]`;
	const out: Knowledge = { rules: rules.join('\n'), text, chars: text.length, trimmed, counts: { articles: articles.length, records, pages: (sites?.pages || 0) + (notes?.pages || 0), entries: learned.entries }, searched: learned.searched };
	if (cache.size > 500) cache.delete(cache.keys().next().value as string);
	// A website still being read: ask again on the next message
	if (!sites || sites.complete) cache.set(key, { at: Date.now(), out });
	return out;
};

/** Settings saved or an article changed: the next answer reads everything again. */
export const forgetKnowledge = () => {
	const p = `${currentScope()?.project || 'admin'}:`;
	for (const k of cache.keys()) if (k.startsWith(p)) cache.delete(k);
};
