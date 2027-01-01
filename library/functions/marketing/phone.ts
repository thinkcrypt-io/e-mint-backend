import { countryByCode, listCountries } from '../countries.function.js';
import { PLUS_ONE } from './rules.js';

/**
 * Phone numbers as gateways take them: +<country><number> (docs/marketing EMAIL_SMS.md §4). A number typed without
 * its country gets the project's. Bangladeshi mobiles are checked to the digit; others by length.
 */

const BANGLA = '০১২৩৪৫৬৭৮৯';

/** The digits of a typed number, Bangla digits as ours, whether it named its country (+ or 00). */
const digitsOf = (v: any) => {
	const s = String(v ?? '')
		.trim()
		.replace(/[০-৯]/g, d => String(BANGLA.indexOf(d)));
	const intl = /^\s*(\+|00)/.test(s);
	return { digits: s.replace(/\D/g, '').replace(intl ? /^00/ : /^$/, ''), intl, raw: s };
};

/** A Bangladeshi mobile's 10 digits after +880, or null. */
const bd = (d: string) => {
	const m = d.match(/^(?:880|88)?0?(1[3-9]\d{8})$/);
	return m ? m[1] : null;
};

/** Why a value isn't a number we can text. */
export const phoneProblem = (v: any): string => {
	const { digits, raw } = digitsOf(v);
	if (!digits) return 'No phone number';
	if (/\d[.,]?\d*e\+?\d+/i.test(raw)) return 'Excel shortened this number. Format the column as text and save the file again';
	return 'Not a valid mobile number';
};

/** '01712 345678' → '+8801712345678', or null. `home`: the country a number without one belongs to. */
export const toPhone = (v: any, home = 'BD'): string | null => {
	const { digits, intl, raw } = digitsOf(v);
	if (!digits || /e\+?\d+$/i.test(raw) || /[a-z]{2,}/i.test(raw)) return null;
	const local = bd(digits);
	if (local && (home === 'BD' || digits.startsWith('880'))) return `+880${local}`;
	if (intl) return digits.startsWith('880') ? null : digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
	if (home === 'BD') return null;
	const dial = (countryByCode(home)?.dialCode || '').replace('+', '');
	if (!dial) return null;
	// Already with its country code, or the national form with its leading 0.
	const full = digits.startsWith(dial) && digits.length > 10 ? digits : `${dial}${digits.replace(/^0/, '')}`;
	return full.length >= 8 && full.length <= 15 ? `+${full}` : null;
};

/** The country a +number is in: the longest dial code that fits. +1 is told apart by its area code. */
export const countryOfPhone = async (phone: string, home = 'BD'): Promise<string> => {
	const d = phone.replace('+', '');
	if (d.startsWith('880')) return 'BD';
	const plusOne = Object.keys(PLUS_ONE).find(c => PLUS_ONE[c].test(phone));
	if (plusOne) return countryByCode(plusOne) ? plusOne : '';
	let best = { code: '', len: 0 };
	for (const c of await listCountries()) {
		const dial = c.dialCode.replace('+', '');
		if (dial && dial !== '1' && d.startsWith(dial) && (dial.length > best.len || (dial.length === best.len && c.code === home))) best = { code: c.code, len: dial.length };
	}
	return best.code;
};

/** +8801712345678 → 01712-345678; others as they are. */
export const showPhone = (p?: string) => (p && /^\+8801\d{9}$/.test(p) ? `0${p.slice(4, 8)}-${p.slice(8)}` : p || '');

/** What a mobile number looks like when it's typed there. */
export const exampleFor = (home: string) => (home === 'BD' ? '01712 345678' : `${countryByCode(home)?.dialCode || '+'} and the number`);

/** The numbers of a country, as a filter on `phone`. */
export const numbersOf = (country: string) => PLUS_ONE[country] || (countryByCode(country)?.dialCode ? new RegExp(`^\\${countryByCode(country)!.dialCode}`) : null);
