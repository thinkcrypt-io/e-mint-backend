import type { Person } from '../sms.js';
import { valueOf } from '../sms.js';
import { esc } from './clean.js';

/**
 * {{firstName|there}} in an email: the same details as in an SMS (sms.ts). The lengths are bounded, because an email's text
 * is long; no tags inside, so one cut by bold text isn't a detail (checks.ts says so instead of it coming out blank).
 */
export const TAG = /\{\{([^{}|<>]{1,80})(?:\|([^{}<>]{0,200}))?\}\}/g;

export const tagsIn = (text: string) => [...text.matchAll(TAG)].map(m => m[1].trim());

/** One person's words. In HTML the detail is escaped; what's written after | already is. */
export const fill = (text: string, p: Person, html: boolean) =>
	text.replace(TAG, (_m, key, otherwise) => {
		const v = valueOf(p, key);
		return v ? (html ? esc(v) : v) : (otherwise || '').trim();
	});
