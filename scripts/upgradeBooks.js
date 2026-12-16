import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { runInScope, runUnscoped } from '../dist/library/functions/tenantScope.function.js';
import TenantProject from '../dist/library/models/tenancy/tenantProject.model.js';
import ModelDefinition from '../dist/library/models/builder/modelDefinition.model.js';
import { compiledByRoute, syncDynamicModels } from '../dist/library/functions/dynamicModels.function.js';
import { BOOKS_PLAN, BOOKS_VERSION } from '../dist/library/functions/accounting/blueprint.js';
import { seedBooks } from '../dist/library/functions/accounting/seed.js';
import { markBooks } from '../dist/library/functions/accounting/install.js';
import { syncPublishedCopies } from '../dist/library/controllers/builder/models.controller.js';

dotenv.config();

/**
 * AC-02 (docs/accounting): every accounting project's books brought up to today's blueprint — its models marked as
 * the books' own with the engine's fields read-only, and the chart of accounts and defaults that are missing seeded.
 * `--adopt <slug>` makes a project whose models were built by hand from the same plans (the demo,
 * thinkcrypt-expense-management) an accounting project with ready books. Needs `npm run build` first.
 *
 * Run with:  node scripts/upgradeBooks.js                       (dry run: what each project would get)
 *            node scripts/upgradeBooks.js --apply
 *            node scripts/upgradeBooks.js --adopt <public address or slug> [--apply]
 *
 * Safe to re-run: what's there is left alone.
 */

const apply = process.argv.includes('--apply');
const adoptAt = process.argv.indexOf('--adopt');
const adopt = adoptAt > -1 ? process.argv[adoptAt + 1] : null;

/** A model whose `create` only reports in a dry run. */
const dryable = Model =>
	apply
		? Model
		: {
				findOne: (...a) => Model.findOne(...a),
				exists: (...a) => Model.exists(...a),
				create: async () => ({ _id: new mongoose.Types.ObjectId() }),
			};

/** A blueprint field as a model definition stores it (the plan's shape is the stored one, help text as `helper`). */
const stored = f => {
	const out = { key: f.key, label: f.label, kind: f.kind };
	for (const k of ['required', 'default', 'options', 'ref', 'formula', 'helper', 'min', 'max']) if (f[k] !== undefined) out[k] = f[k];
	if (f.help && !out.helper) out.helper = f.help;
	if (Array.isArray(f.fields)) out.fields = f.fields.map(stored);
	return out;
};

/** Inserts `want` into `list` after the field the blueprint puts before it (else before a line's total, else last). */
const insertLike = (list, plan, want, shape) => {
	const order = plan.map(x => x.key);
	const before = order.slice(0, order.indexOf(want.key)).reverse().find(k => list.some(x => x?.key === k));
	const at = before ? list.findIndex(x => x?.key === before) + 1 : list.findIndex(x => x?.key === 'total');
	list.splice(at < 0 ? list.length : at, 0, shape);
};

/** Select values the blueprint retired (HP-04: Mint's first voucher types, all balanced free lines), → what they became. */
const RETIRED = { 'vouchers.voucherType': { journal: 'JV', payment: 'JV', receipt: 'JV', contra: 'CV' } };

/** Moves records off retired select values; returns what it moved (or would move, in a dry run). */
const moveRetired = async moves => {
	const out = [];
	for (const { route, key, map } of moves) {
		const Model = compiledByRoute(route);
		if (!Model) continue;
		for (const [from, to] of Object.entries(map)) {
			const n = await Model.countDocuments({ [key]: from });
			if (!n) continue;
			if (apply) await Model.updateMany({ [key]: from }, { $set: { [key]: to } }, { runValidators: false, strict: false });
			out.push(`${n} ${route} ${from} → ${to}`);
		}
	}
	return out;
};

/**
 * Fields the blueprint gained or changed after a project's books were built (a quotation line's Tax %, AC-08; HK parity
 * HP-01: per-line warehouse, cheque no., return/exchange tax and discount, the purchase discount type, the exchange
 * switches; HP-03: an account's parent and cashout charge; HP-04: the voucher kinds and cash / bank account, a cash-out's
 * charge %, a cheque's source): a missing field is added where the blueprint has it — a line field shaped like the same field in another of
 * the project's models when there is one — a formula the blueprint changed is rewritten, and a blueprint option's
 * changed label is renamed. Nothing is removed.
 */
const addLineFields = async (defs, moves = []) => {
	const added = [];
	const full = await ModelDefinition.find({ _id: { $in: defs.map(d => d._id) } }).lean();
	const shapeOf = (key, kind) => {
		for (const d of full) for (const f of d.fields || []) for (const sub of f.fields || []) if (sub?.key === key && (sub.kind || sub.type) && (!kind || sub.kind === kind)) return sub;
		return null;
	};
	for (const step of BOOKS_PLAN.steps) {
		const def = full.find(d => d.route === step.route);
		if (!def) continue;
		let changed = false;
		const plan = step.fields || [];
		const fields = (def.fields || []).map(f => {
			const want = plan.find(x => x.key === f.key && x.kind === f.kind);
			if (!want) return f;
			if (want.kind === 'formula' && want.formula && want.formula !== f.formula) {
				changed = true;
				added.push(`${step.route}.${f.key} formula`);
				f = { ...f, formula: want.formula };
			}
			// HP-04: options the blueprint gained are added (a voucher's CP…CV) and retired ones dropped, their records moved
			// (upgrade() moves them); the store's own options stay, after the blueprint's.
			if (want.kind === 'select' && Array.isArray(want.options) && Array.isArray(f.options)) {
				const retired = RETIRED[`${step.route}.${f.key}`] || {};
				const extras = f.options.filter(o => !retired[o?.value] && !want.options.some(w => w.value === o?.value));
				const next = [...want.options.map(w => f.options.find(o => o?.value === w.value) || w), ...extras];
				if (JSON.stringify(next.map(o => o?.value)) !== JSON.stringify(f.options.map(o => o?.value))) {
					changed = true;
					added.push(`${step.route}.${f.key} options`);
					f = { ...f, options: next, ...(retired[f.default] && { default: want.default }) };
				}
				if (Object.keys(retired).length) moves.push({ route: step.route, key: f.key, map: retired });
			}
			// HP-04: a field the blueprint no longer requires (a cheque's trader — a received one may have none; a voucher
			// line's account name) stops being required.
			if (f.required && !want.required) {
				changed = true;
				added.push(`${step.route}.${f.key} optional`);
				f = { ...f, required: false };
			}
			// HP-03: a blueprint option the blueprint renamed (a payment method's "Bank" is "Card"); the store's own options stay.
			if (want.kind === 'select' && Array.isArray(want.options) && Array.isArray(f.options)) {
				const label = Object.fromEntries(want.options.map(o => [o.value, o.label]));
				if (f.options.some(o => label[o?.value] && label[o.value] !== o.label)) {
					changed = true;
					added.push(`${step.route}.${f.key} option labels`);
					f = { ...f, options: f.options.map(o => (label[o?.value] ? { ...o, label: label[o.value] } : o)) };
				}
			}
			if (!['sectionlist', 'section'].includes(want.kind) || !Array.isArray(f.fields)) return f;
			const next = f.fields.map(x => {
				const w = (want.fields || []).find(sub => sub.key === x?.key);
				if (!w || !x.required || w.required) return x;
				added.push(`${step.route}.${f.key}.${x.key} optional`);
				return { ...x, required: false };
			});
			const relaxed = next.some((x, i) => x !== f.fields[i]);
			for (const sub of want.fields || []) {
				if (next.some(x => x?.key === sub.key)) continue;
				const shape = shapeOf(sub.key, sub.kind);
				insertLike(next, want.fields, sub, shape ? { ...shape, label: sub.label || shape.label } : stored(sub));
				added.push(`${step.route}.${f.key}.${sub.key}`);
			}
			if (next.length === f.fields.length && !relaxed) return f;
			changed = true;
			return { ...f, fields: next };
		});
		for (const want of plan) {
			if (fields.some(f => f?.key === want.key)) continue;
			insertLike(fields, plan, want, stored(want));
			added.push(`${step.route}.${want.key}`);
			changed = true;
		}
		if (changed && apply) await ModelDefinition.updateOne({ _id: def._id }, { $set: { fields }, $inc: { version: 1 } });
	}
	return added;
};

const upgrade = async p => {
	const scope = { organization: p.organization, project: p._id };
	return runInScope(scope, async () => {
		await syncDynamicModels({ force: true });
		const missing = BOOKS_PLAN.steps.filter(s => !compiledByRoute(s.route)).map(s => s.route);
		if (missing.length) return { missing };
		const defs = await ModelDefinition.find({ route: { $in: BOOKS_PLAN.steps.map(s => s.route) } }, { route: 1, system: 1 }).lean();
		const unmarked = defs.filter(d => d.system !== 'accounting').map(d => d.route);
		const moves = [];
		const fieldsAdded = await addLineFields(defs, moves);
		if (apply) await markBooks(defs.map(d => ({ route: d.route, id: d._id })));
		if (apply && fieldsAdded.length) await syncDynamicModels({ force: true });
		fieldsAdded.push(...(await moveRetired(moves)));
		// HP-04: each route's published settings / config follow its model, or the published validator refuses a new
		// field ("chargePercent is not allowed"); this also repairs stores HP-01…03 upgraded before this step existed.
		const full = await ModelDefinition.find({ route: { $in: BOOKS_PLAN.steps.map(s => s.route) } }).lean();
		const copies = [];
		// (A dry run compares the models as they are: fields this run would add are listed above, not again here.)
		for (const def of full) {
			const keys = await syncPublishedCopies(def, { write: apply });
			if (keys.length) copies.push(`${def.route} copy: ${keys.join(', ')}`);
		}
		fieldsAdded.push(...copies);
		const seeded = await seedBooks(route => dryable(compiledByRoute(route)), { name: p.name });
		return { unmarked, seeded, fieldsAdded };
	});
};

const report = (p, r) => {
	if (r.missing) return console.log(`${p.name}: can't — missing ${r.missing.join(', ')}`), false;
	const parts = [r.unmarked.length && `marks ${r.unmarked.length} model(s)`, r.fieldsAdded?.length && `adds field(s) ${r.fieldsAdded.join(', ')}`, r.seeded.length && `adds ${r.seeded.join(', ')}`].filter(Boolean);
	console.log(`${p.name}: ${parts.length ? parts.join('; ') : 'up to date'}`);
	return parts.length > 0;
};

const run = async () => {
	await mongoose.connect(process.env.MONGO_CONNECTION_URI);
	let changed = 0;
	if (adopt) {
		// Its public address (unique, what links and connectors show) or its slug (unique only within its organization).
		const found = await runUnscoped(() => TenantProject.find({ $or: [{ publicSlug: adopt }, { slug: adopt }] }, { name: 1, organization: 1, type: 1, books: 1, publicSlug: 1 }).lean());
		const p = found.find(x => x.publicSlug === adopt) || (found.length === 1 ? found[0] : null);
		if (!p) throw new Error(found.length ? `${found.length} projects have the slug ${adopt} — use the public address: ${found.map(x => x.publicSlug).join(', ')}` : `No project ${adopt}`);
		console.log(`${p.name} (type ${p.type}${p.books?.status ? `, books ${p.books.status}` : ''}) → accounting`);
		const r = await upgrade(p);
		if (report(p, r) || p.type !== 'accounting') changed++;
		if (apply && !r.missing)
			await runUnscoped(() =>
				TenantProject.updateOne({ _id: p._id }, { $set: { type: 'accounting', books: { status: 'ready', version: BOOKS_VERSION, startedAt: new Date(), finishedAt: new Date() } } })
			);
	} else {
		const projects = await runUnscoped(() => TenantProject.find({ type: 'accounting' }, { name: 1, organization: 1, books: 1 }).lean());
		for (const p of projects) {
			if (p.books?.status !== 'ready') {
				console.log(`${p.name}: books ${p.books?.status || 'not set up'} — skipped`);
				continue;
			}
			try {
				if (report(p, await upgrade(p))) changed++;
				if (apply && p.books.version !== BOOKS_VERSION) await runUnscoped(() => TenantProject.updateOne({ _id: p._id }, { $set: { 'books.version': BOOKS_VERSION } }));
			} catch (e) {
				console.log(`${p.name}: FAILED — ${e?.message}`);
			}
		}
	}
	console.log(apply ? `\nDone — ${changed} project(s) changed.` : `\nDry run — nothing written. ${changed} project(s) would change. Add --apply to write.`);
	await mongoose.disconnect();
};

run().catch(e => {
	console.error(e);
	process.exit(1);
});
