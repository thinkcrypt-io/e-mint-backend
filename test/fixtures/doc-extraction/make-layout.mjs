// The layout test PDF for DX-02: `node make-layout.mjs <dir>` writes layout.pdf (expected results: layout.expect.json).
import PDFDocument from 'pdfkit';
import fs from 'fs';
const dir = process.argv[2] || '.';
const d = new PDFDocument({ autoFirstPage: false, info: { Title: 'Staff handbook', Author: 'Green Leaf' } });
const s = fs.createWriteStream(`${dir}/layout.pdf`);
d.pipe(s);
const W = 595.28, H = 841.89, L = 60, R = W - 60, TW = R - L;
const frame = n => {
	d.font('Helvetica').fontSize(8).fillColor('#666');
	d.text('Green Leaf Restaurant · Staff handbook', L, 28, { width: TW, lineBreak: false });
	d.text(`Page ${n} of 3`, L, H - 40, { width: TW, align: 'center', lineBreak: false });
	d.fillColor('#111');
};
const para = (t, opts = {}) => d.font('Helvetica').fontSize(11).text(t, L, d.y, { width: TW, lineGap: 2, ...opts }).moveDown(0.8);
const h = (t, size, font = 'Helvetica-Bold') => { d.moveDown(0.4); d.font(font).fontSize(size).text(t, L, d.y, { width: TW }); d.moveDown(0.4); };

// Page 1
d.addPage({ size: 'A4', margin: 0 });
frame(1);
// A diagonal watermark: not part of the text.
d.save().rotate(-35, { origin: [W / 2, H / 2] }).font('Helvetica-Bold').fontSize(90).fillColor('#eeeeee').text('DRAFT', 120, 380, { lineBreak: false }).restore().fillColor('#111');
d.y = 70;
h('Staff handbook', 24);
h('1. Opening hours', 16);
para('We are open from Saturday to Thursday, eleven in the morning to eleven at night. On Friday the doors open at two in the afternoon, after the prayers, and close at the usual time. During Ramadan the hours change and the manager posts them on the board a week before.');
d.font('Helvetica').fontSize(11);
for (const item of ['Arrive fifteen minutes before your shift starts.', 'Wear the green apron and keep your name badge on where guests can see it, even when the kitchen is busy and it gets in the way.', 'Hand over the till to the next shift with the count written down.'])
	d.text(`•  ${item}`, L + 10, d.y, { width: TW - 10, indent: -10, lineGap: 2 });
d.moveDown(0.8);
h('2. Delivery charges', 16);
const cols = [L, L + 220, L + 340], widths = [200, 100, 120];
const row = (cells, bold) => { const y = d.y; d.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(11); cells.forEach((c, i) => d.text(c, cols[i], y, { width: widths[i], align: i === 1 ? 'right' : 'left', lineBreak: false })); d.y = y + 18; };
row(['Area', 'Charge', 'Time'], true);
row(['Inside Dhaka', '60', 'Same day']);
row(['Dhaka suburbs', '100', 'Next day']);
row(['Outside Dhaka', '150', '3 to 5 days']);
d.moveDown(0.8);
h('Notes', 11);
para('Orders over 2,000 taka are delivered free inside Dhaka. Cash on delivery is taken everywhere.');

// Page 2: a two-column page
d.addPage({ size: 'A4', margin: 0 });
frame(2);
d.y = 70;
h('3. Menu stories', 16);
d.font('Helvetica').fontSize(11).text(
	'Our biryani started in the owner\u2019s grandmother\u2019s kitchen in Old Dhaka, where the rice was cooked over a wood fire and sealed with dough. We still seal the pot, though the fire is gas now. The mutton comes from the same supplier in Kaptan Bazar every morning, and nothing is kept overnight. ' +
	'The tehari is the cheaper cousin, made with beef and mustard oil, and it was the first dish on the menu when we opened in 2009. Regular guests still ask for it by the old name. ' +
	'Borhani is made fresh twice a day from yoghurt, mint, green chilli and black salt. It is the only drink we make in the kitchen, and guests may ask for more at no charge with any biryani plate. ' +
	'The khichuri is cooked only when it rains, a habit the first cook brought from his village in Barisal, and it has become something regular guests wait for all monsoon.',
	L, d.y, { width: TW, columns: 2, columnGap: 24, height: 330, lineGap: 2, align: 'justify' });
d.y = 470;
para('Last of all, the dessert menu changes with the season and the market, so the waiters tell guests what is on the day, which may be firni, shahi tukra or doi, and');

// Page 3
d.addPage({ size: 'A4', margin: 0 });
frame(3);
d.y = 70;
para('sometimes the cook\u2019s own pitha in winter.');
h('4. Closing the restaurant', 16);
d.font('Helvetica').fontSize(11);
['Switch off the tandoor and the fryers.', 'Count the till and lock the cash in the safe.', 'Set the alarm and lock both doors.'].forEach((t, i) => d.text(`${i + 1}. ${t}`, L, d.y, { width: TW, lineGap: 2 }));
d.moveDown(0.8);
h('5. Contacts', 16);
for (const [k, v] of [['Manager:', 'Rafiq Hasan, 01712-345678'], ['Kitchen:', '01812-000111'], ['Email:', 'hello@greenleaf.com.bd']]) {
	const y = d.y; d.font('Helvetica-Bold').fontSize(11).text(k, L, y, { lineBreak: false }); d.font('Helvetica').text(v, L + 120, y, { lineBreak: false }); d.y = y + 18;
}
d.end();
s.on('finish', () => console.log('layout.pdf written'));
