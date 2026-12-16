import mongoose, { Schema } from 'mongoose';

/**
 * Every country, for Hades (docs/hades-panel HD-30): the list its sign-up offers, with each one's flag and dialling
 * code ("phone extension"). Platform data, kept by the super admin (Hades → Countries). Apart from `Country`, which
 * lists where Mint itself sells and decides currency and payment providers.
 *
 * The built-in list (library/data/hadesCountries.ts) is added at boot when missing; edits made here are kept. A
 * country that shouldn't be offered is switched off, not deleted (a deleted built-in one would come back).
 */
const schema = new Schema<any>(
	{
		/** ISO 3166-1 alpha-2, e.g. BD. */
		code: { type: String, required: true, unique: true, uppercase: true, trim: true, match: /^[A-Z]{2}$/ },
		/** ISO 3166-1 alpha-3, e.g. BGD. */
		code3: { type: String, uppercase: true, trim: true, match: /^[A-Z]{3}$/ },
		name: { type: String, required: true, trim: true, maxlength: 80 },
		/** International dialling code with the plus, e.g. +880. */
		dialCode: { type: String, required: true, trim: true, match: /^\+\d{1,4}$/ },
		/** The flag as an emoji. */
		flag: { type: String, trim: true, default: '' },
		/** The flag as a picture's address. */
		flagUrl: { type: String, trim: true, default: '' },
		active: { type: Boolean, default: true },
		/** Higher shows first in the list; the rest follow by name. */
		priority: { type: Number, default: 0 },
	},
	{ timestamps: true }
);

export default mongoose.model<any>('HadesCountry', schema, 'hades-countries');
