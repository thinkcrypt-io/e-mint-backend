import type { Brand } from './brand.js';
import { toText } from './clean.js';
import { blocksOf, type Block, type EmailDoc, type FooterBlock } from './types.js';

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
		default:
			return '';
	}
};

export const plainText = (doc: EmailDoc, brand: Brand, unsubscribe: string) => {
	const all = blocksOf(doc);
	const f = (all.find(b => b.type === 'footer') || {}) as Partial<FooterBlock>;
	const end = [f.html && toText(f.html), [brand.name, brand.address].filter(Boolean).join('\n'), `${f.why || `You get this because you’re on the list of ${brand.name}.`}\n${f.unsubscribe || 'Unsubscribe'}: ${unsubscribe}`];
	return `${[...all.map(b => say(b, brand)), RULE, ...end]
		.map(p => String(p || '').trim())
		.filter(Boolean)
		.join('\n\n')}\n`;
};
