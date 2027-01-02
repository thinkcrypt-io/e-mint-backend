import { toText } from './clean.js';
import { whyOf } from './draw.js';
import { blocksOf, type Block, type Brand, type EmailDoc, type FooterBlock } from './types.js';

/** The email's plain-text twin (docs/marketing/EMAIL_SMS.md ES-11): the same words in the same order, links written out. */

const RULE = '-'.repeat(40);
const bare = (url: string) => url.replace(/^(mailto|tel):/, '');

const say = (b: Block, brand: Brand): string => {
	switch (b.type) {
		case 'header':
			return b.title ?? brand.name;
		case 'heading':
			return b.text;
		case 'text':
			return toText(b.html);
		case 'image':
			return b.src && b.href ? `${b.alt || 'See it here'}: ${bare(b.href)}` : '';
		case 'button':
			return b.label && b.href ? `${b.label}: ${bare(b.href)}` : '';
		case 'divider':
			return RULE;
		case 'video':
			return b.href ? `${b.label || 'Watch the video'}: ${b.href}` : '';
		case 'gallery':
			return b.images.filter(i => i.href).map(i => `${i.alt || 'See it here'}: ${bare(i.href!)}`).join('\n');
		case 'quote':
			return b.text && `“${b.text}”${b.by ? `\n— ${b.by}` : ''}`;
		case 'social':
			return b.links.filter(l => l.name && l.url).map(l => `${l.name}: ${bare(l.url)}`).join('\n');
		case 'products':
			return b.items
				.filter(p => p.title)
				.map(p => [[p.title, [p.price, p.was && `(was ${p.was})`].filter(Boolean).join(' ')].filter(Boolean).join(', '), p.href && bare(p.href)].filter(Boolean).join('\n'))
				.join('\n\n');
		case 'coupon':
			return b.code && [b.text, b.code, b.note].filter(Boolean).join('\n');
		case 'points':
			return b.items
				.filter(p => p.title || p.text)
				.map((p, i) => `${b.numbers ? `${i + 1}.` : '-'} ${[p.title, p.text].filter(Boolean).join('\n  ')}`)
				.join('\n');
		case 'table':
			return b.rows
				.filter(r => r.some(c => c.trim()))
				.map(r => r.map(c => c.replace(/\n/g, ' ')).join(' | '))
				.join('\n');
		case 'menu':
			return b.links.filter(l => l.label && l.href).map(l => `${l.label}: ${bare(l.href!)}`).join('\n');
		case 'countdown':
			return b.text || '';
		default:
			return '';
	}
};

export const plainText = (doc: EmailDoc, brand: Brand, unsubscribe: string) => {
	// What only a phone shows is there a second time for computers.
	const all = blocksOf({ ...doc, rows: doc.rows.filter(r => r.hide !== 'computer') }).filter(b => b.hide !== 'computer');
	const f = (all.find(b => b.type === 'footer') || {}) as Partial<FooterBlock>;
	const end = [f.html && toText(f.html), [brand.name, brand.address].filter(Boolean).join('\n'), `${f.why || brand.why || whyOf(brand)}\n${f.unsubscribe || brand.unsubscribe || 'Unsubscribe'}: ${unsubscribe}`];
	return `${[...all.map(b => say(b, brand)), RULE, ...end]
		.map(p => String(p || '').trim())
		.filter(Boolean)
		.join('\n\n')}\n`;
};
