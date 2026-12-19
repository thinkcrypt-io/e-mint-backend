import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import PDFDocument from 'pdfkit';
import fs from 'fs';
const dir = process.argv[2];
GlobalFonts.registerFromPath('/System/Library/Fonts/KohinoorBangla.ttc', 'Bangla');
const page = (lines, font, size = 34) => {
	const c = createCanvas(1700, 2200); const g = c.getContext('2d');
	g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 1700, 2200);
	g.fillStyle = '#1a1a1a'; let y = 160;
	for (const l of lines) { const h = l.startsWith('# '); g.font = `${h ? 'bold ' : ''}${h ? size + 16 : size}px ${font}`; g.fillText(h ? l.slice(2) : l, 140, y); y += h ? 90 : (l ? 56 : 40); }
	// a little scanner tilt and noise
	return c.toBuffer('image/png');
};
const en = page(['# Green Leaf Restaurant', '', 'Opening hours: Saturday to Thursday, 11 am to 11 pm.', 'Friday we open at 2 pm after prayers.', '', 'Home delivery inside Dhaka costs 60 taka.', 'Outside Dhaka delivery takes 3 to 5 days.', '', 'Call us on 01712-345678 or email hello@greenleaf.com.bd', '', '# Set menu', '', 'Chicken biryani with borhani: 350 taka', 'Beef tehari with salad: 320 taka', 'Vegetable khichuri: 220 taka'], 'Helvetica');
const bn = page(['# গ্রিন লিফ রেস্টুরেন্ট', '', 'আমরা শনিবার থেকে বৃহস্পতিবার সকাল ১১টা থেকে রাত ১১টা পর্যন্ত খোলা।', 'শুক্রবার জুমার নামাজের পর দুপুর ২টায় খুলি।', '', 'ঢাকার ভেতরে হোম ডেলিভারি চার্জ ৬০ টাকা।', 'ঢাকার বাইরে ডেলিভারিতে ৩ থেকে ৫ দিন সময় লাগে।', '', 'যোগাযোগ: ০১৭১২-৩৪৫৬৭৮'], 'Bangla');
fs.writeFileSync(`${dir}/menu-photo.png`, en);
const pdf = (name, pages) => new Promise(res => { const d = new PDFDocument({ autoFirstPage: false }); const s = fs.createWriteStream(`${dir}/${name}`); d.pipe(s);
	for (const p of pages) { d.addPage({ size: 'A4', margin: 50 }); if (p.img) d.image(p.img, 0, 0, { width: 595.28 }); else { d.fontSize(20).text(p.title); d.moveDown(); d.fontSize(11).text(p.body); } }
	d.end(); s.on('finish', res); });
await pdf('scan-english.pdf', [{ img: en }]);
await pdf('scan-bangla.pdf', [{ img: bn }]);
await pdf('mixed.pdf', [{ title: 'Delivery policy', body: 'We deliver every day except public holidays. Orders placed before 4 pm go out the same day.\n\nReturns are accepted within 7 days if the seal is unbroken.' }, { img: en }]);
console.log(fs.readdirSync(dir));
