import { MarketingSettings } from '../../../models/tenancy/marketing.model.js';
import { designCtx, designOf, fullDesign } from '../../mailDesign.function.js';
import { TenancyError } from '../../tenancy.function.js';
import { settingsOf } from '../common.js';
import { cleanColor, cleanImage, cleanLink } from './clean.js';
import { ART } from './draw.js';
import { FONTS, type Brand } from './types.js';

/**
 * The look an email gets when its design doesn't choose its own (docs/marketing/EMAIL_SMS.md E8, ES-12): what's set on
 * Marketing → Templates → Brand, and for the rest the project's email design (Project → Email → How your emails look).
 * The name and address are the business's, from Marketing's settings.
 */

const COLORS = ['header', 'headerText', 'page', 'card', 'text', 'heading', 'link', 'button', 'buttonText'] as const;

/** What a project gets before it sets anything. */
const standard = async (project: any, settings: any): Promise<Brand> => {
	const [saved, { business }] = await Promise.all([designOf(project._id).catch(() => null), designCtx(project)]);
	const d = fullDesign(saved || {});
	return {
		name: settings?.business?.name || business.name || project.name || '',
		address: settings?.business?.address || business.address || '',
		website: cleanLink(business.website),
		logo: cleanImage(d.header.logo) || cleanImage(business.logo),
		logoHeight: d.header.logoHeight,
		header: d.header.background,
		headerText: d.header.color,
		...d.colors,
		link: d.colors.button,
		font: d.font,
		radius: Math.min(d.radius, 12),
		art: process.env.EMAIL_ART_BASE || ART,
	};
};

const merge = (base: Brand, own: any): Brand => ({ ...base, ...own, ...(own?.button && !own.link && { link: own.button }) });

export const brandOf = async (project: any): Promise<Brand> => {
	const settings = await settingsOf();
	return merge(await standard(project, settings), settings?.brand);
};

/** GET /email/brand — the look, what the project set itself, and what it'd be without that. */
export const brandView = async (project: any) => {
	const settings = await settingsOf();
	const base = await standard(project, settings);
	return { brand: merge(base, settings?.brand), own: settings?.brand || {}, standard: base };
};

const bad = (message: string): never => {
	throw new TenancyError(400, message);
};
const words = (max: number, what: string) => (v: any) => (typeof v === 'string' && v.trim().length <= max ? v.trim() : bad(`${what} can be ${max} characters at most.`));
const number = (min: number, max: number, what: string) => (v: any) => (Number.isInteger(v) && v >= min && v <= max ? v : bad(`${what} is a whole number from ${min} to ${max}.`));

const FIELDS: Record<string, (v: any) => any> = {
	...Object.fromEntries(COLORS.map(k => [k, (v: any) => cleanColor(v) ?? bad('A colour is written like #1f2937.')])),
	logo: v => cleanImage(v) ?? bad('The logo’s address starts with https://. Upload it, and it will.'),
	logoHeight: number(16, 160, 'The logo’s height'),
	font: v => (Object.prototype.hasOwnProperty.call(FONTS, v) ? v : bad('Choose a font from the list.')),
	radius: number(0, 40, 'Corners'),
	website: v => cleanLink(v) ?? bad('Your website’s address starts with https://, like https://yourshop.com.'),
	why: words(300, 'Why people get your emails'),
	unsubscribe: words(60, 'The unsubscribe words'),
	products: v => {
		const s = String(v).trim();
		if (!/\{(id|slug)\}/.test(s)) return bad('Put {id} where the product’s own part goes, like https://yourshop.com/products/{id}.');
		// {id} isn't a character an address keeps as it is.
		return cleanLink(s.replace(/\{(id|slug)\}/g, 'x-$1-x'))?.replace(/x-(id|slug)-x/g, '{$1}') ?? bad('The product page’s address starts with https://.');
	},
	social: v => {
		if (!Array.isArray(v) || v.length > 10) return bad('Add 10 social pages at most.');
		return v.filter(s => s?.name || s?.url).map(s => ({ name: words(40, 'A social page’s name')(s.name || '') || bad('Give each social page a name, like Facebook.'), url: cleanLink(s.url) ?? bad(`The link of ${String(s.name).slice(0, 40)} isn’t right. It starts with https://.`) }));
	},
};

/** PUT /email/brand — any of FIELDS; '' or null goes back to the project's own email design. */
export const saveBrand = async (project: any, body: any) => {
	const own = { ...((await settingsOf())?.brand || {}) };
	for (const [key, v] of Object.entries(body || {})) {
		if (!Object.prototype.hasOwnProperty.call(FIELDS, key)) return bad(`“${key.slice(0, 40)}” isn’t part of the brand.`);
		if (v === '' || v === null || (Array.isArray(v) && !v.length)) delete own[key];
		else own[key] = FIELDS[key](v);
	}
	await MarketingSettings.updateOne({}, { $set: { brand: own } });
	return brandView(project);
};
