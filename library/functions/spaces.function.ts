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
	'www', 'app', 'apps', 'admin', 'api', 'docs', 'doc', 'panel', 'commerce', 'seo', 'accounting', 'builder', 'sites', 'mail',
	'email', 'smtp', 'ftp', 'cdn', 'static', 'assets', 'img', 'images', 'media', 'files', 'status', 'help', 'support',
	'blog', 'dev', 'staging', 'test', 'demo', 'login', 'signin', 'signup', 'auth', 'account', 'accounts', 'billing',
	'pay', 'payments', 'secure', 'mint', 'mintapp', 'thinkcrypt', 'dashboard', 'console', 'edge', 'track', 'public',
	'oauth', 'sso', 'id', 'ns1', 'ns2', 'localhost', 'hades',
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

/** Why an address can't be used ('' when it can), apart from another project having it. */
export const why = (address: string) => {
	if (address.length < 3) return 'Use at least 3 letters or digits.';
	if (!LABEL.test(address)) return 'Use letters, digits and hyphens only.';
	if (address.includes('--')) return 'No two hyphens in a row.';
	if (RESERVED_SPACES.has(address) || PANEL_PAGES.has(address)) return 'That name is kept for Mint.';
	return '';
};

/** Finds a project by its address — today's, or one it had before (docs/spaces SP-07), so old links still find it. */
export const bySlug = (slug: string) => ({ $or: [{ publicSlug: slug }, { previousSlugs: slug }] });

// An address another project had stays theirs (SP-07): its old links must never open someone else's sign-in page.
const taken = async (address: string, except?: any) =>
	!!(await TenantProject.exists({ ...bySlug(address), ...(except && { _id: { $ne: except } }) }));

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


/** How often a project's address may change (docs/spaces SP-07): once in this many days. */
export const ADDRESS_CHANGE_DAYS = 30;

/** When the project's address may change next; null when it may now. Making the project doesn't count as a change. */
export const nextAddressChange = (p: any): Date | null => {
	if (!p?.addressChangedAt) return null;
	const next = new Date(new Date(p.addressChangedAt).getTime() + ADDRESS_CHANGE_DAYS * 86_400_000);
	return next > new Date() ? next : null;
};

export class AddressError extends Error {
	constructor(public status: number, message: string, public code: string, public extra: Record<string, any> = {}) {
		super(message);
	}
}

/**
 * Gives `project` (a document) a new address (SP-07): its tenant panel addresses (/<address>/…) and its own
 * <address>.mintapp.dev both move. The old one is kept in previousSlugs, so old links still find it and no other
 * project can take it. Once every ADDRESS_CHANGE_DAYS. Chatbot conversations, kept by address, move along.
 */
export const changeAddress = async (project: any, value: string) => {
	const next = nextAddressChange(project);
	if (next)
		throw new AddressError(400, `The address changed less than ${ADDRESS_CHANGE_DAYS} days ago. You can change it again on ${next.toDateString().slice(4)}.`, 'address_change_too_soon', { nextChangeAt: next });
	const checked = await checkAddress(value, project._id);
	const from = project.publicSlug;
	if (checked.address === from) throw new AddressError(400, 'That’s already its address.', 'address_same');
	if (!checked.available) throw new AddressError(409, checked.reason || 'That address isn’t free.', 'address_taken', checked.suggestion ? { suggestion: checked.suggestion } : {});
	project.previousSlugs = [...new Set([...(project.previousSlugs || []).filter((s: string) => s !== checked.address), from])];
	project.publicSlug = checked.address;
	project.addressChangedAt = new Date();
	await project.save();
	const { default: ChatbotConversation } = await import('../models/tenancy/chatbotConversation.model.js');
	await ChatbotConversation.updateMany({ project: from }, { $set: { project: checked.address } });
	const { forgetResolved } = await import('../siteBuilder/render.js');
	forgetResolved();
	return { from, to: checked.address };
};
