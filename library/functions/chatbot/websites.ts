/**
 * Websites a project's chatbot reads (docs/chatbot CB-06): every page in each site's sitemap, as plain text. Pages
 * are read at most every 6 hours per server; text repeated on many pages of a site (menus, footers, banners) is
 * kept once; each page is capped. A chat waits at most WAIT_MS for a fresh read — the first read of a big site takes
 * longer — and otherwise goes on with what it had, while the read finishes for the next message.
 * A sitemap naming another domain of the same site (mintapp.shop for www.mintapp.site) is read through the address given.
 */
const TTL = 6 * 60 * 60 * 1000;
const WAIT_MS = 9000;
const PER_PAGE = 6000;
const LONG_PAGE = 8000;
export const MAX_PAGES = 80;
const FETCH_MS = 12000;

type Site = { at: number; text: string; pages: number };
const sites = new Map<string, Site>();
const reading = new Map<string, Promise<Site>>();

const get = async (url: string) => {
	try {
		const res = await fetch(url, { headers: { 'User-Agent': 'MintChatbot/1.0 (+https://mintapp.site)' }, signal: AbortSignal.timeout(FETCH_MS), redirect: 'follow' });
		if (!res.ok || !/text\/html|xml/.test(res.headers.get('content-type') || '')) return '';
		return await res.text();
	} catch {
		return '';
	}
};

const ENTITIES: Record<string, string> = {
	'&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&rsquo;': '’', '&lsquo;': '‘',
	'&ldquo;': '“', '&rdquo;': '”', '&mdash;': '—', '&ndash;': '–', '&hellip;': '…',
};
const entity = (e: string) => {
	if (e in ENTITIES) return ENTITIES[e];
	const m = e.match(/^&#(x?)([0-9a-f]+);$/i);
	try {
		return m ? String.fromCodePoint(parseInt(m[2], m[1] ? 16 : 10)) : ' ';
	} catch {
		return ' ';
	}
};

/** A page's words: headings marked, scripts, menus, header, footer and forms left out. */
export const pageText = (html: string) => {
	const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '').replace(/&[#\w]+;/g, entity).trim();
	let body = html.replace(/<head[\s\S]*?<\/head>/i, '');
	for (const tag of ['script', 'style', 'noscript', 'svg', 'nav', 'footer', 'header', 'template', 'iframe', 'form', 'button', 'select'])
		body = body.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'gi'), ' ');
	body = body
		.replace(/<h([1-4])\b[^>]*>/gi, (_, n) => `\n${'#'.repeat(Number(n))} `)
		.replace(/<li\b[^>]*>/gi, '\n- ')
		.replace(/<\/?(p|div|section|article|br|tr|td|th|h\d|li|ul|ol|main|dt|dd|blockquote|figcaption|summary|details)\b[^>]*>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&[#\w]+;/g, entity);
	const lines: string[] = [];
	for (let l of body.split('\n')) {
		l = l.replace(/[ \t ]+/g, ' ').trim();
		if (!l || /^[-#]+$/.test(l) || lines[lines.length - 1] === l) continue;
		lines.push(l);
	}
	return { title, lines };
};

/** "commerce.tcrypt.site/" → "https://commerce.tcrypt.site"; null when it isn't a web address. */
export const siteBase = (raw: string) => {
	try {
		const u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
		if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
		return `${u.protocol}//${u.host}`;
	} catch {
		return null;
	}
};

const readSite = async (base: string): Promise<Site> => {
	const map = await get(`${base}/sitemap.xml`);
	const here = (u: string) => {
		try {
			const { pathname, search } = new URL(u);
			return base + (pathname === '/' ? '' : pathname.replace(/\/$/, '')) + search;
		} catch {
			return '';
		}
	};
	let urls = [...new Set([...map.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => here(m[1])).filter(Boolean))];
	// Sitemap indexes list more sitemaps, not pages: read the first few
	if (/<sitemapindex/i.test(map)) {
		const inner = await Promise.all(urls.slice(0, 5).map(get));
		urls = [...new Set(inner.flatMap(x => [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => here(m[1]))).filter(Boolean))];
	}
	if (!urls.length) urls = [base];
	urls = urls.filter(u => !/\/(privacy|privacy-policy|terms|cookies?|waitlist)(\/|$)/i.test(u)).slice(0, MAX_PAGES);

	const pages: { url: string; title: string; lines: string[] }[] = [];
	for (let i = 0; i < urls.length; i += 8) {
		const batch = await Promise.all(urls.slice(i, i + 8).map(async url => ({ url, html: await get(url) })));
		for (const { url, html } of batch) if (html) pages.push({ url, ...pageText(html) });
	}
	// Lines on 3+ pages are the site's chrome: the first copy only
	const seenOn = new Map<string, number>();
	for (const p of pages) for (const l of new Set(p.lines)) seenOn.set(l, (seenOn.get(l) || 0) + 1);
	const kept = new Set<string>();
	const parts = pages.map(p => {
		const lines = p.lines.filter(l => {
			if ((seenOn.get(l) || 0) < 3) return true;
			if (kept.has(l)) return false;
			kept.add(l);
			return true;
		});
		const cap = /\/(changelog|blog)$/.test(p.url) ? LONG_PAGE : PER_PAGE;
		let text = lines.join('\n');
		if (text.length > cap) text = `${text.slice(0, cap).replace(/\n[^\n]*$/, '')}\n[…more on the page]`;
		return text ? `### Page: ${p.url}${p.title ? ` — ${p.title}` : ''}\n${text}` : '';
	});
	const text = parts.filter(Boolean).join('\n\n');
	return { at: Date.now(), pages: pages.length, text: text ? `## The website ${base}, page by page (link people to a page when it helps)\n\n${text}` : '' };
};

const read = (base: string) => {
	let p = reading.get(base);
	if (!p) {
		p = readSite(base)
			.then(s => {
				// A failed read keeps the last good one
				if (s.text || !sites.get(base)?.text) sites.set(base, s);
				return sites.get(base) as Site;
			})
			.catch(() => sites.get(base) || { at: Date.now(), text: '', pages: 0 })
			.finally(() => reading.delete(base));
		reading.set(base, p);
	}
	return p;
};

/** The websites' pages as one text, and how many pages were read. */
export const websitesText = async (raw: string[] = [], { fresh = false } = {}) => {
	const bases = [...new Set(raw.map(siteBase).filter(Boolean) as string[])].slice(0, 10);
	const got = await Promise.all(
		bases.map(async base => {
			const have = sites.get(base);
			if (have && !fresh && Date.now() - have.at < TTL) return have;
			const p = read(base);
			if (have?.text && !fresh) return have;
			return Promise.race([p, new Promise<Site>(r => setTimeout(() => r({ at: 0, text: '', pages: 0 }), fresh ? 25000 : WAIT_MS))]);
		})
	);
	return { text: got.map(s => s.text).filter(Boolean).join('\n\n'), pages: got.reduce((n, s) => n + s.pages, 0), complete: got.every(s => s.at > 0) };
};
