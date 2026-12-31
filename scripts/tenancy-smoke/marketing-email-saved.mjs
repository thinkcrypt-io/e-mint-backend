// Saved emails, the brand, a store's products and the test send (docs/marketing/EMAIL_SMS.md ES-12). A tiny SMTP server on
// 127.0.0.1:2587 stands in for the real one: don't run it beside mail-accounts.mjs. The backend needs MARKETING_EMAIL=on.
import net from 'net';
import { call, ok as say, done } from './lib.mjs';
const ok = (what, fine, why = '') => say(what, fine, fine ? '' : why);
const inbox = [];
const smtp = net.createServer(sock => {
	sock.write('220 sink ESMTP\r\n');
	let buf = '', inData = false, msg = '';
	sock.on('error', () => undefined);
	sock.on('data', chunk => {
		buf += chunk.toString('utf8');
		for (let i; (i = buf.indexOf('\r\n')) >= 0; ) {
			const line = buf.slice(0, i), up = line.toUpperCase();
			buf = buf.slice(i + 2);
			if (inData) {
				if (line === '.') { inData = false; inbox.push(msg); msg = ''; sock.write('250 OK\r\n'); } else msg += line + '\n';
			} else if (up.startsWith('EHLO')) sock.write('250-sink\r\n250-AUTH PLAIN\r\n250 OK\r\n');
			else if (up.startsWith('AUTH')) sock.write('235 OK\r\n');
			else if (up === 'DATA') { inData = true; sock.write('354 go\r\n'); }
			else if (up === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
			else sock.write('250 OK\r\n');
		}
	});
});
await new Promise(r => smtp.listen(2587, '127.0.0.1', r));
const s = Date.now();
const reg = (name, org) => call('POST', '/tenant/api/auth/register', { name, email: `${name.split(' ')[0].toLowerCase()}${s}@example.com`, password: 'market-pass-123', organization: org, country: 'BD' }).then(r => r.body.token);
const [t, other] = await Promise.all([reg('Sadia Saved', `Saved ${s}`), reg('Omar Other', `Others ${s}`)]);
const project = (await call('POST', '/tenant/api/projects', { name: 'Tea shop', type: 'ecommerce' }, t)).body;
const P = `/tenant/api/p/${project._id}`;
const e = (method, path, body, token = t) => call(method, `${P}/marketing/email${path}`, body, token);
let r = await call('PUT', `${P}/commerce/settings`, { answers: { store: { currency: 'BDT', orderPrefix: 'TS' }, outlets: [{ name: 'Gulshan', code: 'GUL' }], payments: { tenders: ['cash'] } } }, t);
await call('POST', `${P}/commerce/setup`, {}, t);
const built = (async () => { for (let i = 0; i < 70; i++) { const x = (await call('GET', `${P}/commerce/settings`, null, t)).body; if (x?.status === 'ready') return x; await new Promise(k => setTimeout(k, 1000)); } })();

r = await call('POST', `${P}/mail-accounts/`, { name: 'Offers', fromName: 'Tea & Co', host: '127.0.0.1', port: 2587, email: 'hello@teaco.example', password: 'x' }, t);
const account = r.body?.doc?.[0]?._id;
await call('PUT', `${P}/marketing`, { channels: { sms: false, email: true }, business: { name: 'Tea & Co', address: '1 Road, Dhaka' } }, t);
await call('PUT', `${P}/marketing/mail`, { account }, t);
await call('POST', `${P}/marketing/mail/test`, { to: 'me@teaco.example' }, t);
r = await call('POST', `${P}/marketing/on`, {}, t);
ok('Marketing is on, with email only', r.status === 200, r.body?.message);

/* saved emails */
const design = { version: 1, settings: {}, rows: [{ id: 'r1', layout: '1', columns: [{ blocks: [{ id: 'h', type: 'header' }, { id: 't', type: 'text', html: '<p>Hi {{firstName|there}}<script>x</script></p>' }] }] }] };
r = await e('POST', '/designs', { name: 'December', subject: 'New teas', preview: 'Come and see', design });
const one = r.body;
ok('saved, and cleaned', r.status === 200 && one.rev === 1 && one.design.rows[0].columns[0].blocks[1].html === '<p>Hi {{firstName|there}}</p>', JSON.stringify(r.body).slice(0, 300));
r = await e('PUT', `/designs/${one._id}`, { rev: 1, subject: 'Newer teas' });
ok('changing one part leaves the rest', r.body.rev === 2 && r.body.subject === 'Newer teas' && r.body.name === 'December' && r.body.design.rows.length === 1, JSON.stringify(r.body).slice(0, 200));
r = await e('PUT', `/designs/${one._id}`, { rev: 1, subject: 'From an old tab' });
ok('a page left open can’t undo someone’s work', r.status === 409 && r.body.code === 'changed' && (await e('GET', `/designs/${one._id}`)).body.subject === 'Newer teas', JSON.stringify(r.body));
const both = await Promise.all(['a', 'b'].map(name => e('PUT', `/designs/${one._id}`, { rev: 2, name })));
ok('two at the same moment: one wins', both.map(x => x.status).sort().join() === '200,409', both.map(x => x.status).join());
r = await e('PUT', `/designs/${one._id}`, { rev: 3, design: { rows: [{ id: 'x', layout: '9' }] } });
ok('a design that can’t be is refused', r.status === 400 && r.body.issues?.length === 1, JSON.stringify(r.body));
r = await e('POST', '/designs', {});
ok('an empty one has a name and no rows', r.status === 200 && r.body.name === 'Untitled email' && r.body.design.rows.length === 0, JSON.stringify(r.body));
ok('a copy is its own', (await e('POST', '/designs', { name: 'Copy', design: one.design })).body._id !== one._id);
r = await e('GET', '/designs?search=cop');
ok('found by name', r.body.total === 1 && r.body.doc[0].name === 'Copy', JSON.stringify(r.body).slice(0, 200));
ok('other projects’ are out of reach', (await e('GET', `/designs/${one._id}`, null, other)).status >= 400);
await e('DELETE', `/designs/${r.body.doc[0]._id}`);
ok('deleted', (await e('GET', '/designs')).body.total === 2 && (await e('GET', `/designs/${r.body.doc[0]._id}`)).status === 404);

/* the brand */
r = await e('GET', '/brand');
ok('the brand starts as the project’s email design', r.body.brand.name === 'Tea & Co' && r.body.brand.button === '#111827' && Object.keys(r.body.own).length === 0, JSON.stringify(r.body));
r = await e('PUT', '/brand', { button: '#0F766E', logo: 'https://img.example/l.png', unsubscribe: 'Stop these emails', social: [{ name: 'Facebook', url: 'facebook.com/teaco' }, { name: '', url: '' }], products: 'teaco.example/products/{id}' });
ok('set, tidied, and links follow the button colour', r.body.brand.button === '#0f766e' && r.body.brand.link === '#0f766e' && r.body.brand.social.length === 1 && r.body.brand.products === 'https://teaco.example/products/{id}', JSON.stringify(r.body));
r = await e('PUT', '/brand', { button: '' });
ok('emptied, it’s the design’s again; the rest stays', r.body.brand.button === '#111827' && r.body.own.unsubscribe === 'Stop these emails' && !('button' in r.body.own), JSON.stringify(r.body.own));
const wrong = await Promise.all([{ header: 'red' }, { logo: 'http://x.example/l.png' }, { font: 'constructor' }, { products: 'https://teaco.example/products' }, { products: 'javascript:{id}' }, { social: [{ name: '', url: 'https://x.example' }] }, { $where: 1 }, { radius: 999 }].map(x => e('PUT', '/brand', x)));
ok('what can’t be is refused in words', wrong.every(x => x.status === 400 && x.body.message), wrong.map(x => x.status).join());
ok('and none of it was kept', Object.keys((await e('GET', '/brand')).body.own).sort().join() === 'logo,products,social,unsubscribe');
r = await e('GET', '/starters?lang=bn');
ok('twelve ready designs', r.body.doc.length === 12 && /[\u0980-\u09ff]/.test(r.body.doc[0].name));

/* a store's products */
const store = await built;
ok('the store is built', !!store);
const route = store.installed.product.route;
const cat = (await call('POST', `${P}/${store.installed.category.route}`, { name: 'Teas' }, t)).body;
for (const x of [{ name: 'Green tea', price: 420, compareAtPrice: 500, images: ['https://img.example/g.jpg'] }, { name: 'Milk (tea', price: 1200.5 }, { name: 'Old tea', price: 10, status: 'archived' }]) {
	const made = await call('POST', `${P}/${route}`, { productType: 'simple', status: 'active', category: cat?._id || cat?.doc?._id, ...x }, t);
	if (made.status >= 300) console.log('     product:', made.status, JSON.stringify(made.body).slice(0, 200));
}
r = await e('GET', '/products');
const green = r.body.doc?.find(p => p.title === 'Green tea');
ok('products on sale, with their price, picture and page', r.body.store && r.body.doc.length === 2 && green?.price === '৳420' && green.was === '৳500' && green.image && green.href === `https://teaco.example/products/${green.record}`, JSON.stringify(r.body));
ok('a price with paisa, and no old price', r.body.doc?.some(p => p.price === '৳1,200.50' && !p.was));
r = await e('GET', `/products?search=${encodeURIComponent('milk (')}`);
ok('searched by any words', r.body.doc?.length === 1, JSON.stringify(r.body).slice(0, 200));
const made = await e('POST', '/preview', { subject: 'x', doc: { rows: [{ id: 'r', layout: '1', columns: [{ blocks: [{ id: 'p', type: 'products', items: [green] }] }] }] } });
ok('a picked product fits a design as it is', made.status === 200 && made.body.html.includes('৳420') && made.body.html.includes('Stop these emails'), JSON.stringify(made.body).slice(0, 200));

/* the test */
inbox.length = 0;
r = await e('POST', '/test', { doc: design, subject: 'New teas {{firstName|for you}}', to: 'me@teaco.example' });
ok('a test arrives as it will look', r.body.ok && inbox.length === 1 && /Subject: Test: New teas for you/.test(inbox[0]) && /multipart\/alternative/.test(inbox[0]) && inbox[0].includes('Hi there'), JSON.stringify(r.body) + inbox[0]?.slice(0, 300));
ok('no test of an empty email, or to nobody', (await e('POST', '/test', { doc: { rows: [] }, subject: 'x', to: 'me@teaco.example' })).status === 400 && (await e('POST', '/test', { doc: design, subject: 'x', to: 'me' })).status === 400);
smtp.close();
done();
process.exit(0);
