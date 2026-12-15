import { promises as dns } from 'dns';

/**
 * Which visits are bots (docs/multi-tenancy WO-61) — so Analytics counts people, and the Bots tab shows the rest:
 * search engines indexing the site, AI crawlers, SEO tools, link previews, monitors, scripts and data-centre traffic.
 *
 * Four signals, strongest first:
 *   1. the browser's name (user agent): "Googlebot/2.1", "GPTBot", "facebookexternalhit", "HeadlessChrome", "curl"…
 *   2. the browser says a program drives it (navigator.webdriver — Selenium, Puppeteer, Playwright)
 *   3. the network: a cloud provider's (AWS, Google Cloud, Azure, Meta, DigitalOcean…) — people browse from home and
 *      mobile networks, crawlers that pretend to be Chrome run in data centres. VPN hosts and Cloudflare WARP are left
 *      out: people use those.
 *   4. a search engine's name is checked against its address (reverse DNS, then forward) — a "Googlebot" that isn't
 *      Google's is marked not verified.
 *
 *   botFromAgent(ua)               { name, kind, verify? } | null — the browser's name alone
 *   botFromNetwork(place)          { name, kind: 'cloud' } | null — the network alone
 *   detectBot({ ua, ip, place, webdriver })   the bot stored on an event, or null for a person
 *   isBotAgent(ua)                 quick yes/no, for the server-side crawl log
 */

export const BOT_KINDS = ['search', 'ai', 'seo', 'preview', 'monitor', 'automation', 'cloud', 'other'] as const;
export type BotKind = (typeof BOT_KINDS)[number];
export type Bot = { name: string; kind: BotKind; verified?: boolean; by: 'agent' | 'browser' | 'network' };

/** Reverse-DNS endings that prove a crawler is who it says. */
const VERIFY: Record<string, string[]> = {
	google: ['.googlebot.com', '.google.com', '.googleusercontent.com'],
	bing: ['.search.msn.com'],
	apple: ['.applebot.apple.com'],
	yandex: ['.yandex.ru', '.yandex.net', '.yandex.com'],
	baidu: ['.baidu.com', '.baidu.jp'],
	yahoo: ['.crawl.yahoo.net'],
	petal: ['.petalsearch.com', '.aspiegel.com'],
};

type AgentRule = [RegExp, string, BotKind, keyof typeof VERIFY | undefined];

// Specific names first: "Google-InspectionTool" before "Google", "Bingbot" before the catch-all "bot".
const AGENTS: AgentRule[] = [
	// Search engines
	[/Googlebot-Image/i, 'Googlebot Image', 'search', 'google'],
	[/Googlebot-Video/i, 'Googlebot Video', 'search', 'google'],
	[/Googlebot-News/i, 'Googlebot News', 'search', 'google'],
	[/Google-InspectionTool/i, 'Google Search Console', 'search', 'google'],
	[/Storebot-Google/i, 'Google Shopping', 'search', 'google'],
	[/AdsBot-Google/i, 'Google Ads checks', 'search', 'google'],
	[/Mediapartners-Google/i, 'Google AdSense', 'search', 'google'],
	[/GoogleOther/i, 'GoogleOther', 'search', 'google'],
	[/Google-Safety/i, 'Google Safe Browsing', 'search', 'google'],
	[/FeedFetcher-Google|Google-Read-Aloud|APIs-Google|Google-Site-Verification/i, 'Google (other)', 'search', 'google'],
	[/Googlebot/i, 'Googlebot', 'search', 'google'],
	[/BingPreview/i, 'Bing preview', 'search', 'bing'],
	[/AdIdxBot/i, 'Bing Ads checks', 'search', 'bing'],
	[/bingbot|msnbot/i, 'Bingbot', 'search', 'bing'],
	[/Applebot-Extended/i, 'Apple (AI training)', 'ai', 'apple'],
	[/Applebot/i, 'Applebot', 'search', 'apple'],
	[/YandexBot|YandexImages|YandexMobileBot|Yandex(Accessibility|Renderer)?Bot/i, 'YandexBot', 'search', 'yandex'],
	[/Baiduspider/i, 'Baiduspider', 'search', 'baidu'],
	[/DuckDuckBot|DuckAssistBot/i, 'DuckDuckBot', 'search', undefined],
	[/Yahoo! Slurp/i, 'Yahoo Slurp', 'search', 'yahoo'],
	[/PetalBot/i, 'PetalBot (Huawei)', 'search', 'petal'],
	[/SeznamBot/i, 'SeznamBot', 'search', undefined],
	[/Yeti\/|NaverBot/i, 'Naver', 'search', undefined],
	[/Sogou/i, 'Sogou', 'search', undefined],
	[/Exabot/i, 'Exabot', 'search', undefined],
	[/coccocbot/i, 'Cốc Cốc', 'search', undefined],
	[/MojeekBot/i, 'Mojeek', 'search', undefined],
	[/Qwantify|Qwantbot/i, 'Qwant', 'search', undefined],
	[/Brave(Bot|-Search)/i, 'Brave Search', 'search', undefined],
	// AI crawlers and assistants
	[/GPTBot/i, 'GPTBot (OpenAI)', 'ai', undefined],
	[/OAI-SearchBot/i, 'OpenAI search', 'ai', undefined],
	[/ChatGPT-User/i, 'ChatGPT (user asked)', 'ai', undefined],
	[/ClaudeBot|anthropic-ai/i, 'ClaudeBot (Anthropic)', 'ai', undefined],
	[/Claude-User/i, 'Claude (user asked)', 'ai', undefined],
	[/Claude-SearchBot/i, 'Claude search', 'ai', undefined],
	[/PerplexityBot/i, 'PerplexityBot', 'ai', undefined],
	[/Perplexity-User/i, 'Perplexity (user asked)', 'ai', undefined],
	[/Google-Extended/i, 'Google (AI training)', 'ai', undefined],
	[/CCBot/i, 'Common Crawl', 'ai', undefined],
	[/Bytespider/i, 'Bytespider (ByteDance)', 'ai', undefined],
	[/Amazonbot/i, 'Amazonbot', 'ai', undefined],
	[/meta-externalagent|Meta-ExternalFetcher|FacebookBot/i, 'Meta AI', 'ai', undefined],
	[/cohere-ai|cohere-training/i, 'Cohere', 'ai', undefined],
	[/MistralAI-User/i, 'Mistral (user asked)', 'ai', undefined],
	[/YouBot/i, 'You.com', 'ai', undefined],
	[/Diffbot/i, 'Diffbot', 'ai', undefined],
	[/ImagesiftBot/i, 'ImageSift', 'ai', undefined],
	[/Timpibot/i, 'Timpi', 'ai', undefined],
	[/AI2Bot/i, 'AI2', 'ai', undefined],
	// SEO tools
	[/AhrefsBot|AhrefsSiteAudit/i, 'Ahrefs', 'seo', undefined],
	[/SemrushBot|SiteAuditBot|SplitSignalBot/i, 'Semrush', 'seo', undefined],
	[/MJ12bot/i, 'Majestic', 'seo', undefined],
	[/DotBot|rogerbot/i, 'Moz', 'seo', undefined],
	[/Screaming Frog/i, 'Screaming Frog', 'seo', undefined],
	[/serpstatbot/i, 'Serpstat', 'seo', undefined],
	[/BLEXBot/i, 'BLEXBot', 'seo', undefined],
	[/DataForSeoBot/i, 'DataForSEO', 'seo', undefined],
	[/SEOkicks|seokicks/i, 'SEOkicks', 'seo', undefined],
	[/Barkrowler/i, 'Barkrowler', 'seo', undefined],
	[/Sitebulb/i, 'Sitebulb', 'seo', undefined],
	// Link previews
	[/facebookexternalhit|Facebot|facebookcatalog/i, 'Facebook preview', 'preview', undefined],
	[/WhatsApp/i, 'WhatsApp preview', 'preview', undefined],
	[/Twitterbot/i, 'X preview', 'preview', undefined],
	[/LinkedInBot/i, 'LinkedIn preview', 'preview', undefined],
	[/Slackbot|Slack-ImgProxy/i, 'Slack preview', 'preview', undefined],
	[/TelegramBot/i, 'Telegram preview', 'preview', undefined],
	[/Discordbot/i, 'Discord preview', 'preview', undefined],
	[/Pinterestbot/i, 'Pinterest', 'preview', undefined],
	[/redditbot/i, 'Reddit preview', 'preview', undefined],
	[/SkypeUriPreview/i, 'Skype preview', 'preview', undefined],
	// Not Teams, LINE, Snapchat, Pinterest or Viber by name: their in-app browsers carry it for real people too.
	[/Embedly|Iframely|vkShare/i, 'Link preview', 'preview', undefined],
	[/Google-PageRenderer|Google Web Preview/i, 'Google preview', 'preview', undefined],
	// Monitoring and speed tests
	[/Chrome-Lighthouse|Lighthouse|PageSpeed|PTST|GTmetrix/i, 'Speed test', 'monitor', undefined],
	[/UptimeRobot/i, 'UptimeRobot', 'monitor', undefined],
	[/Pingdom/i, 'Pingdom', 'monitor', undefined],
	[/StatusCake/i, 'StatusCake', 'monitor', undefined],
	[/Site24x7/i, 'Site24x7', 'monitor', undefined],
	[/BetterUptime|Better Stack/i, 'Better Stack', 'monitor', undefined],
	[/vercel-(screenshot|favicon)/i, 'Vercel', 'monitor', undefined],
	[/Checkly|Datadog|NewRelic|monitor/i, 'Monitor', 'monitor', undefined],
	// Scripts and automated browsers
	[/HeadlessChrome/i, 'Headless Chrome', 'automation', undefined],
	[/PhantomJS/i, 'PhantomJS', 'automation', undefined],
	[/Puppeteer|Playwright|Selenium|webdriver/i, 'Automated browser', 'automation', undefined],
	[/python-requests|python-urllib|aiohttp|httpx|Python\//i, 'Python script', 'automation', undefined],
	[/^curl\//i, 'curl', 'automation', undefined],
	[/^Wget/i, 'Wget', 'automation', undefined],
	[/axios|node-fetch|undici|got \(|^node$/i, 'Node.js script', 'automation', undefined],
	[/Go-http-client/i, 'Go script', 'automation', undefined],
	[/okhttp|Java\/|Apache-HttpClient/i, 'Java script', 'automation', undefined],
	[/Scrapy/i, 'Scrapy', 'automation', undefined],
	[/PostmanRuntime|insomnia/i, 'API client', 'automation', undefined],
	[/libwww-perl|PHP\/|GuzzleHttp/i, 'Script', 'automation', undefined],
	// Anything else that says what it is
	[/bot\b|bot\/|crawl|spider|slurp|scrap|archiver|ia_archiver|fetcher|preview/i, '', 'other', undefined],
];

/** "Some-Crawler/1.2" → "Some-Crawler", for bots without a rule. */
const nameFromAgent = (ua: string) => {
	const m = ua.match(/([A-Za-z][\w.-]*(?:bot|crawler|spider|fetcher|scraper|archiver)[\w.-]*)/i);
	return (m?.[1] || 'Unnamed bot').slice(0, 60);
};

export const botFromAgent = (ua = ''): { name: string; kind: BotKind; verify?: string } | null => {
	const s = String(ua).trim();
	if (!s) return { name: 'No browser name', kind: 'automation' };
	for (const [re, name, kind, verify] of AGENTS) if (re.test(s)) return { name: name || nameFromAgent(s), kind, ...(verify && { verify }) };
	// A name too short to be a browser's ("x", "test/1.0") — a script.
	if (s.length < 12 && !/Mozilla/i.test(s)) return { name: 'Script', kind: 'automation' };
	return null;
};

export const isBotAgent = (ua = '') => botFromAgent(ua) !== null;

/* ---------------------------------------------------------- networks */

/**
 * Cloud and hosting networks by ASN. Not VPN hosts (M247, Datacamp…) and not Cloudflare (WARP): people browse
 * through those.
 */
const CLOUD_ASNS: Record<number, string> = {
	15169: 'Google',
	396982: 'Google Cloud',
	19527: 'Google Cloud',
	36040: 'Google',
	32934: 'Meta',
	63293: 'Meta',
	8075: 'Microsoft Azure',
	8068: 'Microsoft Azure',
	16509: 'Amazon AWS',
	14618: 'Amazon AWS',
	8987: 'Amazon AWS',
	14061: 'DigitalOcean',
	62567: 'DigitalOcean',
	63949: 'Linode (Akamai)',
	20473: 'Vultr',
	24940: 'Hetzner',
	213230: 'Hetzner',
	16276: 'OVH',
	51167: 'Contabo',
	31898: 'Oracle Cloud',
	45102: 'Alibaba Cloud',
	37963: 'Alibaba Cloud',
	132203: 'Tencent Cloud',
	45090: 'Tencent Cloud',
	136907: 'Huawei Cloud',
	55990: 'Huawei Cloud',
	12876: 'Scaleway',
	60781: 'Leaseweb',
	28753: 'Leaseweb',
	16265: 'Leaseweb',
	207990: 'HostRoyale',
	8100: 'QuadraNet',
	36352: 'ColoCrossing',
	202422: 'G-Core',
	199524: 'G-Core',
	46606: 'Unified Layer',
	26496: 'GoDaddy',
	398324: 'Censys',
	398705: 'Censys',
	6939: 'Hurricane Electric',
	135377: 'UCloud',
};

/** VPN hosts: their names say hosting, but people browse through them. */
const VPN_ASNS = new Set([9009, 212238, 60068, 147049, 136787, 39351]);

const HOSTING_ORG = /\b(hosting|data ?cent(er|re)|dedicated|colocation|vps|server(s)? ltd|cloud computing)\b/i;

export const botFromNetwork = (place?: { asn?: number; org?: string; isp?: string } | null): { name: string; kind: 'cloud' } | null => {
	if (!place) return null;
	const byAsn = typeof place.asn === 'number' ? CLOUD_ASNS[place.asn] : undefined;
	if (byAsn) return { name: byAsn, kind: 'cloud' };
	const org = `${place.org || ''} ${place.isp || ''}`;
	if (typeof place.asn === 'number' && VPN_ASNS.has(place.asn)) return null;
	if (HOSTING_ORG.test(org) && !/cloudflare/i.test(org)) return { name: (place.org || place.isp || 'Data centre').slice(0, 60), kind: 'cloud' };
	return null;
};

/* ------------------------------------------------------ verification */

const VERIFY_TTL = 24 * 60 * 60 * 1000;
const verified = new Map<string, { ok: boolean; at: number }>();

const withTimeout = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

/** The address's reverse name ends in one of the engine's domains, and that name points back to the address. */
export const verifyCrawler = async (ip: string, engine: string): Promise<boolean | undefined> => {
	const endings = VERIFY[engine];
	if (!ip || !endings) return undefined;
	const key = `${engine}:${ip}`;
	const hit = verified.get(key);
	if (hit && Date.now() - hit.at < VERIFY_TTL) return hit.ok;
	let ok = false;
	try {
		const names = await withTimeout(dns.reverse(ip), 1500);
		const name = names.find(n => endings.some(e => n.toLowerCase().endsWith(e)));
		if (name) {
			const back = await withTimeout(dns.lookup(name, { all: true }), 1500);
			ok = back.some(a => a.address === ip);
		}
	} catch (e: any) {
		// No reverse name (ENOTFOUND) is a real "no"; a timeout isn't an answer — not cached.
		if (e?.message === 'timeout') return undefined;
	}
	if (verified.size >= 5000) verified.delete(verified.keys().next().value as string);
	verified.set(key, { ok, at: Date.now() });
	return ok;
};

/* ------------------------------------------------------------ verdict */

export const detectBot = async ({ ua, ip, place, webdriver }: { ua?: string; ip?: string; place?: any; webdriver?: any }): Promise<Bot | null> => {
	const agent = botFromAgent(ua);
	if (agent) {
		const ok = agent.verify && ip ? await verifyCrawler(ip, agent.verify) : undefined;
		return { name: agent.name, kind: agent.kind, by: 'agent', ...(typeof ok === 'boolean' && { verified: ok }) };
	}
	if (webdriver === true || webdriver === 1 || webdriver === '1') return { name: 'Automated browser', kind: 'automation', by: 'browser' };
	const net = botFromNetwork(place);
	if (net) return { ...net, by: 'network' };
	return null;
};

export const BOT_KIND_LABELS: Record<BotKind, string> = {
	search: 'Search engines',
	ai: 'AI crawlers',
	seo: 'SEO tools',
	preview: 'Link previews',
	monitor: 'Monitors & speed tests',
	automation: 'Scripts & automated browsers',
	cloud: 'Cloud servers',
	other: 'Other bots',
};
