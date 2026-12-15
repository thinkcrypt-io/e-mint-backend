import { fetchPage } from './siteCheck.function.js';
import { MAX_PAGES, pageText, siteBase } from './chatbot/websites.js';

/**
 * Step 1 of the Hades setup, "Your business" (docs/hades-panel HD-04): read the business's website and say what it
 * found — name, a line about it, emails, phones, address, opening hours, languages and how many pages Hades will learn
 * from — for the owner to correct. Never asks for what can be found (D7).
 *
 * Reads the home page, the sitemap (to count pages) and, when the home page has no email or phone, the first contact
 * page it links to. Every address goes through siteCheck's fetchPage, which refuses private and local hosts.
 * Nothing is saved here: PUT hades/business saves what the owner keeps.
 */

export type SiteFindings = {
	website: string;
	name: string;
	about: string;
	emails: string[];
	phones: string[];
	address: string;
	hours: string;
	languages: string[];
	pages: number;
	/** Pages in the sitemap before the reader's cap. */
	pagesListed: number;
	readFrom: string[];
};

export class SiteReadError extends Error {}

const ENT: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&ndash;': '–', '&mdash;': '—', '&rsquo;': '’' };
const decode = (s: string) =>
	s
		.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => {
			try {
				return String.fromCodePoint(parseInt(n, x ? 16 : 10));
			} catch {
				return ' ';
			}
		})
		.replace(/&[a-z]+;/gi, e => ENT[e.toLowerCase()] ?? ' ')
		.replace(/\s+/g, ' ')
		.trim();

/** A <meta> tag's content by name or property. */
const meta = (html: string, key: string) => {
	for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
		const k = tag.match(/\b(?:name|property|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
		if (k !== key) continue;
		const c = tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
		if (c?.trim()) return decode(c);
	}
	return '';
};

/** Every JSON-LD object on the page, @graph flattened. */
const jsonLd = (html: string) => {
	const out: any[] = [];
	const walk = (x: any) => {
		if (!x || typeof x !== 'object') return;
		if (Array.isArray(x)) return x.forEach(walk);
		out.push(x);
		if (x['@graph']) walk(x['@graph']);
	};
	for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
		try {
			walk(JSON.parse(m[1].trim()));
		} catch {
			/* a broken block is skipped */
		}
	}
	return out;
};

const BUSINESS = /Organization|LocalBusiness|Store|Restaurant|Clinic|Dentist|Physician|Hotel|Shop|Corporation|ProfessionalService|MedicalBusiness|EducationalOrganization|Website|WebSite/i;
const typeOf = (o: any) => [].concat(o?.['@type'] || []).join(' ');

/** "Mon–Fri 09:00–17:00" from schema.org openingHours / openingHoursSpecification. */
const DAY: Record<string, string> = { monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri', saturday: 'Sat', sunday: 'Sun' };
const hoursOf = (o: any) => {
	if (o.openingHours) return [].concat(o.openingHours).map(String).join(', ');
	const spec = [].concat(o.openingHoursSpecification || []);
	return spec
		.map((s: any) => {
			const days = []
				.concat(s?.dayOfWeek || [])
				.map((d: any) => DAY[String(d).split('/').pop()!.toLowerCase()] || String(d))
				.join(', ');
			return s?.opens && s?.closes ? `${days} ${String(s.opens).slice(0, 5)}–${String(s.closes).slice(0, 5)}`.trim() : '';
		})
		.filter(Boolean)
		.join('; ');
};
const addressOf = (a: any) => {
	if (!a) return '';
	if (typeof a === 'string') return a;
	const one = Array.isArray(a) ? a[0] : a;
	return [one?.streetAddress, one?.addressLocality, one?.addressRegion, one?.postalCode, typeof one?.addressCountry === 'string' ? one.addressCountry : one?.addressCountry?.name]
		.filter(Boolean)
		.join(', ');
};

/** The site's name from a title like "Green Leaf Dental | Family dentist in Dhanmondi". */
const fromTitle = (title: string, base: string) => {
	const parts = title.split(/\s+[|·•–—-]\s+|:\s+/).map(s => s.trim()).filter(Boolean);
	// "Home | Green Leaf" → the part that isn't a page word
	const named = parts.filter(p => !/^(home|homepage|welcome|official site|official website)$/i.test(p));
	const name = parts.length < 2 ? title.trim() : (named.sort((a, b) => a.length - b.length)[0] || parts[0]).trim();
	if (name.length <= 30 && name.split(/\s+/).length <= 3) return name;
	// A headline, not a name: the domain's name as the title writes it ("Order Now from Daraz.com.bd" → "Daraz")
	const label = new URL(base).hostname.replace(/^www\./, '').split('.')[0];
	const m = label.length >= 3 && title.match(new RegExp(`\\b(${label.replace(/[^a-z0-9-]/gi, '')})\\b`, 'i'));
	return m ? m[1] : name;
};

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,24}/gi;
const okEmail = (e: string) => !/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(e) && !/(example\.(com|org)|sentry|wixpress|domain\.com|email\.com|yourdomain)/i.test(e) && e.length <= 80;
/** "www.greenleaf.com.bd" → "greenleaf.com.bd": an email at it (or a part of it) is the business's own. */
const ownDomain = (base: string) => new URL(base).hostname.replace(/^www\./, '');
const sameSite = (email: string, base: string) => {
	const host = ownDomain(base);
	const at = email.split('@')[1] || '';
	const root = host.split('.').slice(-2).join('.');
	return at === host || at.endsWith(`.${host}`) || host.endsWith(`.${at}`) || (root.length > 6 && at.endsWith(root));
};
/**
 * The page's emails: every mailto: link, and emails in the text only when they're at the site's own domain — pages
 * often show made-up ones (a testimonial, a sample form).
 */
const emailsIn = (html: string, base: string) => {
	const set = new Set<string>();
	for (const m of html.matchAll(/href\s*=\s*["']mailto:([^"'?]+)/gi)) set.add(decodeURIComponent(m[1]).trim().toLowerCase());
	const text = decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '));
	for (const m of text.matchAll(EMAIL)) if (sameSite(m[0].toLowerCase(), base)) set.add(m[0].toLowerCase());
	return [...set].filter(okEmail);
};
const phonesIn = (html: string) => {
	const set = new Set<string>();
	for (const m of html.matchAll(/href\s*=\s*["']tel:([^"']+)/gi)) {
		const p = decodeURIComponent(m[1]).replace(/[^\d+()\- ]/g, '').trim();
		if (p.replace(/\D/g, '').length >= 6) set.add(p);
	}
	return [...set];
};

/** Languages from <html lang> and hreflang alternates: "en", "bn". */
const languagesIn = (html: string) => {
	const set = new Set<string>();
	const lang = html.match(/<html\b[^>]*\blang\s*=\s*["']([a-z]{2,3})/i)?.[1];
	if (lang) set.add(lang.toLowerCase());
	for (const m of html.matchAll(/hreflang\s*=\s*["']([a-z]{2,3})(?:-[a-z]+)?["']/gi)) set.add(m[1].toLowerCase());
	return [...set].slice(0, 10);
};

/** A contact page the home page links to, on the same site — a contact page first, else an about page. */
const contactLink = (html: string, base: string) => {
	const links: { url: string; path: string; label: string }[] = [];
	for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
		try {
			const u = new URL(m[1], base);
			if (`${u.protocol}//${u.host}` !== base || u.pathname === '/') continue;
			links.push({ url: u.toString(), path: u.pathname.toLowerCase(), label: decode(m[2].replace(/<[^>]+>/g, ' ')).toLowerCase() });
		} catch {
			/* not an address */
		}
	}
	const pick = (re: RegExp) => links.find(l => re.test(l.path))?.url || links.find(l => re.test(l.label) && l.label.length < 40)?.url;
	return pick(/contact|get-in-touch|reach-us|find-us|location/) || pick(/^\/?about|about-us|\babout\b/) || '';
};

const LOC = /<loc>\s*([^<\s]+)\s*<\/loc>/g;
const countPages = async (base: string) => {
	const map = await fetchPage(`${base}/sitemap.xml`);
	if (typeof map === 'string' || map.status >= 400 || !/<(urlset|sitemapindex)/i.test(map.html)) return 0;
	let urls = [...map.html.matchAll(LOC)].map(m => m[1]);
	if (/<sitemapindex/i.test(map.html)) {
		const inner = await Promise.all(urls.slice(0, 5).map(u => fetchPage(u)));
		urls = inner.flatMap(x => (typeof x === 'string' ? [] : [...x.html.matchAll(LOC)].map(m => m[1])));
	}
	return new Set(urls.filter(u => !/\/(privacy|privacy-policy|terms|cookies?|waitlist)(\/|$)/i.test(u))).size;
};

export const readBusinessSite = async (raw: string): Promise<SiteFindings> => {
	const base = siteBase(raw || '');
	if (!base) throw new SiteReadError('That isn’t a website address.');
	const home = await fetchPage(`${base}/`);
	if (typeof home === 'string') throw new SiteReadError(home);
	if (home.status >= 400) throw new SiteReadError(`The website answered ${home.status} — check the address.`);
	// A redirect to www. or https:// is the site's real address
	const website = siteBase(home.url) || base;
	const html = home.html;
	const ld = jsonLd(html);
	const biz = ld.find(o => BUSINESS.test(typeOf(o)) && !/WebSite/i.test(typeOf(o))) || ld.find(o => /WebSite/i.test(typeOf(o))) || {};

	const title = pageText(html).title;
	const name = decode(String(biz.name || '')) || meta(html, 'og:site_name') || meta(html, 'application-name') || fromTitle(title, website);
	const about = decode(String(biz.description || '')) || meta(html, 'og:description') || meta(html, 'description') || meta(html, 'twitter:description');

	let emails = [...new Set([...[].concat(biz.email || []).map((e: any) => String(e).replace(/^mailto:/i, '').toLowerCase()), ...emailsIn(html, website)])].filter(okEmail);
	let phones = [...new Set([...[].concat(biz.telephone || []).map(String), ...phonesIn(html)])];
	const readFrom = [`${website}/`];

	const [pagesListed, contact] = await Promise.all([
		countPages(website).catch(() => 0),
		!emails.length || !phones.length
			? (async () => {
					const link = contactLink(html, website);
					if (!link) return null;
					const page = await fetchPage(link);
					return typeof page === 'string' || page.status >= 400 ? null : { link, html: page.html };
			  })().catch(() => null)
			: null,
	]);
	if (contact) {
		readFrom.push(contact.link);
		if (!emails.length) emails = emailsIn(contact.html, website);
		if (!phones.length) phones = phonesIn(contact.html);
	}

	return {
		website,
		name: name.slice(0, 120),
		about: about.slice(0, 1000),
		emails: emails.slice(0, 5),
		phones: phones.slice(0, 5),
		address: decode(addressOf(biz.address)).slice(0, 300),
		hours: hoursOf(biz).slice(0, 500),
		languages: languagesIn(html),
		pages: Math.min(pagesListed || 1, MAX_PAGES),
		pagesListed: pagesListed || 1,
		readFrom,
	};
};
