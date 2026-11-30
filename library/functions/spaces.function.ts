import TenantProject from '../models/tenancy/tenantProject.model.js';
import { PANEL_PAGES } from './tenancy.function.js';

/**
 * A project's own address (docs/spaces SP-01): `<publicSlug>.<SPACE_DOMAIN>`, e.g.
 * thinkcrypt-website.mintapp.dev. The panel app serves every subdomain (a Vercel
 * wildcard); on one, only that project's panel logins can sign in, and the sign-in
 * is kept apart from every other subdomain's.
 *
 * The address is the project's publicSlug — already global, already its name in the
 * tenant panel's addresses (/<publicSlug>/<page>) — picked when the project is made.
 */
export const SPACE_DOMAIN = (process.env.SPACE_DOMAIN || 'mintapp.dev').replace(/^\.+|\.+$/g, '').toLowerCase();

/** Names a project can't take: Mint's own subdomains, and words that would mislead on a sign-in page. */
export const RESERVED_SPACES = new Set([
	'www', 'app', 'apps', 'admin', 'api', 'docs', 'doc', 'panel', 'commerce', 'seo', 'accounting', 'builder', 'mail',
	'email', 'smtp', 'ftp', 'cdn', 'static', 'assets', 'img', 'images', 'media', 'files', 'status', 'help', 'support',
	'blog', 'dev', 'staging', 'test', 'demo', 'login', 'signin', 'signup', 'auth', 'account', 'accounts', 'billing',
	'pay', 'payments', 'secure', 'mint', 'mintapp', 'thinkcrypt', 'dashboard', 'console', 'edge', 'track', 'public',
	'oauth', 'sso', 'id', 'ns1', 'ns2', 'localhost',
]);

/** A DNS label: 3–63 of a–z, 0–9 and hyphens, starting and ending with a letter or digit. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;

/** The address as typed, cleaned: "Thinkcrypt Website" → "thinkcrypt-website". */
export const cleanAddress = (value: string) =>
	String(value || '')
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 63)
		.replace(/-+$/, '');

export type AddressCheck = { address: string; available: boolean; reason?: string; suggestion?: string; url?: string };

const why = (address: string) => {
	if (address.length < 3) return 'Use at least 3 letters or digits.';
	if (!LABEL.test(address)) return 'Use letters, digits and hyphens only.';
	if (address.includes('--')) return 'No two hyphens in a row.';
	if (RESERVED_SPACES.has(address) || PANEL_PAGES.has(address)) return 'That name is kept for Mint.';
	return '';
};

const taken = async (address: string, except?: any) =>
	!!(await TenantProject.exists({ publicSlug: address, ...(except && { _id: { $ne: except } }) }));

/** Whether `value` is free for a project (optionally the project `except` itself), with a free one to offer if not. */
export const checkAddress = async (value: string, except?: any): Promise<AddressCheck> => {
	const address = cleanAddress(value);
	const reason = why(address) || ((await taken(address, except)) ? 'Another project has this address.' : '');
	if (!reason) return { address, available: true, url: spaceUrl(address) || undefined };
	let suggestion: string | undefined;
	const root = address.length >= 3 && !why(address) ? address : '';
	if (root)
		for (let n = 2; n < 50; n++) {
			const s = `${root.slice(0, 60)}-${n}`;
			if (!why(s) && !(await taken(s, except))) {
				suggestion = s;
				break;
			}
		}
	return { address, available: false, reason, ...(suggestion && { suggestion }) };
};

/** The project's own address, or null when its publicSlug can't be one (older, longer than a DNS label). */
export const spaceUrl = (publicSlug: string) => (publicSlug && LABEL.test(publicSlug) && !publicSlug.includes('--') ? `https://${publicSlug}.${SPACE_DOMAIN}` : null);
