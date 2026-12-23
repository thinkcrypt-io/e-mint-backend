// The web reader's pure parts (docs/web-extraction WX-01): page text, addresses, robots.txt, the private-network guard.
// Usage: npm run build && node test/fixtures/web-extraction/check-page.mjs   (DIST=<folder> for another build)
import path from 'path';
import { pathToFileURL } from 'url';
const dist = path.resolve(process.env.DIST || 'dist');
const load = f => import(pathToFileURL(path.join(dist, 'library/functions/webExtract', f)).href);
const { readPage, plain } = await load('page.js');
const { Site, startUrl } = await load('urls.js');
const { parseRobots, allowed } = await load('robots.js');
const { get, isPrivate } = await load('fetch.js');
const { ownBlocks } = await load('audit.js');

let bad = 0;
const ok = (name, pass, got) => {
	if (!pass) bad += 1;
	console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : ` → ${JSON.stringify(got)?.slice(0, 600)}`}`);
};
const site = new Site('https://www.shop.test');
const read = (body, head = '') => readPage(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, 'https://www.shop.test/a/b', site);
const texts = r => r.blocks.map(b => `${b.type}|${plain(b)}`);
const has = (r, s) => texts(r).includes(s);

let r = await read('<header><a href="/">Home</a> Menu</header><nav>Nav</nav><main><header><h1>Our <em>tea</em></h1></header><p>Fresh&nbsp;leaves.<br>Picked daily.</p></main><footer>Foot</footer>');
ok('menus, header and footer left out, a header inside main kept', JSON.stringify(texts(r)) === JSON.stringify(['heading|Our tea', 'paragraph|Fresh leaves.', 'paragraph|Picked daily.']), texts(r));
ok('H1 found', r.h1[0] === 'Our tea', r.h1);
r = await read('<div><span>Price</span><span>৳500</span></div><h2><span>H</span><span>e</span><span>l</span><span>l</span><span>o</span></h2><p>W<b>el</b>come</p>');
ok('neighbouring spans spaced, split letters joined, bold inside a word', has(r, 'paragraph|Price ৳500') && has(r, 'heading|Hello') && has(r, 'paragraph|Welcome'), texts(r));
r = await read('<p>BDT 75,000<span>to 1,00,000</span> once</p><p><span>W</span>elcome</p><p><span>Size</span>10</p><div>From<small>BDT</small>5</div>');
ok('styled apart, read apart; a drop cap isn’t', has(r, 'paragraph|BDT 75,000 to 1,00,000 once') && has(r, 'paragraph|Welcome') && has(r, 'paragraph|Size 10') && has(r, 'paragraph|From BDT 5'), texts(r));
r = await read('<h3><button aria-expanded="false">Do you deliver?</button></h3><div hidden role="region">Yes, everywhere.</div><details><summary>Refunds?</summary>Within 7 days.</details><button aria-controls="x">How long does it take?</button><div style="display:none">Two days.</div><button>Buy</button>');
ok('accordions: titles are headings, closed text kept, plain buttons dropped', JSON.stringify(texts(r)) === JSON.stringify(['heading|Do you deliver?', 'paragraph|Yes, everywhere.', 'heading|Refunds?', 'paragraph|Within 7 days.', 'heading|How long does it take?', 'paragraph|Two days.']), texts(r));
r = await read('<ul><li>One</li><li>Two <ul><li>Two a</li></ul></li></ul><ul><li><h3>Card</h3><p>Text</p></li></ul><ol><li><p>First</p></li></ol>');
ok('lists, nested lists, cards in a list', has(r, 'list|One\nTwo\nTwo a') && has(r, 'heading|Card') && has(r, 'paragraph|Text') && r.blocks.at(-1).ordered, texts(r));
r = await read('<table><caption>Fees</caption><tr><th>Size</th><th>Price</th></tr><tr><td>S</td><td>10</td></tr><tr><td>M</td><td>12</td></tr></table><table><tr><td><h2>Laid out</h2><p>By a table</p></td></tr></table><dl><dt>Weight:</dt><dd>2 kg</dd></dl>');
const li = await read('<ul><li><time>14:02</time><code>check()</code><span>Sofa, 4 left</span><span>done</span></li><li>Plain <b>bold</b>ly said<div>Block</div></li></ul>');
ok('parts of a list item are spaced', has(li, 'list|14:02 check() Sofa, 4 left done\nPlain boldly said Block'), texts(li));
const t = r.blocks.find(b => b.type === 'table');
ok('table with caption and header', t?.caption === 'Fees' && t.header.join() === 'Size,Price' && t.rows.length === 2, r.blocks);
ok('layout table read as page, dl as pairs', has(r, 'heading|Laid out') && has(r, 'kv|Weight: 2 kg'), texts(r));
r = await read('<form><p>In an ASP.NET form</p><input value="x"><select><option>Dhaka</option></select></form><div class="cookie-banner"><p>We use cookies</p></div><article class="cookie-recipes"><p>Bake the cookies</p></article><div aria-hidden="true">copy</div>');
ok('form text kept, controls, cookie banner and hidden copies dropped', JSON.stringify(texts(r)) === JSON.stringify(['paragraph|In an ASP.NET form', 'paragraph|Bake the cookies']), texts(r));
r = await read('<p>Write to <a href="mailto:hi@shop.test?subject=x">us</a> or call <a href="tel:+880 1711-000000">us</a>. <a href="/files/list.pdf">Price list</a> <a href="/about">About</a> sam@gmail.com sales@shop.test</p><a href="https://facebook.com/shop">fb</a><a href="https://www.facebook.com/sharer.php?u=x">share</a>');
ok('email, phone and social found; someone else’s written email isn’t', r.emails.join() === 'hi@shop.test,sales@shop.test' && r.phones[0] === '+880 1711-000000' && r.social.join() === 'https://facebook.com/shop', [r.emails, r.phones, r.social]);
ok('a file link keeps its address, a page link doesn’t', plain(r.blocks[0]).includes('Price list (https://www.shop.test/files/list.pdf)') && !plain(r.blocks[0]).includes('/about'), texts(r));
r = await read('<div id="root"></div>', '<title>App</title><script src="/a.js"></script>');
const named = await read('<p>See <a href="/fix"><b>Repairs</b><span>All devices</span></a></p>');
ok('a link’s name is spaced', named.links[0]?.text === 'Repairs All devices', named.links);
ok('needs JavaScript', r.needsJs && r.title === 'App', r);
r = await read('<main><p>Short page, eight words of real text here.</p><p>And a few more words to be sure.</p></main><script src="/_next/static/a.js"></script>');
ok('a short page isn’t one', !r.needsJs, r.words);
r = await read(`<h1>Mug</h1><p>A mug. 12 reviews</p><img src="/m.jpg"><img src="/n.jpg" alt=""><img src="/o.jpg" alt="Blue mug"><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Mug","brand":{"name":"Clay"},"offers":{"price":"450","priceCurrency":"BDT","availability":"https://schema.org/InStock"}},{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Is it safe?","acceptedAnswer":{"text":"<p>Yes, dishwasher too.</p>"}}]}]}</script><script type="application/ld+json">{broken</script>`);
ok('structured data only adds what the text doesn’t say', has(r, 'kv|Brand: Clay\nPrice: 450 BDT\nAvailability: In Stock') && has(r, 'paragraph|Yes, dishwasher too.'), texts(r));
ok('only a missing alt counts', r.noAlt === 1 && r.images.length === 3, [r.noAlt, r.images]);
r = await read('<p>x</p>', '<meta name="robots" content="noindex, nofollow"><link rel="canonical" href="/a"><meta name="description" content="A &amp; B"><meta property="og:site_name" content="Shop">');
ok('head tags', r.noindex && r.nofollow && r.canonical === 'https://www.shop.test/a' && r.description === 'A & B' && r.siteName === 'Shop', r);
r = await read(`${'<div>'.repeat(1500)}<p>Deep</p>`);
ok('very deep HTML', has(r, 'paragraph|Deep'), texts(r));

const key = (u, from = 'https://www.shop.test/a/') => site.link(u, from);
ok('one page, many spellings', new Set(['/tea', 'http://shop.test/tea/', '/tea?utm_source=x', '//www.shop.test/tea#top', '/tea?fbclid=1'].map(u => key(u)?.key)).size === 1);
ok('parameters in any order', key('/s?b=2&a=1').key === key('/s?a=1&b=2').key && key('/s?page=2').key !== key('/s').key);
ok('Bangla addresses', key('/চা').key === key('/%E0%A6%9A%E0%A6%BE').key);
ok('not pages', ['/logout', '/x?add-to-cart=5', '/a.jpg', 'https://other.test/', 'mailto:a@b.c', 'javascript:void(0)', '/wp-admin/x', '/cart', '/a/b/a/b/a/b/a/b', 'http://u:p@shop.test/'].every(u => key(u) === null));
ok('pages all the same', ['/blog/how-to-remove-stains', '/add-to-cart-tips', '/api/docs', '/v1.2', '/index.php?id=4'].every(u => key(u)?.kind === 'page'));
ok('files from anywhere', key('https://cdn.test/a.PDF')?.kind === 'file' && key('/p.xlsx')?.kind === 'file');
ok('what people type', startUrl('example.com') === 'https://example.com/' && startUrl(' http://a.co/x#y ') === 'http://a.co/x' && [null, '', 'hello', 'ftp://a.co', 'a b.co', 'file:///etc/passwd', 'https://u:p@a.co'].every(u => startUrl(u) === null));

const rb = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\nCrawl-delay: 2\n\nUser-agent: GPTBot\nDisallow: /\nSitemap: https://x/s.xml');
ok('robots.txt', !allowed(rb, 'https://x/private/a') && allowed(rb, 'https://x/private/open/1') && !allowed(rb, 'https://x/a.pdf') && allowed(rb, 'https://x/a.pdf?x') && allowed(rb, 'https://x/') && rb.delay === 2 && rb.sitemaps.length === 1, rb);
ok('robots.txt naming us', !allowed(parseRobots('User-agent: a\nUser-agent: MintWebReader\nDisallow: /\n\nUser-agent: *\nAllow: /'), 'https://x/'));

ok('private addresses', ['127.0.0.1', '10.1.1.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0.0.0.0'].every(isPrivate) && !['8.8.8.8', '1.1.1.1', '2606:4700::1111', '172.32.0.1'].some(isPrivate));
for (const u of ['http://127.0.0.1:1/', 'http://localhost:1/', 'http://[::1]:1/', 'http://2130706433/', 'http://[::ffff:7f00:1]/']) {
	const x = await get(u);
	ok(`refuses ${u}`, !x.ok && x.code === 'EPRIVATE', x);
}

const B = (type, text, level) => (type === 'h' ? { type: 'heading', level, text } : { type: 'paragraph', text });
// Real pages: a button spelled in boxes, a slider's arrows, lists that a script brings later.
r = await read('<main><h1>Team</h1><a href="/donate"><div><p>D</p><p>O</p><p>N</p><p>A</p><p>T</p><p>E</p></div></a><p>1</p><p>2</p><p>3</p><a class="carousel-control-prev" role="button" href="#x"><span class="visually-hidden">Previous</span></a><a href="#x" role="button">Next</a><a href="/next">Next steps for you</a><p>Loading newsletters...</p><p>Loading and unloading is included.</p></main>');
ok('letters in boxes are one word, numbers aren’t', has(r, 'paragraph|DONATE') && has(r, 'paragraph|1') && has(r, 'paragraph|3'), texts(r));
ok('slider arrows dropped, real links kept', !JSON.stringify(texts(r)).includes('Previous') && has(r, 'paragraph|Next steps for you'), texts(r));
ok('“Loading…” dropped and noticed, a sentence about loading kept', r.loading && !JSON.stringify(texts(r)).includes('newsletters') && has(r, 'paragraph|Loading and unloading is included.'), texts(r));
const o = ownBlocks([B('h', 'A', 1), B('p', 'a'), B('h', 'Ship', 2), B('p', 's'), B('h', 'Lone', 2), B('h', 'B', 2), B('p', 'b')], new Set([3]));
ok('a heading goes with its shared text', o.own.map(b => b.text).join() === 'A,a,Lone,B,b', o);

console.log(bad ? `\n${bad} FAILED` : '\nALL PASS');
process.exit(bad ? 1 : 0);
