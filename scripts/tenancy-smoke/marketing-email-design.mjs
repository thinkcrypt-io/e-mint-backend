// Emails from designs (docs/marketing/EMAIL_SMS.md ES-11): what a design may hold, the HTML and plain text it becomes,
// one person's copy, the checks — run on the built files in dist/ — then POST /email/preview on the server.
// The backend needs SMS_STUB_URL and the SMS stub (to turn Marketing on). Nothing is sent.
import fs from 'fs';
import mongoose from 'mongoose';
import { parseDocument } from 'htmlparser2';
import { call, ok as say, done } from './lib.mjs';
const ok = (what, fine, why = '') => say(what, fine, fine ? '' : why);
const at = f => import(new URL(`../../dist/library/functions/marketing/email/${f}.js`, import.meta.url).href);
const { checkDoc, BLOCKS } = await at('validate');
const { renderEmail, personalize } = await at('render');
const { checkEmail } = await at('checks');
const { cleanWords, cleanLink, cleanImage, toText } = await at('clean');
const { drawEmail, contrast } = await at('draw');
const { startersFor } = await at('starters');

const brand = { name: 'Tea & Co', address: '1 Road,\nDhaka', website: 'https://teaco.example/', logo: 'https://img.example/logo.png', logoHeight: 40, header: '#111827', headerText: '#ffffff', page: '#f4f4f5', card: '#ffffff', text: '#4b5563', heading: '#111827', link: '#0f766e', button: '#0f766e', buttonText: '#ffffff', font: 'sans', radius: 8 };
let n = 0;
const b = (type, o = {}) => ({ id: `b${++n}`, type, ...o });
const row = (blocks, o = {}) => ({ id: `r${++n}`, layout: '1', columns: [{ blocks }], ...o });
const docOf = (...rows) => checkDoc({ version: 1, settings: {}, rows });
const draw = (blocks, o = {}) => renderEmail(docOf(row(blocks)), { ...brand, ...o.brand }, o);
const fails = input => { try { checkDoc(input); return ''; } catch (e) { return e.status === 400 ? e.message : `CRASH ${e.stack}`; } };
/** Every tag closed, in order, Outlook's comments opened up too. */
const VOID = new Set(['meta', 'img', 'br', 'hr', 'o:allowpng']);
const balanced = html => {
	const open = [];
	for (const m of html.replace(/<!--\[if[^\]]*\]>(<!-->)?|(<!--)?<!\[endif\]-->|<!doctype[^>]*>/gi, '').matchAll(/<(\/?)([a-z][\w:]*)\b[^>]*?(\/?)>/gi)) {
		const tag = m[2].toLowerCase();
		if (VOID.has(tag) || m[3]) continue;
		if (!m[1]) open.push(tag);
		else if (open.pop() !== tag) return `</${tag}> at ${m.index}`;
	}
	return open.length ? `<${open.pop()}> left open` : '';
};

/* what words, links and pictures may hold */
const w = cleanWords('<p onclick="x()">Hi <b>you</b><script>alert(1)</script><a href="javascript:alert(1)">bad</a> <a href="shop.example/tea?a=1&b=2" onmouseover="x">tea</a></p><style>p{}</style><iframe src="x">no</iframe><img src=x onerror=alert(1)>');
ok('words: anything that runs is gone, the rest stays', w === '<p>Hi <strong>you</strong>bad <a href="https://shop.example/tea?a=1&amp;b=2">tea</a></p>', w);
ok('words: can’t close the table they’re in', cleanWords('a</td></tr></table><h1>x</h1>') === '<p>a</p><p>x</p>', cleanWords('a</td></tr></table><h1>x</h1>'));
ok('words: typed text becomes paragraphs', cleanWords('One\ntwo\n\nThree < 4 & 5') === '<p>One<br>two</p><p>Three &lt; 4 &amp; 5</p>', cleanWords('One\ntwo\n\nThree < 4 & 5'));
ok('words: an editor’s <li><p> is a plain item', cleanWords('<ul><li><p>a</p><p>b</p></li></ul>') === '<ul><li>a<br>b</li></ul>', cleanWords('<ul><li><p>a</p><p>b</p></li></ul>'));
ok('words: a colour stays, other styling goes', cleanWords('<p><span style="color: rgb(255, 0, 0); position:fixed">r</span></p>') === '<p><span style="color:#ff0000">r</span></p>');
ok('words: entities can’t smuggle a tag', !/<script/.test(cleanWords('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')));
let t = Date.now();
cleanWords('<b>'.repeat(6000));
fails({ rows: [row([b('text', { html: '{{' + ' '.repeat(19000) })])] });
draw([b('text', { html: '{{'.repeat(9000) + ' '.repeat(1000) })]);
ok('hostile input is quick', Date.now() - t < 1500, `${Date.now() - t} ms`);
const links = [['https://a.example/x', true], ['a.example', true], ['mailto:me@a.example', true], ['tel:+8801712345678', true], ['javascript:alert(1)', false], ['JaVaScRiPt:alert(1)', false], ['data:text/html,x', false], ['//a.example', false], ['https://a.example/?n={{name}}', false], ['https://user:pw@a.example', false], ['http://localhost/x', false], ['a b.example', false], ['', false]];
ok('links: web, email and phone only', links.every(([v, good]) => !!cleanLink(v) === good), links.filter(([v, good]) => !!cleanLink(v) !== good).join());
ok('pictures: https only', cleanImage('https://a.example/x.jpg') && !cleanImage('http://a.example/x.jpg') && !cleanImage('data:image/png;base64,AAAA') && !cleanImage('a.example/x.jpg'));

/* the design */
ok('a draft may be unfinished', !fails({ rows: [row([b('button'), b('image'), b('text'), b('video'), b('gallery'), b('products'), b('coupon'), b('social'), b('header'), b('footer'), b('space')])] }));
const same = b('text', { html: 'x' });
const no = [
	['not an object', null, /no design/],
	['no rows', {}, /list of rows/],
	['a newer version', { version: 2, rows: [] }, /newer version/],
	['an unknown block', { rows: [row([b('canvas')])] }, /no “canvas” block/],
	['a block named after an object’s own', { rows: [row([b('constructor')])] }, /no “constructor” block/],
	['an unknown setting', { rows: [row([b('text', { onclick: 'x' })])] }, /isn’t a setting/],
	['the same id twice', { rows: [row([same, same])] }, /used twice/],
	['a layout with a column missing', { rows: [{ ...row([]), layout: '1-1' }] }, /needs 2 columns/],
	['a colour in words', { rows: [row([b('heading', { text: 'x', color: 'red' })])] }, /colour/],
	['a colour that breaks out', { settings: { page: '#fff;"><script>' }, rows: [] }, /colour/],
	['a link that runs', { rows: [row([b('button', { label: 'x', href: 'javascript:alert(1)' })])] }, /https:/],
	['a person’s details in a link', { rows: [row([b('button', { label: 'x', href: 'https://a.example/{{email}}' })])] }, /person’s details/],
	['two footers', { rows: [row([b('footer'), b('footer')])] }, /one footer/],
	['too many rows', { rows: Array.from({ length: 81 }, () => row([])) }, /80 rows/],
	['too much text', { rows: [row([b('text', { html: 'x'.repeat(20001) })])] }, /20000/],
	['a picture stored inside', { rows: [row([b('image', { src: 'data:image/png;base64,AA' })])] }, /https:/],
	['a bad product', { rows: [row([b('products', { items: [{ title: 'a' }, { title: 'b', href: 'nope' }] })])] }, /Number 2/],
	['a font we don’t have', { settings: { font: 'Papyrus' }, rows: [] }, /one of/],
];
for (const [what, input, why] of no) { const m = fails(input); ok(`refused: ${what}`, why.test(m), m); }
let err;
try { checkDoc({ rows: [row([b('nope')]), { ...row([]), layout: '1-1', columns: [{ blocks: [] }, { blocks: [b('heading', { level: 9 })] }] }] }); } catch (e) { err = e; }
ok('every problem is listed with its place', err?.extra?.issues.length === 2 && err.extra.issues[1].path === 'row 2, column 2, block 1', JSON.stringify(err?.extra));

/* each block, as HTML and as text */
const pic = 'https://img.example/a.jpg';
const all = {
	header: [{ title: 'December <offers>' }, 'December &lt;offers&gt;', 'December <offers>'],
	heading: [{ text: 'New teas & cakes', level: 1 }, 'New teas &amp; cakes', 'New teas & cakes'],
	text: [{ html: '<p>See <a href="https://teaco.example/new">what’s new</a></p>' }, 'href="https://teaco.example/new"', 'what’s new (https://teaco.example/new)'],
	image: [{ src: pic, alt: 'A "red" cup', href: 'https://teaco.example/cup' }, 'alt="A &quot;red&quot; cup"', 'A "red" cup: https://teaco.example/cup'],
	button: [{ label: 'Order now', href: 'https://teaco.example/o?a=1&b=2' }, 'href="https://teaco.example/o?a=1&amp;b=2"', 'Order now: https://teaco.example/o?a=1&b=2'],
	divider: [{ thickness: 2 }, 'border-top:2px solid', '-----'],
	space: [{ height: 40 }, 'height:40px', ''],
	video: [{ href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, 'img.youtube.com/vi/dQw4w9WgXcQ', 'Watch the video: https://www.youtube.com'],
	gallery: [{ images: [{ src: pic, alt: 'one' }, { src: pic, alt: 'two' }, { src: pic, alt: 'three', href: 'https://teaco.example/3' }], columns: 2 }, 'alt="three"', 'three: https://teaco.example/3'],
	quote: [{ text: 'Best tea', by: 'Rahim' }, 'Best tea', '“Best tea”\n— Rahim'],
	social: [{ links: [{ name: 'Facebook', url: 'facebook.com/teaco' }] }, 'href="https://facebook.com/teaco"', 'Facebook: https://facebook.com/teaco'],
	products: [{ items: [{ title: 'Green tea', price: '৳350', was: '৳420', image: pic, href: 'https://teaco.example/green' }, { title: 'Milk tea' }], button: 'Buy' }, 'line-through', 'Green tea, ৳350 (was ৳420)\nhttps://teaco.example/green'],
	coupon: [{ code: 'TEA20', text: '20% off' }, 'TEA20', '20% off\nTEA20'],
	points: [{ items: [{ icon: '🚚', title: 'Quick & easy', text: 'In a day' }, { title: 'Fresh' }], numbers: true }, 'Quick &amp; easy', '1. Quick & easy\n  In a day\n2. Fresh'],
	table: [{ rows: [['Tea', 'Price'], ['Green', '৳350'], ['', '']], head: true, ends: true }, 'text-align:right', 'Tea | Price\nGreen | ৳350'],
	menu: [{ links: [{ label: 'Shop', href: 'teaco.example/shop' }, { label: 'No link yet' }] }, 'href="https://teaco.example/shop"', 'Shop: https://teaco.example/shop'],
	countdown: [{ until: '2028-01-31T18:00:00+06:00', text: 'Ends soon' }, '/left/1832932800-', 'Ends soon'],
	footer: [{ html: 'Open 9 to 9', unsubscribe: 'Stop these emails' }, 'Stop these emails</a>', 'Stop these emails: %%unsubscribe%%'],
};
ok('every block has a test here', Object.keys(BLOCKS).sort().join() === Object.keys(all).sort().join());
for (const [type, [o, html, text]] of Object.entries(all)) {
	const r = draw([b(type, o)]);
	ok(`${type}: drawn, closed and in the text`, r.html.includes(html) && !balanced(r.html) && r.text.includes(text), balanced(r.html) || r.text);
}
const everything = Object.entries(all).map(([type, [o]]) => b(type, o));
const inEvery = layouts => renderEmail(docOf(...layouts.map(layout => ({ id: `r${++n}`, layout, columns: layout.split('-').map(() => ({ blocks: everything.filter(x => x.type !== 'footer').map(x => ({ ...x, id: `b${++n}` })) })) }))), brand);
const wide = { html: [renderEmail(docOf(row(everything)), brand), inEvery(['1-1', '1-2', '2-1']), inEvery(['1-1-1', '1-3']), inEvery(['1-1-1-1', '3-1'])].map(x => (balanced(x.html) ? `<b>${balanced(x.html)}` : x.html)).join('') };
ok('every block in every layout is closed properly', !balanced(wide.html), balanced(wide.html));
ok('…and no space or line is lost between a tag’s attributes', !/"[a-z-]+=/.test(wide.html.replace(/<[^>]*>/g, m => m.replace(/="[^"]*"/g, '="" '))));

/* always in it */
const plain = draw([b('text', { html: 'Hi' })]);
ok('no footer: the business, its address and unsubscribe are added', plain.html.includes('Tea &amp; Co</strong>') && plain.html.includes('1 Road,<br>Dhaka') && plain.html.includes('href="%%unsubscribe%%"') && plain.text.includes('Unsubscribe: %%unsubscribe%%') && plain.text.includes('1 Road,\nDhaka'));
ok('a footer of their own still has all three', (() => { const h = draw([b('footer', { why: 'আপনি আমাদের ক্রেতা।', unsubscribe: 'বন্ধ করুন' })]).html; return h.split('%%unsubscribe%%').length === 2 && h.includes('1 Road') && h.includes('বন্ধ করুন') && h.includes('lang="bn"'); })());
ok('the preview line is hidden, and the subject is the title', (() => { const h = draw([b('text', { html: 'Hi' })], { subject: 'A <b> sale', preview: 'Only today' }).html; return h.includes('<title>A &lt;b&gt; sale</title>') && /display:none[^>]*>Only today/.test(h); })());
ok('columns stack on a phone, and Outlook gets a table', (() => { const h = renderEmail(docOf({ id: 'x', layout: '1-2', columns: [{ blocks: [b('heading', { text: 'a' })] }, { blocks: [b('heading', { text: 'b' })] }] }), brand).html; return h.includes('.c33{width:33.33%!important') && h.includes('.c67{') && h.includes('width="189"') && h.includes('width="378"'); })());
ok('the brand fills what a design leaves out', plain.html.includes('#f4f4f5') && draw([b('button', { label: 'x', href: 'a.example' })]).html.includes('bgcolor="#0f766e"') && draw([b('button', { label: 'x', href: 'a.example', background: '#abc' })]).html.includes('bgcolor="#aabbcc"'));

ok('an English email with a ৳ price is still English', draw([b('products', all.products[0])]).html.includes('lang="en"'));

/* one person's copy */
const letter = draw([b('text', { html: 'Hi {{firstName|there}}, <a href="https://teaco.example/a">a</a> <a href="https://teaco.example/ab">b</a> <a href="mailto:x@teaco.example">m</a>' }), b('button', { label: 'For {{name}}', href: 'https://teaco.example/a' })], { subject: '{{firstName|You}}', brand: { website: undefined, logo: undefined } });
ok('its links are listed once each', letter.links.join() === 'https://teaco.example/a,https://teaco.example/ab', letter.links.join());
const mine = personalize(letter, { person: { name: 'Md. <Rahim> {{email}} %%unsubscribe%%', email: 'r@x.example' }, unsubscribe: 'https://m.example/u?a=1&b=2', link: i => `https://m.example/c${i}`, open: 'https://m.example/o.gif' });
ok('details go in escaped, once', mine.html.includes('Hi &lt;Rahim&gt;,') && mine.html.includes('For Md. &lt;Rahim&gt; {{email}} %%unsubscribe%%<') && mine.text.includes('Hi <Rahim>,'), mine.text);
ok('links go through the counter, email addresses don’t', mine.html.split('href="https://m.example/c0"').length === 3 && mine.html.includes('href="https://m.example/c1"') && !mine.html.includes('teaco.example/a') && mine.html.includes('mailto:x@teaco.example') && mine.text.includes('b (https://m.example/c1)'), mine.text);
ok('unsubscribe is theirs, never counted', mine.html.includes('href="https://m.example/u?a=1&amp;b=2"') && mine.text.includes('https://m.example/u?a=1&b=2'));
ok('the opened picture is last', /o\.gif"[^>]*><\/body>/.test(mine.html));
ok('no name: the word after | is used', personalize(letter, { unsubscribe: 'https://m.example/u' }).html.includes('Hi there,'));

/* checks */
const good = { brand, subject: 'New teas are here', preview: 'Come and see' };
const words = 'We have new teas from Sylhet this week, and a cake to go with each one of them. Come by any day.';
const codes = (blocks, o = {}, settings = {}) => checkEmail(checkDoc({ settings, rows: [row(blocks)] }), { ...good, ...o }).map(c => (c.stop ? '!' : '') + c.code).join();
const T = b('text', { html: words });
const c = [
	['a good email has none', [T], {}, ''],
	['no subject', [T], { subject: ' ' }, '!subject'],
	['no preview line', [T], { preview: '' }, 'preview'],
	['shouting', [T], { subject: 'HUGE SALE' }, 'subject-loud'],
	['empty', [b('space')], {}, '!empty'],
	['a button that goes nowhere', [T, b('button', { label: 'Go' })], {}, '!button-link'],
	['no picture chosen', [T, b('image')], {}, '!picture'],
	['a picture without words', [T, b('image', { src: pic })], {}, 'picture-words'],
	['only pictures', [b('image', { src: pic, alt: 'x' })], {}, 'only-pictures'],
	['an unknown detail', [b('text', { html: `${words} {{birthday}}` })], {}, '!detail'],
	['a detail the contacts have', [b('text', { html: `${words} {{city}}` })], { details: [{ key: 'city' }] }, ''],
	['an unknown detail in the subject', [T], { subject: 'Hi {{nmae}}' }, '!detail'],
	['a detail cut by bold', [b('text', { html: `${words} {{first<b>Name</b>}}` })], {}, '!detail-broken'],
	['a bracket gone', [b('text', { html: `${words} {{firstName}` })], {}, '!detail-broken'],
	['no address', [T], { brand: { ...brand, address: '' } }, '!address'],
	['faint words', [T], { brand: { ...brand, text: '#eeeeee' } }, 'faint'],
	['too long for Gmail', [T], { html: 'x'.repeat(105000) }, '!long'],
	['nearly too long', [T], { html: 'x'.repeat(95000) }, 'long'],
];
for (const [what, blocks, o, want] of c) { const got = codes(blocks, o); ok(`check: ${what}`, got === want, `${got || 'none'} (wanted ${want || 'none'})`); }

/* the brand's colours, and rows of another colour */
const on = (background, blocks, o = {}) => renderEmail(checkDoc({ settings: {}, rows: [row(blocks, { background })] }), { ...brand, ...o }).html;
ok('a brand colour follows the brand', on('brand', [T]).includes('bgcolor="#0f766e"') && on('brand', [T], { button: '#7c3aed' }).includes('bgcolor="#7c3aed"') && on('soft', [T]).includes('bgcolor="#e7f1f1"'), on('soft', [T]).match(/bgcolor="[^"]+"/g)?.join());
const band = on('brand', [{ id: 'bh', type: 'heading', text: 'Sale' }, T], { button: '#0f766e' });
ok('a heading turns white with the words beside it', /<h2[^>]*>Sale/.test(band) && !/color:#111827;"><h2/.test(band) && /color:#ffffff;"><h2/.test(band), band.match(/color:#\w+;"><h2/)?.[0]);
ok('words on a dark row turn light by themselves', on('#111827', [T, b('heading', { text: 'x' })]).split('color:#ffffff').length >= 3 && !on('#fefce8', [T]).includes('color:#ffffff'));
const lost = on('brand', [b('button', { label: 'Go', href: 'a.example' })]);
ok('a button isn’t lost on a row of its own colour', lost.includes('bgcolor="#ffffff"') && lost.includes('color:#111827'), lost.match(/bgcolor="[^"]+"/g)?.join());
ok('a colour chosen on purpose stays', on('#111827', [b('heading', { text: 'x', color: '#facc15' })]).includes('color:#facc15'));
ok('check: words lost on their row', checkEmail(checkDoc({ rows: [row([T, b('text', { html: 'x', color: '#222222' })], { background: '#111827' })] }), good).some(x => x.code === 'faint'));

/* in the designer, and its copy of the drawing code */
const sketch = drawEmail(checkDoc({ rows: [row(Object.keys(BLOCKS).filter(k => k !== 'footer').map(k => b(k)))] }), brand, { sketch: true });
ok('in the designer an unfinished block shows its place', ['Choose a picture', 'YOUR CODE', 'Product', 'Add your social pages', 'Paste the video'].every(x => sketch.includes(x)) && !balanced(sketch), balanced(sketch));
const PANEL = process.env.SMOKE_PANEL || new URL('../../../../e-mint/mint-tenant/', import.meta.url).pathname;
const copyOf = f => (fs.existsSync(`${PANEL}src/app/marketing/_email/${f}.ts`) ? fs.readFileSync(`${PANEL}src/app/marketing/_email/${f}.ts`, 'utf8') : null);
for (const f of ['types', 'draw']) {
	const [mine, theirs] = [fs.readFileSync(new URL(`../../library/functions/marketing/email/${f}.ts`, import.meta.url), 'utf8').replace(/\.js'/g, "'"), copyOf(f)];
	if (theirs === null) console.log(`SKIP  mint-tenant isn’t beside this backend: its ${f}.ts wasn’t compared`);
	else ok(`mint-tenant’s ${f}.ts is the same`, mine === theirs, 'copy it over, without the .js in its import');
}

/* the ready designs */
for (const lang of ['en', 'bn']) {
	const all = startersFor(brand, lang, new Date('2026-12-31'));
	ok(`${lang}: twelve, each a design that saves and draws`, all.length === 12 && all.every(x => { const d = checkDoc(x.design); return JSON.stringify(d) === JSON.stringify(checkDoc(d)) && !balanced(renderEmail(d, brand).html); }));
	const open = all.filter(x => !checkEmail(checkDoc(x.design), { brand, subject: x.subject, preview: x.preview }).some(c => c.stop)).map(x => x.key);
	ok(`${lang}: none can go out with a [blank] in it`, open.every(k => !JSON.stringify(all.find(x => x.key === k)).includes('[')), open.join());
	ok(`${lang}: its own language`, all.every(x => /[\u0980-\u09ff]/.test(x.subject + JSON.stringify(x.design)) === (lang === 'bn')), all.filter(x => /[\u0980-\u09ff]/.test(JSON.stringify(x.design)) !== (lang === 'bn')).map(x => x.key).join());
}
const yearOf = d => JSON.stringify(startersFor(brand, 'en', new Date(d)).filter(x => ['newyear', 'boishakh'].includes(x.key))).match(/(Year|Noboborsho) (\d+)/g).join();
ok('the years are the next ones', yearOf('2026-12-31') === 'Noboborsho 1434,Year 2027' && yearOf('2027-01-01') === 'Noboborsho 1434,Year 2027' && yearOf('2027-04-20') === 'Noboborsho 1435,Year 2027', yearOf('2027-04-20'));
ok('its name and website are filled in', (() => { const x = startersFor(brand, 'en'); return x.find(s => s.key === 'welcome').subject === 'Welcome to Tea & Co' && JSON.stringify(x[0].design).includes(brand.website); })());
ok('the writer’s own brackets are fine', !checkEmail(checkDoc({ rows: [row([b('text', { html: words + ' [HINT] Sale' })])] }), good).length);

/* how big */
const typical = renderEmail(docOf(row([b('header')]), row([b('heading', { text: 'This week' }), T, b('button', { label: 'Shop', href: 'https://teaco.example' })]), ...Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, layout: '1-1', columns: [0, 1].map(k => ({ blocks: [b('image', { src: pic, alt: 'tea' }), b('heading', { text: `Tea ${i}${k}`, level: 3 }), b('text', { html: words }), b('button', { label: 'Order', href: 'https://teaco.example/' + i })] })) }))), brand);
ok('a long newsletter (82 blocks) stays under Gmail’s 102 KB', Buffer.byteLength(typical.html) < 102 * 1024, `${Math.round(Buffer.byteLength(typical.html) / 1024)} KB`);
console.log(`     ${Math.round(Buffer.byteLength(typical.html) / 1024)} KB, an empty one ${Math.round(plain.html.length / 1024)} KB`);
ok('text and parser agree', toText('<p>a&nbsp;b</p><ol><li>x</li><li>y</li></ol>') === 'a b\n\n1. x\n2. y' && parseDocument(typical.html).children.length > 0, JSON.stringify(toText('<p>a&nbsp;b</p><ol><li>x</li><li>y</li></ol>')));

/* the server */
const s = Date.now();
const owner = (await call('POST', '/tenant/api/auth/register', { name: 'Mina Karim', email: `design${s}@example.com`, password: 'market-pass-123', organization: `Tea ${s}`, country: 'BD' })).body;
const project = (await call('POST', '/tenant/api/projects', { name: 'Tea shop', type: 'app' }, owner.token)).body;
const m = (method, path, body, token = owner.token) => call(method, `/tenant/api/p/${project._id}/marketing${path}`, body, token);
const design = { version: 1, settings: {}, rows: [row([b('header'), b('text', { html: `Hi {{firstName|there}}. ${words}` })])] };
let r = await m('POST', '/email/preview', { doc: design, subject: 'Hello {{firstName|you}}', preview: 'New' });
ok('not before Marketing is on', r.status === 409 && r.body.code === 'marketing_off', JSON.stringify(r.body).slice(0, 200));
await m('PUT', '/', { channels: { sms: true }, business: { name: 'Tea & Co', address: '1 Road, Dhaka' } });
await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { apiKey: 'good-key', senderId: '8809617000001' }, price: 0.35 });
await m('POST', '/sms/test', { to: '01712345678' });
r = await m('POST', '/on');
ok('Marketing is on', r.status === 200, r.body?.message);
r = await m('POST', '/email/preview', { doc: design, subject: 'Hello {{firstName|you}}', preview: 'New' });
ok('with no contacts, the words after | show', r.status === 200 && r.body.for === null && r.body.subject === 'Hello you' && r.body.html.includes('Hi there.') && r.body.checks.length === 0, JSON.stringify(r.body.checks || r.body).slice(0, 300));
ok('the business’s name and address are in it', r.body.html.includes('Tea &amp; Co') && r.body.html.includes('1 Road, Dhaka') && r.body.bytes === Buffer.byteLength(r.body.html));
await m('POST', '/contacts', { name: 'Md. Rahim Uddin', phone: '01712345678', email: 'rahim@example.com' });
r = await m('POST', '/email/preview', { doc: design, subject: 'Hello {{firstName|you}}' });
ok('with one, it’s their copy', r.body.for?.email === 'rahim@example.com' && r.body.subject === 'Hello Rahim' && r.body.html.includes('Hi Rahim.') && r.body.checks.map(x => x.code).join() === 'preview', JSON.stringify(r.body.checks));
r = await m('POST', '/email/preview', { doc: { rows: [row([b('nope')])] }, subject: 'x' });
ok('a bad design says where', r.status === 400 && r.body.code === 'email_design' && r.body.issues?.[0]?.path === 'row 1, block 1', JSON.stringify(r.body));
const other = (await call('POST', '/tenant/api/auth/register', { name: 'Other', email: `other${s}@example.com`, password: 'market-pass-123', organization: `Other ${s}`, country: 'BD' })).body;
r = await m('POST', '/email/preview', { doc: design, subject: 'x' }, other.token);
ok('nobody else’s', [401, 403, 404].includes(r.status), r.status);
await mongoose.disconnect().catch(() => 0);
done();
