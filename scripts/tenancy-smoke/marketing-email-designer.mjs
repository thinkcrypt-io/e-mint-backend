// The designer's second round (docs/marketing/EMAIL_SMS.md §23): widths, cards, pictures behind, phone-only settings, the ready
// sections, and on the server the kept sections, earlier versions, pictures made for email and the pictures Mint draws.
// The backend needs the SMS stub, s3-stub.mjs (S3_ENDPOINT…) and EMAIL_VERSION_MS=1200. Nothing is sent.
import sharp from 'sharp';
import mongoose from 'mongoose';
import { ROOT, call, ok as say, done } from './lib.mjs';
const ok = (what, fine, why = '') => say(what, fine, fine ? '' : why);
const at = f => import(new URL(`../../dist/library/functions/marketing/email/${f}.js`, import.meta.url).href);
const { checkDoc } = await at('validate');
const { renderEmail } = await at('render');
const { checkEmail } = await at('checks');
const { drawEmail, contrast, iconOf, leftOf, phoneSize } = await at('draw');
const { sectionsFor, GROUPS } = await at('sections');
const { blankIn } = await at('starters');

const brand = { name: 'Tea & Co', address: '1 Road,\nDhaka', website: 'https://teaco.example/', logo: '', logoHeight: 40, header: '#111827', headerText: '#ffffff', page: '#f4f4f5', card: '#ffffff', text: '#4b5563', heading: '#111827', link: '#0f766e', button: '#0f766e', buttonText: '#ffffff', radius: 8, font: 'sans', products: '', social: [] };
let n = 0;
const b = (type, o = {}) => ({ id: `b${++n}`, type, ...o });
const row = (blocks, o = {}) => ({ id: `r${++n}`, layout: '1', columns: [{ blocks }], ...o });
const two = (o = {}, a = {}, c = {}, layout = '1-1') => ({ id: `r${++n}`, layout, columns: [{ blocks: [b('heading', { text: 'Left' })], ...a }, { blocks: [b('heading', { text: 'Right' })], ...c }], ...o });
const html = (rows, settings = {}) => renderEmail(checkDoc({ version: 1, settings, rows: [].concat(rows) }), brand).html;
const no = (input, why) => { try { checkDoc(input); return false; } catch (e) { return e.status === 400 && why.test(e.message); } };
const VOID = new Set(['meta', 'img', 'br', 'hr', 'o:allowpng']);
const balanced = h => {
	const open = [];
	for (const m of h.replace(/<!--\[if[^\]]*\]>(<!-->)?|(<!--)?<!\[endif\]-->|<!doctype[^>]*>/gi, '').matchAll(/<(\/?)([a-z][\w:]*)\b[^>]*?(\/?)>/gi)) {
		const tag = m[2].toLowerCase();
		if (VOID.has(tag) || m[3]) continue;
		if (!m[1]) open.push(tag);
		else if (open.pop() !== tag) return `</${tag}> at ${m.index}`;
	}
	return open.length ? `<${open.pop()}> left open` : '';
};
/** No Outlook note inside another: the first "endif" would end both. */
const nested = h => { let deep = 0; for (const m of h.matchAll(/<!--\[if|<!\[endif\]-->/g)) { deep += m[0].startsWith('<!--[if') ? 1 : -1; if (deep > 1 || deep < 0) return true; } return deep !== 0; };
const pic = 'https://img.example/a.jpg';

/* rows and columns */
let h = html(two({ widths: [30, 70] }));
ok('columns of their own widths', h.includes('class="c30"') && h.includes('.c70{width:70%!important') && h.includes('width="170"'), h.match(/class="c\d+"/g)?.join());
ok('…that don’t make 100, or leave one too thin, are refused', no({ rows: [two({ widths: [30, 60] })] }, /100 together/) && no({ rows: [two({ widths: [10, 90] })] }, /100 together/) && no({ rows: [two({ widths: [50, 25, 25] })] }, /100 together/) && no({ rows: [row([], { widths: [100] })] }, /100 together/));
ok('four columns', (html({ id: 'f', layout: '1-1-1-1', columns: [1, 2, 3, 4].map(i => ({ blocks: [b('heading', { text: `n${i}` })] })) }).match(/class="c25"/g) || []).length === 4);
h = html(two({ keep: true }));
ok('kept beside each other on a phone', !/class="c\d/.test(h) && (h.match(/width:50%;/g) || []).length === 2 && !/max-width:50%/.test(h));
h = html(two({ reverse: true }));
ok('the last one first on a phone, in the same places on a computer', h.indexOf('>Right<') < h.indexOf('>Left<') && h.includes('dir="rtl"') && h.includes('direction:rtl') && (h.match(/text-align:left;direction:ltr/g) || []).length >= 2);
h = html(two({}, { background: '#111827', radius: 12, padding: 20 }));
ok('a card: its colour, corners, and words that read on it', h.includes('bgcolor="#111827"') && h.includes('border-radius:12px') && h.includes('padding:20px') && /color:#ffffff[^>]*><h2[^>]*>Left/.test(h) && /color:#111827[^>]*><h2[^>]*>Right/.test(h));
h = html(row([b('heading', { text: 'On it' })], { picture: `${pic}?a=1&b='2')`, shade: 40, background: '#1f2937' }));
ok('a picture behind, with the colour over it and under it', h.includes('a=1&amp;b=%272%27%29') && h.includes('rgba(31,41,55,0.4)') && h.includes('bgcolor="#1f2937"') && /color:#ffffff[^>]*><h2/.test(h) && !balanced(h), balanced(h));
ok('…one without a colour still has light words', /color:#ffffff[^>]*><h2/.test(html(row([b('heading', { text: 'x' })], { picture: pic }))));
h = html(row([b('text', { html: 'x' })], { full: true, background: 'brand' }));
ok('a colour from edge to edge', h.includes('width:100%;background-color:#0f766e') && !balanced(h), balanced(h));
h = html(row([b('text', { html: 'x' })], { full: true, picture: pic, shade: 50, background: '#111827' }));
ok('…a picture too, with its colour over all of it', /<td align="center" style="background:rgba\(17,24,39,0.5\);">/.test(h) && (h.match(/rgba\(/g) || []).length === 1 && !balanced(h), balanced(h));
h = drawEmail({ version: 1, settings: { card: '#151d2e', text: '#cbd5e1' }, rows: [] }, brand);
ok('The small print can be read on a dark email', !/color:#6b7280/.test(h) && /Unsubscribe/i.test(h), h.match(/color:#[0-9a-f]{6}/g));
ok('four sides of space', html(row([b('text', { html: 'x', padding: [1, 2, 3, 4] })], { padding: [5, 6, 7, 8] })).match(/padding:(1px 2px 3px 4px|5px 6px 7px 8px)/g)?.length === 2 && no({ rows: [row([], { padding: [1, 2, 3] })] }, /two whole numbers/) && no({ rows: [row([], { padding: [1, 2, 3, 161] })] }, /two whole numbers/));

/* phone and computer */
const hide = row([b('text', { html: 'both' }), b('text', { html: 'big screens', hide: 'phone' }), b('text', { html: 'small screens', hide: 'computer' })]);
const r1 = renderEmail(checkDoc({ rows: [hide, row([b('text', { html: 'phone row' })], { hide: 'computer' }), two({ hide: 'phone' })] }), brand);
ok('hidden on one kind of screen', r1.html.includes('<tr class="hp">') && r1.html.includes('.hp{display:none!important;}') && r1.html.includes('<!--[if !mso]><!--><tr class="hc" style="display:none;">') && r1.html.includes('<div class="hc" style="display:none;">') && !balanced(r1.html), balanced(r1.html));
ok('…Outlook’s notes never inside each other', !nested(r1.html));
ok('…and once in the plain text', r1.text.includes('big screens') && !r1.text.includes('small screens') && !r1.text.includes('phone row'), r1.text);
ok('big letters shrink on a phone by themselves', phoneSize(44) === 31 && phoneSize(28) === undefined && phoneSize(33) === 28 && html(row([b('heading', { text: 'x', size: 44 })])).includes('.t31{font-size:31px!important;}'));
ok('…or to the size they choose', html(row([b('heading', { text: 'x', size: 44, phone: 20 }), b('text', { html: 'y', phone: 18 })])).match(/\.t(20|18)\{/g)?.length === 2);
ok('everything hidden on phones holds up sending', checkEmail(checkDoc({ rows: [two({ hide: 'phone' })] }), { subject: 'x', brand }).some(c => c.code === 'phone-empty' && c.stop));

/* looks */
h = html([row([b('heading', { text: 'Big', spacing: 2, caps: true, thin: true, line: 110 }), b('text', { html: 'words' })])], { headingFont: 'serif', size: 17, radius: 20 });
ok('a font for headings, and the size of words', /Georgia[^"]*"><h2[^>]*letter-spacing:2px;text-transform:uppercase/.test(h) && h.includes('font-size:17px') && h.includes('font-weight:normal'));
h = html(row([b('button', { label: 'Line', href: 'a.example', outline: true, size: 'l' })]), { radius: 20 });
ok('a button that’s only a line, large, with the email’s corners', h.includes('border:2px solid #0f766e') && h.includes('font-size:18px') && h.includes('border-radius:20px') && !/background:#0f766e;[^"]*">Line/.test(h));
ok('social icons, by where the link goes', html(row([b('social', { look: 'dark', links: [{ name: 'Us', url: 'https://www.facebook.com/teaco' }, { name: 'Blog', url: 'https://teaco.example/blog' }] })])).match(/icon\/(facebook|web)-dark\.png" alt="(Us|Blog)"/g)?.length === 2 && iconOf('https://notfacebook.com/x') === 'web' && iconOf('mailto:a@b.co') === 'email' && iconOf('wa.me/880') === 'whatsapp');
ok('time left: days, hours, minutes, never below none', leftOf('2027-01-03T05:07:00Z', Date.parse('2027-01-01T00:00:00Z')).join() === '2,5,7' && leftOf('2020-01-01T00:00:00Z', Date.now()).join() === '0,0,0' && leftOf(undefined, Date.now()).join() === '0,0,0');
ok('what can’t be', no({ rows: [row([b('countdown', { until: 'tomorrow' })])] }, /time is written/) && no({ rows: [row([b('table', { rows: [['1', '2', '3', '4', '5', '6']] })])] }, /5 columns/) && no({ rows: [row([b('text', { html: 'x', hide: 'tablet' })])] }, /one of/) && no({ rows: [row([b('text', { html: 'x', size: 300 })])] }, /80/) && no({ rows: [{ ...row([]), columns: [{ blocks: [], onclick: 'x' }] }] }, /isn’t a setting/));
const codes = (blocks, o = {}) => checkEmail(checkDoc({ rows: [row(blocks)] }), { subject: 'Hello', brand, ...o }).map(c => c.code);
ok('what the checks say about the new parts', ['countdown'].every(c => codes([b('countdown')]).includes(c)) && codes([b('countdown', { until: '2024-01-01T00:00:00Z' })]).includes('countdown-over') && codes([b('menu', { links: [{ label: 'Shop' }] })]).includes('menu-link') && codes([b('points')]).includes('points') && codes([b('table')]).includes('table') && codes([b('image', { src: 'https://img.example/a.webp', alt: 'x' })]).includes('webp') && !codes([b('image', { src: pic, alt: 'x' })]).includes('webp'));

/* the ready sections */
for (const lang of ['en', 'bn']) {
	const all = sectionsFor(brand, lang);
	const bad = all.map(s => { try { const doc = checkDoc({ rows: [s.row] }); const x = drawEmail(doc, brand, { subject: '' }); return balanced(x) || (nested(x) && 'nested') || ''; } catch (e) { return `${s.key}: ${e.message}`; } }).filter(Boolean);
	ok(`${lang}: ${all.length} sections, each drawn`, all.length >= 20 && !bad.length, bad.join());
	const loose = all.flatMap(s => JSON.stringify(s.row).match(/\[[^\[\]{}"]*\p{L}[^\[\]{}"]*\]/gu) || []).filter(x => !blankIn(x));
	ok(`${lang}: what’s left to fill in holds up sending`, !loose.length, loose.join());
	ok(`${lang}: every group has some, names differ`, GROUPS.every(g => all.some(s => s.group === g)) && new Set(all.map(s => s.name)).size === all.length);
}
ok('a colour over a picture doesn’t hide the words’ contrast', contrast('#ffffff', '#1f2937') > 4.5);

/* the server */
const s = Date.now();
const reg = async (name, org) => (await call('POST', '/tenant/api/auth/register', { name, email: `${name.split(' ')[0].toLowerCase()}${s}@example.com`, password: 'market-pass-123', organization: `${org} ${s}`, country: 'BD' })).body.token;
const [t, other] = await Promise.all([reg('Dina Designer', 'Tea'), reg('Omar Else', 'Other')]);
const project = (await call('POST', '/tenant/api/projects', { name: 'Tea shop', type: 'app' }, t)).body;
const M = `/tenant/api/p/${project._id}/marketing`;
const m = (method, path, body, token = t) => call(method, `${M}${path}`, body, token);
await m('PUT', '/', { channels: { sms: true }, business: { name: 'Tea & Co', address: '1 Road, Dhaka' } });
await m('PUT', '/sms', { country: 'BD', gateway: 'bulksmsbd', keys: { apiKey: 'good-key', senderId: '8809617000001' }, price: 0.35 });
await m('POST', '/sms/test', { to: '01712345678' });
let r = await m('POST', '/on');
ok('Marketing is on', r.status === 200, r.body?.message);

r = await m('GET', '/email/sections?lang=bn');
ok('the ready sections, in Bangla, and none kept yet', r.status === 200 && r.body.ready.length >= 20 && /[ঀ-৿]/.test(r.body.ready[0].name) && r.body.mine.length === 0, JSON.stringify(r.body).slice(0, 200));
r = await m('POST', '/email/sections', { name: 'Our offer', row: row([b('heading', { text: 'Sale' })], { background: 'brand' }) });
const kept = r.body;
ok('one kept', r.status === 200 && kept.name === 'Our offer' && kept.row.background === 'brand' && kept.by === 'Dina Designer', JSON.stringify(r.body));
ok('an empty one, a broken one and a footer aren’t', (await m('POST', '/email/sections', { name: 'x', row: row([]) })).status === 400 && (await m('POST', '/email/sections', { name: 'x', row: row([b('nope')]) })).body.code === 'email_design' && (await m('POST', '/email/sections', { name: 'x', row: row([b('footer')]) })).status === 400 && (await m('POST', '/email/sections', {})).status === 400);
r = await m('PUT', `/email/sections/${kept._id}`, { name: 'Big offer' });
ok('renamed', r.body.name === 'Big offer' && (await m('GET', '/email/sections')).body.mine[0].name === 'Big offer');
ok('nobody else’s', [401, 403, 404].includes((await m('GET', '/email/sections', null, other)).status));
await m('DELETE', `/email/sections/${kept._id}`);
ok('deleted', (await m('GET', '/email/sections')).body.mine.length === 0);

/* a design from elsewhere */
r = await m('POST', '/email/read', { subject: 'New tea', design: { version: 1, rows: [{ id: 'a', layout: '1', columns: [{ blocks: [{ id: 'b', type: 'text', html: 'Hi<script>x</script>' }] }] }] } });
ok('read as it would be saved', r.status === 200 && r.body.design.rows[0].columns[0].blocks[0].html === '<p>Hi</p>' && r.body.subject === 'New tea', JSON.stringify(r.body));
r = await m('POST', '/email/read', { design: { version: 1, rows: [{ id: 'a', layout: '1', columns: [{ blocks: [{ id: 'b', type: 'hero' }] }] }] } });
ok('…or what’s wrong, with its place', r.status === 400 && r.body.issues?.[0]?.path === 'row 1, block 1' && (await m('POST', '/email/read', {})).status === 400, JSON.stringify(r.body));

/* earlier versions */
const say1 = x => ({ rows: [row([b('text', { html: x })])] });
let e = (await m('POST', '/email/designs', { name: 'News', subject: 'One', design: say1('first') })).body;
const save = async (x, subject) => (e = (await m('PUT', `/email/designs/${e._id}`, { rev: e.rev, subject, design: say1(x) })).body);
await save('second', 'Two');
ok('changes close together are one version', (await m('GET', `/email/versions?of=${e._id}`)).body.doc.length === 0, JSON.stringify(e).slice(0, 200));
await new Promise(k => setTimeout(k, 1400));
await save('third', 'Three');
r = await m('GET', `/email/versions?of=${e._id}`);
ok('after a pause, what it was is kept', r.body.doc.length === 1 && r.body.doc[0].subject === 'Two' && r.body.doc[0].by === 'Dina Designer', JSON.stringify(r.body));
const v = (await m('GET', `/email/versions/${r.body.doc[0]._id}`)).body;
ok('…with its design', JSON.stringify(v.design).includes('second') && v.subject === 'Two');
ok('…not to others, nor for a made-up one', [401, 403, 404].includes((await m('GET', `/email/versions/${v._id}`, null, other)).status) && (await m('GET', '/email/versions/abc')).status === 404 && (await m('GET', '/email/versions?of=abc')).body.doc.length === 0);
await new Promise(k => setTimeout(k, 1400));
await m('PUT', `/email/designs/${e._id}`, { rev: e.rev, name: 'Only a new name' });
ok('a new name alone isn’t a version', (await m('GET', `/email/versions?of=${e._id}`)).body.doc.length === 1);
await m('DELETE', `/email/designs/${e._id}`);
ok('gone with the email', (await m('GET', `/email/versions?of=${e._id}`)).body.doc.length === 0);

/* pictures */
const photo = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#cc0000' } }).composite([{ input: await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#0000cc' } }).png().toBuffer(), left: 1000, top: 0 }]).webp().toBuffer();
const send = async (data, name, change, token = t) => { const f = new FormData(); f.append('image', new Blob([data]), name); if (change) f.append('change', JSON.stringify(change)); const x = await fetch(`${ROOT}${M}/email/pictures`, { method: 'POST', headers: { authorization: token }, body: f }); return { status: x.status, body: await x.json() }; };
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const look = async url => { const x = await fetch(url); const data = Buffer.from(await x.arrayBuffer()); const d = await sharp(data).metadata(); const px = (await sharp(data).resize(2, 1, { fit: 'fill', kernel: 'nearest' }).removeAlpha().raw().toBuffer()); return { type: x.headers.get('content-type'), ...d, left: px[0] > 150 ? 'red' : 'blue', right: px[3] > 150 ? 'red' : 'blue' }; };
const up = await send(photo, 'My photo ছবি.webp');
let got = up.status === 200 && (await look(up.body.url));
ok('a WebP becomes a JPEG at most 1200 wide', got && got.format === 'jpeg' && got.width === 1200 && got.height === 600 && up.body.url.endsWith('.jpg') && decodeURIComponent(up.body.url).includes('My-photo-ছবি'), JSON.stringify(up.body));
r = await m('POST', '/email/pictures', { src: up.body.url, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } });
got = r.status === 200 && (await look(r.body.url));
ok('cut from its address: the right half', got && got.width === 600 && got.left === 'blue' && got.right === 'blue' && r.body.url !== up.body.url, JSON.stringify(r.body));
r = await m('POST', '/email/pictures', { src: up.body.url, turn: 90 });
ok('turned', r.body.width === 600 && r.body.height === 1200, JSON.stringify(r.body));
r = await m('POST', '/email/pictures', { src: up.body.url, flip: true });
got = r.status === 200 && (await look(r.body.url));
r = await m('POST', '/email/pictures', { src: up.body.url, turn: 180, flip: true });
got = r.status === 200 && (await look(r.body.url));
ok('turned first, then flipped', got && got.left === 'red' && got.right === 'blue', JSON.stringify(r.body));
r = await m('POST', '/email/pictures', { src: up.body.url, flip: true });
got = r.status === 200 && (await look(r.body.url));
ok('flipped', got && got.left === 'blue' && got.right === 'red', JSON.stringify(r.body));
r = await send(await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).webp().toBuffer(), 'logo.webp');
ok('one you can see through stays so: PNG, not made bigger', r.body.url?.endsWith('.png') && r.body.width === 300);
ok('not a picture, a part outside it, an odd turn', (await send(Buffer.from('hello'), 'x.jpg')).status === 400 && (await m('POST', '/email/pictures', { src: up.body.url, crop: { x: 0.6, y: 0, width: 0.6, height: 1 } })).status === 400 && (await m('POST', '/email/pictures', { src: up.body.url, turn: 45 })).status === 400 && (await m('POST', '/email/pictures', { src: 'file:///etc/passwd' })).status === 400 && (await m('POST', '/email/pictures', {})).status === 400);
ok('over 10 MB says so', /10 MB/.test((await send(Buffer.alloc(11 * 1024 * 1024), 'big.jpg')).body.message));
ok('not into somebody else’s project', [401, 403, 404].includes((await send(photo, 'x.webp', null, other)).status));

/* the pictures Mint draws */
const art = async path => { const x = await fetch(`${ROOT}/public/email/${path}`); return { status: x.status, keep: x.headers.get('cache-control'), from: x.headers.get('cross-origin-resource-policy'), data: Buffer.from(await x.arrayBuffer()) }; };
let a = await art('icon/facebook-color.png');
ok('an icon', a.status === 200 && a.from === 'cross-origin' && /immutable/.test(a.keep) && (await sharp(a.data).metadata()).width === 64);
const soon = Math.floor(Date.now() / 1000) + 200000;
const [en, bn, ten] = await Promise.all([art(`left/${soon}-0f766e-ffffff-en.png`), art(`left/${soon}-0f766e-ffffff-bn.png`), art('left/10-0f766e-ffffff-en.png')]);
ok('a countdown, never kept, in both languages, and when it’s over', [en, bn, ten].every(x => x.status === 200 && /no-store/.test(x.keep)) && !en.data.equals(bn.data) && !en.data.equals(ten.data) && (await sharp(en.data).metadata()).width === 600);
ok('nothing else', (await Promise.all(['icon/nope-color.png', 'icon/constructor-color.png', 'icon/x-pink.png', 'left/abc.png', 'left/1-zzzzzz-ffffff-en.png', 'left/123456789012-0f766e-ffffff-en.png'].map(art))).every(x => x.status === 404));
await mongoose.disconnect().catch(() => 0);
done();
