// Bots in website analytics (docs/multi-tenancy WO-61): told apart by their browser name, by navigator.webdriver
// and by a cloud network; a search engine's name checked against its address (reverse DNS); kept out of every
// report but the Bots ones; crawls the mint-edge Worker reports and robots.txt / sitemap.xml / link-preview heads
// logged for bots only. Stands alone. Needs the internet: ipwho.is (where an address is) and DNS (Googlebot's).
import { call, ok, done, ROOT } from './lib.mjs';

const stamp = Date.now();
const P = (pid, path = '') => `/tenant/api/p/${pid}${path}`;
let r = await call('POST', '/tenant/api/auth/register', { name: 'Bea Bots', email: `bea${stamp}@example.com`, password: 'tenant-pass-123', organization: `Bea ${stamp}`, country: 'BD' });
const T = r.body.token;
r = await call('POST', '/tenant/api/projects', { name: 'Bots site', type: 'website', domains: ['bots.example.com'] }, T);
const site = r.body;
ok('a tenant and a website project', !!(T && site?._id), `${r.status} ${r.body?.message}`);
const key = (await call('GET', P(site._id, '/project-key'), null, T)).body?.apiKey;
const url = path => `${ROOT}/public/api${path}${path.includes('?') ? '&' : '?'}apiKey=${key}`;
const pub = (path, init = {}) => fetch(url(path), init).then(async x => ({ status: x.status, body: await x.json().catch(() => null), text: '' }));
const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const track = (body, { ip, ua = chrome } = {}) =>
	pub('/track', { method: 'POST', headers: { 'content-type': 'text/plain', origin: 'https://bots.example.com', 'user-agent': ua, ...(ip && { 'x-forwarded-for': ip }) }, body: JSON.stringify(body) });
const view = (vid, path = '/', extra = {}) => ({ visitorId: vid, sessionId: `s-${vid}`, ...extra, events: [{ type: 'pageview', eventId: `e-${vid}-${path}`, entry: true, path }] });

// A person (a home address in Bangladesh), and four kinds of bot.
r = await track(view('person', '/'), { ip: '103.4.145.10' });
ok('a person recorded', r.body?.recorded === 1, JSON.stringify(r.body));
await track({ visitorId: 'person', sessionId: 's-person', events: [{ type: 'pageview', eventId: 'e-p2', path: '/pricing' }] }, { ip: '103.4.145.10' });
const googlebot = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
r = await track(view('g-real', '/'), { ip: '66.249.66.1', ua: googlebot });
ok('Googlebot from Google’s address recorded', r.body?.recorded === 1, JSON.stringify(r.body));
await track(view('g-fake', '/admin'), { ip: '103.4.145.11', ua: googlebot });
await track(view('gpt', '/blog'), { ip: '103.4.145.12', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)' });
await track(view('wd', '/', { webdriver: 1 }), { ip: '103.4.145.13' });
await track(view('aws', '/'), { ip: '3.5.140.2' }); // Amazon AWS, an ordinary Chrome name

const visitor = async id => (await call('GET', P(site._id, `/analytics/visitors/${id}`), null, T)).body?.visitor;
let v = await visitor('person');
ok('the person: no bot', v && !v.bot, JSON.stringify(v?.bot));
v = await visitor('g-real');
ok('real Googlebot: search engine, verified by reverse DNS', v?.bot?.name === 'Googlebot' && v.bot.kind === 'search' && v.bot.verified === true, JSON.stringify(v?.bot));
v = await visitor('g-fake');
ok('a “Googlebot” from elsewhere: not verified', v?.bot?.name === 'Googlebot' && v.bot.verified === false, JSON.stringify(v?.bot));
v = await visitor('gpt');
ok('GPTBot: AI crawler', v?.bot?.kind === 'ai' && /GPTBot/.test(v.bot.name), JSON.stringify(v?.bot));
v = await visitor('wd');
ok('navigator.webdriver: automated browser', v?.bot?.kind === 'automation' && v.bot.name === 'Automated browser', JSON.stringify(v?.bot));
v = await visitor('aws');
ok('Chrome from AWS: cloud server', v?.bot?.kind === 'cloud' && v.bot.name === 'Amazon AWS', JSON.stringify(v?.bot));

// The reports count the person only.
r = await call('GET', P(site._id, '/analytics/summary'), null, T);
ok('summary: people only, bots counted apart', r.body?.current?.pageviews === 2 && r.body.current.visitors === 1 && r.body.bots === 5, JSON.stringify({ c: r.body?.current, bots: r.body?.bots }));
r = await call('GET', P(site._id, '/analytics/timeseries'), null, T);
ok('timeseries: people only', r.body?.days?.at(-1)?.pageviews === 2, JSON.stringify(r.body?.days?.at(-1)));
r = await call('GET', P(site._id, '/analytics/top?dim=paths'), null, T);
ok('top pages: no /admin or /blog (bots’ pages)', !r.body?.rows?.some(x => ['/admin', '/blog'].includes(x.value)), JSON.stringify(r.body?.rows));
r = await call('GET', P(site._id, '/analytics/visitors'), null, T);
ok('Visitors: the person only', r.body?.total === 1 && r.body.rows[0].visitorId === 'person', JSON.stringify(r.body?.rows?.map(x => x.visitorId)));
r = await call('GET', P(site._id, '/analytics/live'), null, T);
ok('Live: the person only', r.body?.now === 1, JSON.stringify(r.body?.visitors?.map(x => x.visitorId)));

// Crawls the server sees: the mint-edge Worker, robots.txt, sitemap.xml, link-preview heads.
const crawl = (body, headers) => pub('/track/crawl', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
r = await crawl({ path: '/about', status: 200 }, { 'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' });
ok('crawl without the Worker’s header: refused', r.status === 403, `${r.status}`);
r = await crawl({ path: '/about', status: 200 }, { 'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)', 'x-mint-edge': '1.0.3', 'x-mint-visitor-ip': '157.55.39.1' });
ok('Bingbot through the Worker: recorded', r.status === 200 && r.body?.recorded === 1, JSON.stringify(r.body));
r = await crawl({ path: '/', status: 200 }, { 'user-agent': chrome, 'x-mint-edge': '1.0.3', 'x-mint-visitor-ip': '103.4.145.10' });
ok('a person through the Worker: not recorded here', r.body?.recorded === 0, JSON.stringify(r.body));
r = await fetch(url('/site/robots.txt'), { headers: { 'user-agent': 'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)' } });
ok('robots.txt served to ClaudeBot', r.status === 200, `${r.status}`);
await fetch(url('/site/robots.txt'), { headers: { 'user-agent': chrome } });
await fetch(url('/site/sitemap.xml'), { headers: { 'user-agent': 'facebookexternalhit/1.1' } });
await fetch(url('/site/head?path=/about&format=page'), { headers: { 'user-agent': 'WhatsApp/2.23.20.0' } });
await new Promise(res => setTimeout(res, 700)); // those are logged after the answer

r = await call('GET', P(site._id, '/analytics/bots'), null, T);
const b = r.body;
const named = n => b?.list?.find(x => x.name === n);
ok('bots: 9 hits, the person’s 2 page views beside them', r.status === 200 && b.hits === 9 && b.people === 2, JSON.stringify({ hits: b?.hits, people: b?.people, list: b?.list?.map(x => [x.name, x.hits]) }));
ok('share of traffic', b?.share === Math.round((9 / 11) * 1000) / 10, b?.share);
ok('kinds: search, ai, automation, cloud, preview', ['search', 'ai', 'automation', 'cloud', 'preview'].every(k => b?.kinds?.some(x => x.kind === k)), JSON.stringify(b?.kinds));
ok('Googlebot: 2 hits, 1 verified, 1 not', named('Googlebot')?.hits === 2 && named('Googlebot').verified === 1 && named('Googlebot').unverified === 1, JSON.stringify(named('Googlebot')));
ok('Bingbot via the Worker', named('Bingbot')?.via?.includes('edge'), JSON.stringify(named('Bingbot')));
ok('ClaudeBot via robots.txt (the person’s fetch not logged)', named('ClaudeBot (Anthropic)')?.via?.includes('robots') && named('ClaudeBot (Anthropic)').hits === 1, JSON.stringify(named('ClaudeBot (Anthropic)')));
ok('Facebook preview via sitemap, WhatsApp via head', named('Facebook preview')?.via?.includes('sitemap') && named('WhatsApp preview')?.via?.includes('head'), JSON.stringify(b?.list?.map(x => [x.name, x.via])));
ok('indexing: pages search engines crawled (not the fake Googlebot’s /admin)', b?.indexed?.some(x => x.path === '/' && x.bots.includes('Googlebot')) && b.indexed.some(x => x.path === '/about') && !b.indexed.some(x => x.path === '/admin'), JSON.stringify(b?.indexed));
ok('per day, by kind', b?.days?.at(-1)?.hits === 9 && b.days.at(-1).search === 3, JSON.stringify(b?.days?.at(-1)));

r = await call('GET', P(site._id, '/analytics/bots/hits?kind=search'), null, T);
ok('hits by kind: search (3)', r.body?.total === 3 && r.body.rows.every(x => x.bot.kind === 'search'), JSON.stringify(r.body?.rows?.map(x => x.bot)));
r = await call('GET', P(site._id, `/analytics/bots/hits?bot=${encodeURIComponent('Amazon AWS')}`), null, T);
ok('hits by bot, with the network', r.body?.total === 1 && /amazon/i.test(r.body.rows[0].isp || r.body.rows[0].org || ''), JSON.stringify(r.body?.rows?.[0]));
r = await call('GET', P(site._id, '/analytics/bots'), null, (await call('POST', '/tenant/api/auth/register', { name: 'Other', email: `oth${stamp}@example.com`, password: 'tenant-pass-123', organization: `Oth ${stamp}`, country: 'BD' })).body.token);
ok('another organization can’t read them', r.status === 404, `${r.status}`);

done();
