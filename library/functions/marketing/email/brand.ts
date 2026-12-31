import { designCtx, designOf, fullDesign, FONTS } from '../../mailDesign.function.js';
import { settingsOf } from '../common.js';
import { cleanImage, cleanLink } from './clean.js';

/**
 * The look an email gets when its design doesn't choose its own (docs/marketing/EMAIL_SMS.md E8): the project's email
 * design (Project → Email → How your emails look), and the business Marketing names in its settings.
 */
export type Brand = {
	name: string;
	address: string;
	website?: string;
	logo?: string;
	logoHeight: number;
	header: string;
	headerText: string;
	page: string;
	card: string;
	text: string;
	heading: string;
	link: string;
	button: string;
	buttonText: string;
	/** A key of FONTS. */
	font: string;
	radius: number;
};

export const fontStack = (key?: string) => (FONTS[key || ''] || FONTS.sans).stack;

export const brandOf = async (project: any): Promise<Brand> => {
	const [saved, { business }, settings] = await Promise.all([designOf(project._id).catch(() => null), designCtx(project), settingsOf()]);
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
	};
};
