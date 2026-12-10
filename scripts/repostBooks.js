import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { runInScope, runUnscoped } from '../dist/library/functions/tenantScope.function.js';
import TenantProject from '../dist/library/models/tenancy/tenantProject.model.js';
import { compiledByRoute, syncDynamicModels } from '../dist/library/functions/dynamicModels.function.js';
import ModelDefinition from '../dist/library/models/builder/modelDefinition.model.js';
import { booksFor } from '../dist/library/functions/accounting/engine.js';

dotenv.config();

/**
 * docs/accounting: posts the documents an accounting project already holds but the books never saw — records made by
 * MCP `create_records` before it went through the engine (2026-12-10), or loaded straight into the database. Each
 * document is run through the same `booksFor` the panel's save uses, which takes its earlier posting back first, so
 * re-running is safe (nothing is posted twice). Order: openings (accounts, traders, products), then every other
 * document by date, a purchase before the sale of the same day. A document the books refuse (selling stock that isn't
 * there, say) is listed and left as it was; the rest go on. Needs `npm run build` first.
 *
 * Run with:  node scripts/repostBooks.js <public address or slug>            (dry run: what would be posted)
 *            node scripts/repostBooks.js <public address or slug> --apply
 */

const apply = process.argv.includes('--apply');
const target = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!target) {
	console.log('Usage: node scripts/repostBooks.js <public address or slug> [--apply]');
	process.exit(1);
}

// Openings first, then the rest by date; on one day money in for stock (purchases) comes before what sells it.
const OPENINGS = ['accounts', 'traders', 'products'];
const ORDER = ['purchases', 'purchase-orders', 'stock-adjustments', 'stock-transfers', 'productions', 'sales', 'sale-returns', 'purchase-returns', 'product-returns', 'exchanges', 'expenses', 'incomes', 'trader-payments', 'transfers', 'cheques', 'vouchers'];


const isId = v => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
const esc = v => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const refCache = new Map();
/** Line-item picks are stored as text: the record's id in `product` / `account` / `paymentMethod` (its name beside it). */
const PICKS = { product: 'products', account: 'accounts', paymentMethod: 'payment-methods' };
const byName = async (route, name) => {
	const key = `${route}\u0000${name}`;
	if (refCache.has(key)) return refCache.get(key);
	const Ref = compiledByRoute(route);
	const hit = Ref ? await Ref.findOne({ name: new RegExp(`^${esc(name)}$`, 'i') }, { _id: 1 }).lean() : null;
	const id = hit ? String(hit._id) : null;
	refCache.set(key, id);
	return id;
};
/** Rows written over MCP hold the picked product / account / method as a name, not an id: put the id in. */
const fixRows = async (def, doc) => {
	const set = {};
	for (const f of def.fields || []) {
		if (f.kind !== 'sectionlist' || !Array.isArray(doc[f.key])) continue;
		const keys = (f.fields || []).map(sf => sf.key).filter(k => PICKS[k]);
		if (!keys.length) continue;
		let changed = false;
		const rows = [];
		for (const r of doc[f.key]) {
			const row = r && typeof r === 'object' ? { ...r } : r;
			if (row && typeof row === 'object')
				for (const k of keys) {
					const v = row[k];
					if (typeof v === 'string' && v && !isId(v)) {
						const id = await byName(PICKS[k], v);
						if (id) (row[k] = id), (changed = true);
					}
				}
			rows.push(row);
		}
		if (changed) set[f.key] = rows;
	}
	return set;
};

const run = async () => {
	await mongoose.connect(process.env.MONGO_CONNECTION_URI);
	const found = await runUnscoped(() => TenantProject.find({ $or: [{ publicSlug: target }, { slug: target }] }, { name: 1, organization: 1, type: 1, books: 1, publicSlug: 1 }).lean());
	const p = found.find(x => x.publicSlug === target) || (found.length === 1 ? found[0] : null);
	if (!p) throw new Error(found.length ? `${found.length} projects have the slug ${target} — use the public address: ${found.map(x => x.publicSlug).join(', ')}` : `No project ${target}`);
	if (p.type !== 'accounting') throw new Error(`${p.name} is type ${p.type}, not accounting — its books don't post. Run: node scripts/upgradeBooks.js --adopt ${target} --apply`);
	console.log(`${p.name} (${p.publicSlug})${apply ? '' : ' — dry run'}`);

	await runInScope({ organization: p.organization, project: p._id }, async () => {
		await syncDynamicModels({ force: true });
		const req = { project: p };
		const docs = [];
		for (const route of [...OPENINGS, ...ORDER]) {
			const Model = compiledByRoute(route);
			if (!Model) continue;
			const def = await ModelDefinition.findOne({ route }).lean();
			const rows = await Model.find({}).lean();
			let fixed = 0;
			for (const doc of rows) {
				const set = def ? await fixRows(def, doc) : {};
				if (!Object.keys(set).length) continue;
				fixed++;
				Object.assign(doc, set);
				if (apply) await Model.collection.updateOne({ _id: doc._id }, { $set: set });
			}
			if (fixed) console.log(`  ${route}: ${fixed} document(s) had names in their rows${apply ? ' — replaced with ids' : ' (would be replaced with ids)'}`);
			const opening = OPENINGS.includes(route);
			const sortKey = d => new Date((opening ? d.openingDate : d.date) || d.createdAt || 0).getTime();
			const list = opening ? rows : rows.sort((a, b) => sortKey(a) - sortKey(b) || String(a._id).localeCompare(String(b._id)));
			console.log(`  ${route}: ${rows.length}`);
			for (const doc of list) docs.push({ route, Model, doc, opening, day: opening ? 0 : new Date(doc.date || doc.createdAt || 0).setHours(0, 0, 0, 0) });
		}
		// Openings first (route order kept), then everything by day, route order inside a day.
		const rank = d => (d.opening ? OPENINGS.indexOf(d.route) : ORDER.indexOf(d.route));
		docs.sort((a, b) => (a.opening === b.opening ? (a.opening ? rank(a) - rank(b) : a.day - b.day || rank(a) - rank(b)) : a.opening ? -1 : 1));
		if (!apply) return console.log(`${docs.length} document(s) would be posted. Run again with --apply.`);

		// Documents the books already hold are left alone (add --all to run them again).
		const J = compiledByRoute('journal');
		const posted = process.argv.includes('--all') ? new Set() : new Set((await J.distinct('sourceId')).map(String));
		let ok = 0;
		let already = 0;
		const refused = [];
		for (const d of docs) {
			if (posted.has(String(d.doc._id))) {
				already++;
				continue;
			}
			try {
				const plan = await booksFor(req, d.Model, 'update', d.doc, d.doc);
				if (!plan) continue; // not a posting document in this project (an opening with nothing to post still returns a plan)
				if (plan.error) {
					refused.push(`${d.route} ${d.doc.code || d.doc._id}: ${plan.error.message}`);
					continue;
				}
				await plan.apply(d.doc);
				ok++;
			} catch (e) {
				refused.push(`${d.route} ${d.doc.code || d.doc._id}: ${e.message}`);
			}
		}
		console.log(`Posted ${ok} of ${docs.length} (${already} already in the books).`);
		if (refused.length) console.log(`Left as they were (${refused.length}):\n- ${refused.slice(0, 60).join('\n- ')}${refused.length > 60 ? `\n- …and ${refused.length - 60} more` : ''}`);
	});
	await mongoose.disconnect();
};

run().catch(e => {
	console.error(e.message || e);
	process.exit(1);
});
