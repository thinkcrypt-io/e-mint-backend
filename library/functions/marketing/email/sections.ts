import { band, button, cols, heading, inLang, mid, numbered, p, picture, row, soft, words, type Lang, type T } from './parts.js';
import { blocksOf, type Brand, type Row } from './types.js';

/**
 * The ready sections (docs/marketing/EMAIL_SMS.md §23): parts of an email to drag in, in English and Bangla. Like the ready
 * designs they take the brand's look, and what has to be filled in is in [brackets], which checks.ts won't let out.
 */

export const GROUPS = ['top', 'offer', 'products', 'stories', 'points', 'people', 'details', 'end'] as const;
export type Group = (typeof GROUPS)[number];
export type Section = { key: string; group: Group; name: string; row: Row };

type Make = { key: string; group: Group; name: [string, string]; row: (t: T, lang: Lang, at: Date) => Row };

const big = { level: 1, ...mid };
const small = (text: string, o: any = {}) => heading(text, { level: 3, size: 13, spacing: 2, caps: true, color: 'brand', ...o });
/** A card in the light tint. */
const card = (...blocks: any[]) => ({ background: 'soft', padding: 8, blocks });
const shop = (t: T) => t('Shop now', 'এখনই কিনুন');
/** Three days on, at six in the evening in Dhaka: a time to change, never one that has passed. */
const soon = (at: Date) => {
	const d = new Date(at.getTime() + 3 * 86_400_000);
	d.setUTCHours(12, 0, 0, 0);
	return d.toISOString();
};

const MAKE: Make[] = [
	{
		key: 'hero',
		group: 'top',
		name: ['Big heading', 'বড় শিরোনাম'],
		row: t =>
			row([small(t('[New this week]', '[এ সপ্তাহের নতুন]'), mid), heading(t('[Say the best thing in a few words]', '[সবচেয়ে ভালো কথাটি অল্প কথায়]'), { ...big, size: 40, line: 115 }), words(p(t('[One or two lines on why they should look.]', '[কেন দেখবেন, এক-দুই লাইনে।]')), { ...mid, size: 17 }), button(t('Take a look', 'দেখে নিন'), { size: 'l' })], { padding: [36, 24] }),
	},
	{
		key: 'hero-colour',
		group: 'top',
		name: ['Big heading on your colour', 'আপনার রঙে বড় শিরোনাম'],
		row: t => row([heading(t('[Your big news]', '[আপনার বড় খবর]'), { ...big, size: 44, line: 110 }), words(p(t('[One line about it.]', '[এ নিয়ে এক লাইন।]')), { ...mid, size: 18 }), button(t('See it', 'দেখুন'), { size: 'l' })], { background: 'brand', padding: [48, 24] }),
	},
	{
		key: 'hero-picture',
		group: 'top',
		name: ['Words on a picture', 'ছবির ওপর লেখা'],
		row: t => row([heading(t('[A few words on your picture]', '[ছবির ওপর অল্প কথা]'), { ...big, size: 38, line: 115 }), button(t('See more', 'আরও দেখুন'), { outline: true, background: 'onBrand' })], { background: '#1f2937', shade: 45, padding: [90, 24] }),
	},
	{
		key: 'hero-side',
		group: 'top',
		name: ['Words beside a picture', 'ছবির পাশে লেখা'],
		row: t => cols('1-1', [[heading(t('[Your heading]', '[শিরোনাম]'), { level: 1, size: 32, line: 115 }), words(p(t('[Two lines about it.]', '[এ নিয়ে দুই লাইন।]'))), button(t('Find out more', 'বিস্তারিত'), { align: 'left' })], [picture(t('What the picture shows', 'ছবিতে যা আছে'), { radius: 10 })]], { middle: true, reverse: true, padding: [24, 16] }),
	},
	{
		key: 'offer-band',
		group: 'offer',
		name: ['Discount', 'ছাড়'],
		row: t => row([small(t('For a few days', 'মাত্র কয়েক দিন'), { ...mid, color: undefined }), heading(t('[20]% off', '[২০]% ছাড়'), { ...big, size: 60, line: 105 }), words(p(t('On everything until [Friday]', '[শুক্রবার] পর্যন্ত সবকিছুতে')), { ...mid, size: 17 }), button(shop(t), { size: 'l' })], { background: 'brand', padding: [36, 24] }),
	},
	{
		key: 'offer-code',
		group: 'offer',
		name: ['A code to use', 'ছাড়ের কোড'],
		row: t => row([heading(t('A little something for you', 'আপনার জন্য ছোট্ট উপহার'), mid), { type: 'coupon', code: '[CODE]', text: t('[10]% off your next order', 'পরের অর্ডারে [১০]% ছাড়'), note: t('Works until [Friday]', '[শুক্রবার] পর্যন্ত চলবে') }, button(shop(t))]),
	},
	{
		key: 'offer-countdown',
		group: 'offer',
		name: ['Countdown', 'সময় গণনা'],
		row: (t, lang, at) => row([heading(t('It ends soon', 'সময় শেষ হয়ে আসছে'), mid), { type: 'countdown', until: soon(at), ...(lang === 'bn' && { lang }) }, button(shop(t))], { background: 'soft', padding: [24, 16] }),
	},
	{
		key: 'products-three',
		group: 'products',
		name: ['Three products', 'তিনটি পণ্য'],
		row: t => row([heading(t('Some favourites', 'সবার পছন্দের কিছু'), mid), { type: 'products', items: [], columns: 3, button: t('See it', 'দেখুন') }]),
	},
	{
		key: 'products-list',
		group: 'products',
		name: ['Products in a list', 'পণ্যের তালিকা'],
		row: t => row([heading(t('Picked for you', 'আপনার জন্য বাছাই')), { type: 'products', items: [], columns: 1, button: t('See it', 'দেখুন') }]),
	},
	{
		key: 'product-big',
		group: 'products',
		name: ['One product, big', 'একটি পণ্য, বড় করে'],
		row: t => cols('1-1', [[picture(t('The product', 'পণ্যটি'), { radius: 10 })], [small(t('New', 'নতুন')), heading(t('[The product’s name]', '[পণ্যের নাম]')), words(p(t('[What’s good about it, in two lines.]', '[এর ভালো দিক, দুই লাইনে।]'), `<strong>${t('[Price]', '[দাম]')}</strong>`)), button(t('Buy it', 'কিনুন'), { align: 'left' })]], { middle: true, padding: [24, 16] }),
	},
	{
		key: 'story-side',
		group: 'stories',
		name: ['A story with its picture', 'ছবিসহ একটি গল্প'],
		row: t => cols('1-2', [[picture(t('The story', 'গল্পটি'), { radius: 8 })], [heading(t('[Your story]', '[আপনার গল্প]'), { level: 3 }), words(p(t('[Tell it in a few lines.]', '[কয়েক লাইনে লিখুন।]')))]], { middle: true }),
	},
	{
		key: 'stories-two',
		group: 'stories',
		name: ['Two cards', 'দুটি কার্ড'],
		row: t => cols('1-1', [card(picture(t('First story', 'প্রথম খবর'), { radius: 6 }), heading(t('[First story]', '[প্রথম খবর]'), { level: 3 }), words(p(t('[A line or two.]', '[এক-দুই লাইন।]')))), card(picture(t('Second story', 'দ্বিতীয় খবর'), { radius: 6 }), heading(t('[Second story]', '[দ্বিতীয় খবর]'), { level: 3 }), words(p(t('[A line or two.]', '[এক-দুই লাইন।]'))))]),
	},
	{
		key: 'points-list',
		group: 'points',
		name: ['Why choose us', 'কেন আমরা'],
		row: t =>
			row([
				heading(t('Why people choose us', 'কেন সবাই আমাদের বেছে নেন')),
				{ type: 'points', items: [{ icon: '🚚', title: t('[Quick delivery]', '[দ্রুত ডেলিভারি]'), text: t('[A line about it.]', '[এ নিয়ে এক লাইন।]') }, { icon: '✅', title: t('[Quality you can trust]', '[নির্ভরযোগ্য মান]'), text: t('[A line about it.]', '[এ নিয়ে এক লাইন।]') }, { icon: '💬', title: t('[Help when you need it]', '[দরকারে পাশে আছি]'), text: t('[A line about it.]', '[এ নিয়ে এক লাইন।]') }] },
			]),
	},
	{
		key: 'points-steps',
		group: 'points',
		name: ['How it works', 'কীভাবে হয়'],
		row: t =>
			row([
				heading(t('How it works', 'কীভাবে হয়')),
				{ type: 'points', numbers: true, items: [{ title: t('[Pick what you like]', '[পছন্দেরটি বেছে নিন]') }, { title: t('[Tell us where to bring it]', '[ঠিকানা জানান]') }, { title: t('[It’s at your door]', '[পৌঁছে যাবে আপনার দরজায়]') }] },
			]),
	},
	{
		key: 'points-numbers',
		group: 'points',
		name: ['Three numbers', 'তিনটি সংখ্যা'],
		row: t => cols('1-1-1', [[t('[500]', '[৫০০]'), t('[happy customers]', '[খুশি ক্রেতা]')], [t('[24]', '[২৪]'), t('[hours to deliver]', '[ঘণ্টায় ডেলিভারি]')], [t('[10]', '[১০]'), t('[years with you]', '[বছর আপনাদের সঙ্গে]')]].map(([n, what]) => [heading(n, { ...big, size: 36, color: 'brand', padding: [8, 8, 0, 8] }), words(p(what), { ...mid, size: 14, padding: [0, 8, 8, 8] })]), { background: 'soft', padding: [20, 16], keep: true }),
	},
	{
		key: 'people-quote',
		group: 'people',
		name: ['What a customer said', 'ক্রেতার কথা'],
		row: t => row([{ type: 'quote', text: t('[Something a customer said]', '[একজন ক্রেতার কথা]'), by: t('[Their name]', '[তাঁর নাম]') }], soft),
	},
	{
		key: 'people-two',
		group: 'people',
		name: ['Two customers', 'দুজন ক্রেতা'],
		row: t => cols('1-1', [1, 2].map(() => card(words('<p>★★★★★</p>', { size: 18, color: 'brand' }), words(p(t('“[What they said.]”', '“[তাঁর কথা।]”'))), words(p(`<strong>${t('[Their name]', '[তাঁর নাম]')}</strong>`), { size: 13 })))),
	},
	{
		key: 'people-signature',
		group: 'people',
		name: ['Signed by you', 'আপনার স্বাক্ষর'],
		row: t => cols('1-3', [[picture(t('You', 'আপনি'), { radius: 60 })], [words(p(t('Thank you for reading,', 'পড়ার জন্য ধন্যবাদ,'), `<strong>${t('[Your name]', '[আপনার নাম]')}</strong><br>${t('[What you do]', '[আপনার পদ]')}`))]], { middle: true, keep: true }),
	},
	{
		key: 'details-prices',
		group: 'details',
		name: ['Price list', 'মূল্য তালিকা'],
		row: t => row([heading(t('Our prices', 'আমাদের দাম')), { type: 'table', head: true, ends: true, rows: [[t('What', 'কী'), t('Price', 'দাম')], [t('[First one]', '[প্রথমটি]'), t('[Price]', '[দাম]')], [t('[Second one]', '[দ্বিতীয়টি]'), t('[Price]', '[দাম]')], [t('[Third one]', '[তৃতীয়টি]'), t('[Price]', '[দাম]')]] }]),
	},
	{
		key: 'details-hours',
		group: 'details',
		name: ['Opening hours', 'খোলার সময়'],
		row: t => row([heading(t('When we’re open', 'আমরা কখন খোলা')), { type: 'table', ends: true, rows: [[t('Saturday to Thursday', 'শনি থেকে বৃহস্পতি'), t('[9 am to 9 pm]', '[সকাল ৯টা–রাত ৯টা]')], [t('Friday', 'শুক্রবার'), t('[Closed]', '[বন্ধ]')]] }]),
	},
	{
		key: 'details-event',
		group: 'details',
		name: ['Date, time and place', 'তারিখ, সময় ও স্থান'],
		row: t => row([{ type: 'points', items: [{ icon: '📅', title: t('[Date]', '[তারিখ]') }, { icon: '🕒', title: t('[Time]', '[সময়]') }, { icon: '📍', title: t('[Place]', '[স্থান]'), text: t('[How to get there]', '[কীভাবে আসবেন]') }] }, button(t('I’m coming', 'আমি আসছি'), { align: 'left' })], { background: 'soft', padding: [20, 20] }),
	},
	{
		key: 'details-questions',
		group: 'details',
		name: ['Questions people ask', 'সাধারণ প্রশ্ন'],
		row: t => row([heading(t('Questions people ask', 'সবাই যা জানতে চান')), words(p(`<strong>${t('[A question]', '[একটি প্রশ্ন]')}</strong><br>${t('[Its answer.]', '[তার উত্তর।]')}`, `<strong>${t('[Another question]', '[আরেকটি প্রশ্ন]')}</strong><br>${t('[Its answer.]', '[তার উত্তর।]')}`))]),
	},
	{
		key: 'end-button',
		group: 'end',
		name: ['One last button', 'শেষ বোতাম'],
		row: t => row([heading(t('Ready when you are', 'আপনি চাইলেই শুরু'), mid), button(shop(t), { size: 'l' })], band),
	},
	{
		key: 'end-menu',
		group: 'end',
		name: ['Links to your pages', 'আপনার পাতার লিংক'],
		row: t => row([{ type: 'divider' }, { type: 'menu', links: [{ label: t('Shop', 'পণ্য') }, { label: t('About us', 'আমাদের কথা') }, { label: t('Contact', 'যোগাযোগ') }] }]),
	},
	{
		key: 'end-social',
		group: 'end',
		name: ['Follow us', 'আমাদের সঙ্গে থাকুন'],
		row: t => row([words(p(t('Follow us', 'আমাদের সঙ্গে থাকুন')), { ...mid, size: 14 }), { type: 'social', links: [], look: 'color' }]),
	},
];

export const allSections = (lang: Lang, at = new Date(0)): Section[] => MAKE.map(m => ({ key: m.key, group: m.group, name: inLang(lang)(...m.name), row: numbered([m.row(inLang(lang), lang, at)])[0] }));

/** In a project's look: its website behind the buttons, its own social pages. */
export const sectionsFor = (brand: Brand, lang: Lang): Section[] =>
	allSections(lang, new Date()).map(s => {
		for (const b of blocksOf({ version: 1, settings: {}, rows: [s.row] })) {
			if (b.type === 'button' && brand.website) b.href = brand.website;
			if (b.type === 'menu' && brand.website) b.links = b.links.map(l => ({ ...l, href: brand.website }));
			if (b.type === 'social' && brand.social?.length) b.links = brand.social;
		}
		return s;
	});
