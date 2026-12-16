import HadesCountry from '../models/tenancy/hadesCountry.model.js';
import { HADES_COUNTRIES } from '../data/hadesCountries.js';

/** The `hades-countries` list (docs/hades-panel HD-30): seeding and reading. */

/** Adds the built-in countries that aren't there yet; what the super admin changed is left alone. */
export const seedHadesCountries = async () => {
	try {
		const have = new Set((await HadesCountry.find({}, { code: 1 }).lean()).map((c: any) => c.code));
		const missing = HADES_COUNTRIES.filter(c => !have.has(c.code));
		if (!missing.length) return;
		await HadesCountry.insertMany(missing, { ordered: false });
		console.log(`Hades countries: ${missing.length} added`);
	} catch (e: any) {
		console.error(`Hades countries: ${e.message}`);
	}
};

/** The countries offered: priority first, then by name. */
export const listHadesCountries = async () => {
	const rows: any[] = await HadesCountry.find({ active: { $ne: false } }, { _id: 0, code: 1, code3: 1, name: 1, dialCode: 1, flag: 1, flagUrl: 1, priority: 1 }).lean();
	return rows.sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.name.localeCompare(b.name, 'en'));
};

/** The code when this country is offered, else null. */
export const hadesCountryCode = async (code: any): Promise<string | null> => {
	const found: any = await HadesCountry.findOne({ code: String(code || '').trim().toUpperCase(), active: { $ne: false } }, { code: 1 }).lean();
	return found?.code || null;
};
