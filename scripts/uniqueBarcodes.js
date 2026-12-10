import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { runInScope, runUnscoped } from '../dist/library/functions/tenantScope.function.js';
import TenantProject from '../dist/library/models/tenancy/tenantProject.model.js';
import ModelDefinition from '../dist/library/models/builder/modelDefinition.model.js';
import { MODEL_KEY, syncProjectIndexes } from '../dist/library/functions/projectIndexes.function.js';

dotenv.config();

/**
 * docs/accounting: a product's barcode is unique within its store (2026-12-10). New books get it from the blueprint;
 * this brings the stores that already have books up to it. For each accounting project's `products` model: a barcode
 * left blank ('') or null becomes "no barcode" (unset), the field is marked unique, and its index is rebuilt so the
 * database refuses a second product with the same code. A store whose products already share a code is listed with
 * those codes and left as it is — fix them in the panel (Generate Barcode) and run again. Needs `npm run build` first.
 *
 * Run with:  node scripts/uniqueBarcodes.js            (dry run: what each store would get)
 *            node scripts/uniqueBarcodes.js --apply
 *            node scripts/uniqueBarcodes.js --only <public address or slug> [--apply]
 */

const apply = process.argv.includes('--apply');
const onlyAt = process.argv.indexOf('--only');
const only = onlyAt > -1 ? process.argv[onlyAt + 1] : null;

/** Saved blank: '' or an explicit null (a product without a barcode at all is already fine). */
const BLANK = { $or: [{ barcode: '' }, { barcode: { $type: 'null' } }] };

const one = async p =>
	runInScope({ organization: p.organization, project: p._id }, async () => {
		const def = await ModelDefinition.findOne({ route: 'products' }).lean();
		if (!def) return `no products model — skipped`;
		const field = (def.fields || []).find(f => f.key === 'barcode');
		if (!field) return `products has no barcode field — skipped`;
		const col = mongoose.connection.collection(def.collectionName);
		const mine = { [MODEL_KEY]: def.name };

		const dups = await col
			.aggregate([
				{ $match: { ...mine, barcode: { $gt: '' } } },
				{ $group: { _id: '$barcode', n: { $sum: 1 }, names: { $push: '$name' } } },
				{ $match: { n: { $gt: 1 } } },
			])
			.toArray();
		if (dups.length)
			return `NOT changed — ${dups.length} barcode(s) shared by more than one product:\n${dups
				.map(d => `    ${d._id}: ${d.names.join(', ')}`)
				.join('\n')}`;

		const blanks = await col.countDocuments({ ...mine, ...BLANK });
		const done = field.unique === true;
		if (done && !blanks) return 'up to date';
		if (!apply) return [blanks && `clears ${blanks} blank barcode(s)`, !done && 'makes barcode unique'].filter(Boolean).join('; ');

		if (blanks) await col.updateMany({ ...mine, ...BLANK }, { $unset: { barcode: '' } });
		const fields = def.fields.map(f => (f.key === 'barcode' ? { ...f, unique: true } : f));
		await ModelDefinition.updateOne({ _id: def._id }, { $set: { fields } });
		const warnings = await syncProjectIndexes({ name: def.name, collectionName: def.collectionName, fields });
		return [`cleared ${blanks} blank barcode(s); barcode unique`, ...warnings.map(w => `WARNING: ${w}`)].join('\n    ');
	});

const run = async () => {
	await mongoose.connect(process.env.MONGO_CONNECTION_URI);
	const query = only ? { $or: [{ publicSlug: only }, { slug: only }] } : { type: 'accounting' };
	const projects = await runUnscoped(() => TenantProject.find(query, { name: 1, organization: 1, books: 1, type: 1 }).lean());
	if (!projects.length) console.log(only ? `No project ${only}` : 'No accounting projects');
	for (const p of projects) {
		if (p.books?.status !== 'ready') {
			console.log(`${p.name}: books ${p.books?.status || 'not set up'} — skipped`);
			continue;
		}
		try {
			console.log(`${p.name}: ${await one(p)}`);
		} catch (e) {
			console.log(`${p.name}: FAILED — ${e?.message}`);
		}
	}
	if (!apply) console.log('\nDry run — nothing written. Add --apply to write.');
	await mongoose.disconnect();
};

run().catch(e => {
	console.error(e);
	process.exit(1);
});
