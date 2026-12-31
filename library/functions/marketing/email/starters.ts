import { blocksOf, type Block, type Brand, type EmailDoc, type Row } from './types.js';

/**
 * The ready designs (docs/marketing/EMAIL_SMS.md E8, ES-12), in English and Bangla. They choose no colours of their own beyond
 * the brand's (TONES), so each project's come in its look. What the person has to fill in is in [brackets]; checks.ts won't
 * let one of these out as it is.
 */

export type Lang = 'en' | 'bn';
export type Starter = { key: string; name: string; about: string; subject: string; preview: string; design: EmailDoc };

type T = (en: string, bn: string) => string;
type Make = { key: string; name: [string, string]; about: string; subject: [string, string]; preview: [string, string]; rows: (t: T, at: Date) => Row[] };

/** Blocks and rows without their ids, which are numbered at the end. */
const row = (blocks: any[], o: any = {}): Row => ({ layout: '1', ...o, columns: [{ blocks }] }) as any;
const cols = (layout: Row['layout'], columns: any[][], o: any = {}): Row => ({ layout, ...o, columns: columns.map(blocks => ({ blocks })) }) as any;
const heading = (text: string, o: any = {}) => ({ type: 'heading', text, level: 2, ...o });
const words = (html: string, o: any = {}) => ({ type: 'text', html, ...o });
const picture = (alt: string) => ({ type: 'image', alt });
const button = (label: string, o: any = {}) => ({ type: 'button', label, ...o });
const p = (...lines: string[]) => lines.map(l => `<p>${l}</p>`).join('');
const top = row([{ type: 'header' }]);
const end = row([{ type: 'footer' }]);
const mid = { align: 'center' };
/** A band in the brand's colour. */
const band = { background: 'brand', padding: [24, 16] };
const soft = { background: 'soft', padding: [16, 16] };

const hi = (t: T) => t('Hi {{firstName|there}},', 'প্রিয় {{firstName|গ্রাহক}},');
const bn = (n: number) => String(n).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]);

const MAKE: Make[] = [
	{
		key: 'offer',
		name: ['Offer', 'অফার'],
		about: 'A discount with its code and last day',
		subject: ['[20]% off everything until [Friday]', '[শুক্রবার] পর্যন্ত সবকিছুতে [২০]% ছাড়'],
		preview: ['Use the code inside. It works on everything.', 'ভেতরের কোডটি ব্যবহার করুন, সব পণ্যেই চলবে।'],
		rows: t => [
			top,
			row([heading(t('[20]% off everything', 'সবকিছুতে [২০]% ছাড়'), { level: 1, ...mid }), words(p(t('Until [Friday]', '[শুক্রবার] পর্যন্ত')), { ...mid, size: 17 })], band),
			row([
				words(p(hi(t), t('For a few days, everything we have costs less. Pick what you like and use this code when you order.', 'কয়েক দিনের জন্য আমাদের সব পণ্যের দাম কমেছে। পছন্দের পণ্যটি বেছে নিন, অর্ডারের সময় এই কোডটি দিন।'))),
				{ type: 'coupon', code: '[CODE]', text: t('Your code', 'আপনার কোড'), note: t('Works until [Friday]', '[শুক্রবার] পর্যন্ত চলবে') },
				button(t('Shop now', 'এখনই কিনুন')),
			]),
			row([heading(t('Some favourites', 'সবার পছন্দের কিছু'), { level: 3 }), { type: 'products', items: [], columns: 2, button: t('See it', 'দেখুন') }]),
			end,
		],
	},
	{
		key: 'new',
		name: ['New arrivals', 'নতুন পণ্য'],
		about: 'Show what just came in',
		subject: ['Just in: [what is new]', 'এসে গেছে [নতুন পণ্যের নাম]'],
		preview: ['Be the first to see it.', 'সবার আগে দেখে নিন।'],
		rows: t => [
			top,
			row([picture(t('Our new arrivals', 'আমাদের নতুন পণ্য')), heading(t('Just in', 'নতুন এসেছে'), { level: 1 }), words(p(t('[What is new] is here. We picked it because [why you like it].', '[নতুন পণ্যের নাম] এসে গেছে। এটি বেছে নেওয়ার কারণ, [কেন ভালো লেগেছে]।'))), button(t('See what’s new', 'নতুন পণ্য দেখুন'), { align: 'left' })]),
			row([{ type: 'products', items: [], columns: 3 }]),
			end,
		],
	},
	{
		key: 'newsletter',
		name: ['Newsletter', 'নিউজলেটার'],
		about: 'A few stories in one email',
		subject: ['[Month] at [your business]', '[মাস] মাসে [আপনার প্রতিষ্ঠান]'],
		preview: ['What we did, and what’s next.', 'কী কী হলো, আর সামনে কী আসছে।'],
		rows: t => [
			top,
			row([heading(t('What’s new this month', 'এ মাসের খবর'), { level: 1 }), words(p(hi(t), t('[Two or three lines about the month.]', '[এই মাস নিয়ে দুই-তিন লাইন।]')))]),
			row([picture(t('Our main story', 'প্রধান খবর')), heading(t('[Your main story]', '[প্রধান খবরের শিরোনাম]')), words(p(t('[Tell it in a few lines.]', '[কয়েক লাইনে লিখুন।]'))), button(t('Read more', 'আরও পড়ুন'), { align: 'left' })]),
			cols('1-1', [
				[picture(t('Second story', 'দ্বিতীয় খবর')), heading(t('[Second story]', '[দ্বিতীয় খবর]'), { level: 3 }), words(p(t('[A line or two.]', '[এক-দুই লাইন।]')))],
				[picture(t('Third story', 'তৃতীয় খবর')), heading(t('[Third story]', '[তৃতীয় খবর]'), { level: 3 }), words(p(t('[A line or two.]', '[এক-দুই লাইন।]')))],
			]),
			row([{ type: 'quote', text: t('[Something a customer said]', '[একজন ক্রেতার কথা]'), by: t('[Their name]', '[তাঁর নাম]') }], soft),
			end,
		],
	},
	{
		key: 'event',
		name: ['Event', 'অনুষ্ঠান'],
		about: 'An invitation with the date and place',
		subject: ['You’re invited: [event name]', 'আমন্ত্রণ: [অনুষ্ঠানের নাম]'],
		preview: ['[Date], at [place].', '[তারিখ], [স্থান]।'],
		rows: t => [
			top,
			row([words(p(t('You’re invited', 'আপনাকে আমন্ত্রণ')), mid), heading(t('[Event name]', '[অনুষ্ঠানের নাম]'), { level: 1, ...mid })], band),
			row([words(p(hi(t), t('[What it is, and why it’s worth coming.]', '[কী নিয়ে অনুষ্ঠান, কেন আসবেন।]')))]),
			cols(
				'1-1-1',
				[
					[heading(t('When', 'কবে'), { level: 3, ...mid }), words(p(t('[Date]', '[তারিখ]')), mid)],
					[heading(t('Time', 'সময়'), { level: 3, ...mid }), words(p(t('[Time]', '[সময়]')), mid)],
					[heading(t('Where', 'কোথায়'), { level: 3, ...mid }), words(p(t('[Place]', '[স্থান]')), mid)],
				],
				soft
			),
			row([button(t('I’m coming', 'আমি আসছি'))]),
			end,
		],
	},
	{
		key: 'eid',
		name: ['Eid greeting', 'ঈদের শুভেচ্ছা'],
		about: 'Eid wishes, with your opening days',
		subject: ['Eid Mubarak from [your business]', 'ঈদ মোবারক! [আপনার প্রতিষ্ঠান]-এর শুভেচ্ছা'],
		preview: ['Warm wishes to you and your family.', 'আপনাকে ও আপনার পরিবারকে শুভেচ্ছা।'],
		rows: t => [
			top,
			row([words('<p>🌙</p>', { ...mid, size: 28 }), heading(t('Eid Mubarak', 'ঈদ মোবারক'), { level: 1, ...mid })], { ...band, padding: [32, 16] }),
			row([
				words(p(hi(t), t('We wish you and your family a joyful Eid. Thank you for being with us this year.', 'আপনাকে ও আপনার পরিবারকে ঈদের আন্তরিক শুভেচ্ছা। এ বছর আমাদের সঙ্গে থাকার জন্য ধন্যবাদ।'), t('We are closed from [date] to [date].', 'আমরা [তারিখ] থেকে [তারিখ] পর্যন্ত বন্ধ থাকব।')), mid),
			]),
			end,
		],
	},
	{
		key: 'boishakh',
		name: ['Pohela Boishakh', 'পহেলা বৈশাখ'],
		about: 'Bangla New Year wishes',
		subject: ['Shubho Noboborsho!', 'শুভ নববর্ষ!'],
		preview: ['Wishing you a bright new year.', 'নতুন বছর হোক আনন্দের।'],
		rows: (t, at) => {
			// The next 14 April's year.
			const year = at.getFullYear() - 593 + (at.getMonth() > 3 || (at.getMonth() === 3 && at.getDate() > 14) ? 1 : 0);
			return [
				top,
				row([words('<p>🎉</p>', { ...mid, size: 28 }), heading(t(`Shubho Noboborsho ${year}`, `শুভ নববর্ষ ${bn(year)}`), { level: 1, ...mid })], { ...band, padding: [32, 16] }),
				row([
					words(p(hi(t), t('A new year, a fresh start. We hope it brings you and your family good days.', 'নতুন বছর, নতুন শুরু। আপনার ও আপনার পরিবারের জন্য রইল শুভকামনা।'), t('To celebrate, we have something for you: [your Boishakh offer].', 'বৈশাখ উপলক্ষে আপনার জন্য থাকছে [আপনার বৈশাখী অফার]।')), mid),
					button(t('Take a look', 'দেখে নিন')),
				]),
				end,
			];
		},
	},
	{
		key: 'newyear',
		name: ['New Year', 'নতুন বছর'],
		about: 'Thanks for the year, and what’s next',
		subject: ['Happy New Year from [your business]', 'নতুন বছরের শুভেচ্ছা, [আপনার প্রতিষ্ঠান]'],
		preview: ['Thank you for this year.', 'এ বছরের জন্য ধন্যবাদ।'],
		rows: (t, at) => {
			const year = at.getFullYear() + (at.getMonth() > 5 ? 1 : 0);
			return [
				top,
				row([heading(t(`Happy New Year ${year}`, `শুভ নববর্ষ ${bn(year)}`), { level: 1, ...mid })], { ...band, padding: [36, 16] }),
				row([words(p(hi(t), t('Thank you for a good year. You made it one.', 'সুন্দর একটি বছরের জন্য ধন্যবাদ। আপনাদের জন্যই তা সম্ভব হয়েছে।'), t('Here is what we are working on for the new year: [what’s coming].', 'নতুন বছরে আমরা যা নিয়ে আসছি: [কী আসছে]।')))]),
				end,
			];
		},
	},
	{
		key: 'thanks',
		name: ['Thank you', 'ধন্যবাদ'],
		about: 'A few kind words, and a small gift',
		subject: ['Thank you, {{firstName|friend}}', 'ধন্যবাদ, {{firstName|প্রিয় গ্রাহক}}'],
		preview: ['A small gift from us.', 'আমাদের পক্ষ থেকে ছোট্ট উপহার।'],
		rows: t => [
			top,
			row([
				heading(t('Thank you', 'আপনাকে ধন্যবাদ'), { level: 1, ...mid }),
				words(p(t('Hi {{firstName|there}}, we are glad you chose us. Here is a small gift for next time.', 'প্রিয় {{firstName|গ্রাহক}}, আমাদের বেছে নেওয়ার জন্য ধন্যবাদ। পরের কেনাকাটার জন্য রইল ছোট্ট একটি উপহার।')), mid),
				{ type: 'coupon', code: '[CODE]', text: t('[10]% off your next order', 'পরের অর্ডারে [১০]% ছাড়') },
				words(p(t('Something not right? Reply to this email and we’ll sort it out.', 'কোনো সমস্যা হলে এই ইমেইলের উত্তর দিন, আমরা দেখব।')), { ...mid, size: 14 }),
			]),
			end,
		],
	},
	{
		key: 'reminder',
		name: ['Reminder', 'মনে করিয়ে দেওয়া'],
		about: 'One thing, before it’s too late',
		subject: ['Don’t forget: [what] ends [Friday]', 'মনে আছে তো? [বিষয়] শেষ হচ্ছে [শুক্রবার]'],
		preview: ['There’s still time.', 'এখনও সময় আছে।'],
		rows: t => [
			top,
			row([heading(t('There’s still time', 'এখনও সময় আছে'), { level: 1 }), words(p(hi(t), t('A quick reminder: <strong>[what]</strong> ends on <strong>[Friday]</strong>. After that it’s gone.', 'মনে করিয়ে দিচ্ছি, <strong>[বিষয়]</strong> শেষ হচ্ছে <strong>[শুক্রবার]</strong>। এরপর আর থাকবে না।'))), button(t('Do it now', 'এখনই করুন'), { align: 'left' })]),
			end,
		],
	},
	{
		key: 'missyou',
		name: ['We miss you', 'অনেক দিন দেখা নেই'],
		about: 'Bring back people who went quiet',
		subject: ['It’s been a while, {{firstName|friend}}', 'অনেক দিন দেখা নেই, {{firstName|প্রিয় গ্রাহক}}'],
		preview: ['Something to welcome you back.', 'ফিরে আসার জন্য ছোট্ট উপহার।'],
		rows: t => [
			top,
			row([heading(t('We miss you', 'আপনাকে মিস করছি'), { level: 1, ...mid }), words(p(t('It’s been a while. Here is something to welcome you back.', 'অনেক দিন হলো দেখা নেই। আপনার জন্য কিছু রেখেছি।')), mid), { type: 'coupon', code: '[CODE]', text: t('[10]% off, only for you', 'শুধু আপনার জন্য [১০]% ছাড়') }, button(t('Come and see', 'দেখে নিন'))]),
			row([heading(t('New since you were here', 'এর মধ্যে নতুন যা এসেছে'), { level: 3, ...mid }), { type: 'products', items: [], columns: 3 }], soft),
			end,
		],
	},
	{
		key: 'welcome',
		name: ['Welcome', 'স্বাগতম'],
		about: 'The first email to someone new',
		subject: ['Welcome to [your business]', '[আপনার প্রতিষ্ঠান]-এ স্বাগতম'],
		preview: ['Here’s what you can expect from us.', 'আমাদের কাছ থেকে যা যা পাবেন।'],
		rows: t => [
			top,
			row([heading(t('Welcome, {{firstName|friend}}', 'স্বাগতম, {{firstName|প্রিয় গ্রাহক}}'), { level: 1 }), words(p(t('We’re glad you’re here. [Who you are and what you do, in two lines.]', 'আপনাকে পেয়ে আমরা আনন্দিত। [আপনারা কারা, কী করেন, দুই লাইনে লিখুন।]')))]),
			row([words(p(`<strong>${t('What you’ll get from us', 'আমাদের কাছ থেকে যা পাবেন')}</strong>`) + `<ul><li>${t('New things before anyone else', 'সবার আগে নতুন পণ্যের খবর')}</li><li>${t('Offers now and then', 'মাঝে মাঝে অফার')}</li><li>${t('No spam. You can leave any time', 'অপ্রয়োজনীয় ইমেইল নয়। চাইলে যেকোনো সময় বন্ধ করা যাবে')}</li></ul>`)], soft),
			row([button(t('Have a look around', 'ঘুরে দেখুন'), { align: 'left' })]),
			end,
		],
	},
	{
		key: 'news',
		name: ['Announcement', 'ঘোষণা'],
		about: 'Plain words, like a letter',
		subject: ['[Your news, in a few words]', '[আপনার খবর, অল্প কথায়]'],
		preview: ['A short note from us.', 'আমাদের পক্ষ থেকে ছোট্ট একটি বার্তা।'],
		rows: t => [top, row([words(p(hi(t), t('[Say your news first, in one line.]', '[প্রথমে এক লাইনে খবরটি লিখুন।]'), t('[Then what it means for them, and from when.]', '[এরপর তাঁদের জন্য এর মানে কী, কবে থেকে।]'), t('Questions? Just reply to this email.', 'প্রশ্ন থাকলে এই ইমেইলের উত্তর দিন।'), t('[Your name]', '[আপনার নাম]')), { size: 16 })]), end],
	},
];

const make = (m: Make, lang: Lang, at: Date): Starter => {
	const t: T = (en, inBangla) => (lang === 'bn' ? inBangla : en);
	const say = (pair: [string, string]) => t(...pair);
	let n = 0;
	const rows = m.rows(t, at).map(r => ({ ...r, id: `r${++n}`, columns: r.columns.map(c => ({ blocks: c.blocks.map((b: any) => ({ ...b, id: `b${++n}` })) })) })) as Row[];
	return { key: m.key, name: say(m.name), about: m.about, subject: say(m.subject), preview: say(m.preview), design: { version: 1, settings: {}, rows } };
};

/** In a project's look: its own name in the subject, its website behind the buttons. */
export const startersFor = (brand: Brand, lang: Lang, at = new Date()): Starter[] =>
	MAKE.map(m => {
		const s = make(m, lang, at);
		const named = (v: string) => (brand.name ? v.replace(/\[your business\]|\[আপনার প্রতিষ্ঠান\]/gi, brand.name.replace(/[[\]{}]/g, '')) : v);
		for (const b of blocksOf(s.design) as Block[]) if (b.type === 'button' && brand.website) b.href = brand.website;
		return { ...s, subject: named(s.subject), preview: named(s.preview) };
	});

const BLANK = /\[[^\[\]\n]{1,80}\]/g;
/** Every [blank] of the ready designs: one still there would reach people as it is. */
const OURS = new Set((['en', 'bn'] as const).flatMap(lang => MAKE.flatMap(m => (JSON.stringify(make(m, lang, new Date(0))).match(BLANK) || []).map(b => b.toLowerCase().normalize('NFC')))));
/** The first one a text still has; other brackets are the writer's own ("[HINT] Sale today"). */
export const blankIn = (text: string) => (text.match(BLANK) || []).find(b => OURS.has(b.toLowerCase().normalize('NFC')) || /^\[[\d০-৯]+\]$/.test(b));
