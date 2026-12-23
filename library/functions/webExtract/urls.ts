/** Addresses: which belong to the site, which are the same page, and which must not be opened. */

/** What someone types → an address to start from; null when it isn't a website. */
export const startUrl = (raw: string): string | null => {
	const s = String(raw || '').trim();
	if (!s || /\s/.test(s)) return null;
	try {
		const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
		if (!/^https?:$/.test(u.protocol) || !u.hostname || (!u.hostname.includes('.') && !u.hostname.startsWith('['))) return null;
		// A name and password in the address would be sent, and saved with every page.
		if (u.username || u.password) return null;
		u.hash = '';
		return u.toString();
	} catch {
		return null;
	}
};

export const bare = (host: string) => host.toLowerCase().replace(/^www\./, '');

const TRACKING = /^(utm_\w+|gclid|gbraid|wbraid|fbclid|msclkid|yclid|dclid|ttclid|twclid|igshid|mc_[ce]id|_ga|_gl|ref|ref_src|srsltid|hsa_\w+|_hs\w+|phpsessid|jsessionid|sid|variant)$/i;
/** Links that do something, or are the same page in another order. */
const ACTIONS = /\/(?:log-?out|sign-?out|log-?off|unsubscribe|add-to-(?:cart|wishlist|compare)|delete|remove)(?:\/|\.\w+$|$)/i;
const ACTION_PARAMS = /^(add[-_]to[-_](?:cart|wishlist|compare)|remove_item|action|logout|replytocom|share|print|_wpnonce|token|orderby|sort|sort_by|order|dir)$/i;
export const FILE_EXT = /\.(pdf|docx?|xlsx?|csv)$/i;
const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|mp[34]|m4[av]|mov|avi|webm|wav|ogg|zip|rar|7z|gz|tar|exe|dmg|apk|iso|css|m?js|json|xml|rss|atom|txt|woff2?|ttf|otf|eot|ics|vcf|pptx?|map|webmanifest|bin|dat|sql|bak|log|psd|ai|eps)$/i;
/** Addresses that are machinery, not pages. */
const MACHINERY = /^\/(?:wp-(?:admin|json|login\.php|content|includes)|xmlrpc\.php|cdn-cgi|_next|_nuxt|cart|checkout|feed)(?:\/|$)|\/feed\/?$/i;

export type Link = { url: string; key: string; kind: 'page' | 'file' };

export class Site {
	hosts: Set<string>;
	constructor(public origin: string, hosts: string[] = []) {
		this.hosts = new Set([bare(new URL(origin).host), ...hosts.map(bare)]);
	}

	/** An address that may be relative, in full; '' when it isn't one. */
	absolute(href: string) {
		try {
			return new URL(href, this.origin).toString();
		} catch {
			return '';
		}
	}

	has(url: string | URL) {
		try {
			const u = typeof url === 'string' ? new URL(url) : url;
			return /^https?:$/.test(u.protocol) && this.hosts.has(bare(u.host));
		} catch {
			return false;
		}
	}

	/** One name for a page however it's written: no http/https, www., trailing slash, tracking or parameter order. */
	key(raw: string) {
		const u = new URL(raw);
		let path = u.pathname.replace(/\/{2,}/g, '/').replace(/\/(?:index|default)\.(?:html?|php|aspx?)$/i, '/');
		if (path.length > 1) path = path.replace(/\/$/, '');
		try {
			path = decodeURI(path);
		} catch {
			/* kept as written */
		}
		const params = [...u.searchParams].filter(([k]) => !TRACKING.test(k)).sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1));
		return `${path}${params.length ? `?${new URLSearchParams(params)}` : ''}`.slice(0, 900);
	}

	/** A link found on a page → a page or file of this site to read, or null when it isn't one. */
	link(href: string, from: string): Link | null {
		let u: URL;
		try {
			u = new URL(href.trim(), from);
		} catch {
			return null;
		}
		if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.toString().length > 800) return null;
		u.hash = '';
		const file = FILE_EXT.test(u.pathname);
		// Files are read from wherever the site keeps them (an S3 bucket, a CDN); pages only from the site.
		if (file) return { url: u.toString(), key: this.has(u) ? this.key(u.toString()) : `${u.host}${this.key(u.toString())}`, kind: 'file' };
		if (!this.has(u)) return null;
		if (MEDIA.test(u.pathname) || MACHINERY.test(u.pathname) || ACTIONS.test(u.pathname)) return null;
		if ([...u.searchParams.keys()].some(k => ACTION_PARAMS.test(k))) return null;
		// /a/b/a/b/a/b: a relative link that keeps adding to itself.
		const parts = u.pathname.split('/').filter(Boolean);
		if (parts.length > 12 || parts.some(p => parts.filter(x => x === p).length > 3)) return null;
		for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
		// The site's own scheme and host, so http and www. copies are one page.
		const own = new URL(this.origin);
		if (bare(u.host) === bare(own.host)) {
			u.protocol = own.protocol;
			u.host = own.host;
		}
		const url = u.toString();
		return { url, key: this.key(url), kind: 'page' };
	}
}
