/** Every page the site's sitemaps list: robots.txt's own, else the usual places; indexes, .gz and plain text lists too. */
import zlib from 'zlib';
import { get } from './fetch.js';
import type { Site } from './urls.js';

const MAX_MAPS = 60;
const MAX_URLS = 20_000;
const USUAL = ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml', '/sitemap-index.xml'];

const unescape = (s: string) => s.replace(/^<!\[CDATA\[|\]\]>$/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#0?39;/g, "'").replace(/&amp;/g, '&').trim();

export const readSitemaps = async (site: Site, listed: string[]) => {
	const urls = new Set<string>();
	const found: string[] = [];
	const done = new Set<string>();
	const problems: string[] = [];
	let queue = [...new Set(listed)].filter(u => /^https?:/i.test(u));
	const named = queue.length > 0;
	const read = async (url: string) => {
		if (done.has(url) || done.size >= MAX_MAPS) return false;
		done.add(url);
		const r = await get(url, { max: 20_000_000, timeout: 20_000, accept: 'application/xml,text/xml,text/plain,*/*;q=0.5' });
		if (!r.ok || r.status >= 400) {
			if (named) problems.push(`${url}: ${r.ok ? `answered ${r.status}` : r.reason}`);
			return false;
		}
		let body = r.body;
		if (body[0] === 0x1f && body[1] === 0x8b) {
			try {
				body = zlib.gunzipSync(body, { maxOutputLength: 50_000_000 });
			} catch {
				problems.push(`${url}: couldn’t be unpacked`);
				return false;
			}
		}
		const text = body.toString('utf8');
		if (/<(?:\w+:)?sitemapindex/i.test(text)) {
			found.push(url);
			for (const m of text.matchAll(/<(?:\w+:)?loc>\s*([\s\S]*?)\s*<\/(?:\w+:)?loc>/gi)) queue.push(unescape(m[1]));
			return true;
		}
		if (/<(?:\w+:)?urlset/i.test(text)) {
			found.push(url);
			// <image:loc> and <video:…> name media, not pages.
			for (const m of text.matchAll(/<(?!image:|video:)(?:\w+:)?loc>\s*([\s\S]*?)\s*<\/(?:\w+:)?loc>/gi)) if (urls.size < MAX_URLS) urls.add(unescape(m[1]));
			return true;
		}
		if (/\.txt$/i.test(new URL(url).pathname)) {
			found.push(url);
			for (const l of text.split(/\s+/)) if (/^https?:\/\//.test(l) && urls.size < MAX_URLS) urls.add(l);
			return true;
		}
		// A site that answers every address with its home page has no sitemap here.
		if (named) problems.push(`${url}: isn’t a sitemap`);
		return false;
	};
	const drain = async () => {
		while (queue.length && done.size < MAX_MAPS && urls.size < MAX_URLS) {
			const batch = queue.splice(0, 4);
			await Promise.all(batch.map(read));
		}
	};
	await drain();
	if (!found.length)
		for (const p of USUAL)
			if (await read(site.origin + p)) {
				await drain();
				break;
			}
	return { urls: [...urls], found, problems: problems.slice(0, 20), capped: urls.size >= MAX_URLS || queue.length > 0 };
};
