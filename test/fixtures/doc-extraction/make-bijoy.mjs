// The Bangla (Bijoy) test files for DX-06: `node make-bijoy.mjs` writes into bijoy/ (expected results:
// bijoy.expect.json, checked by check-bijoy.mjs). Made-up names and text only.
import fs from 'fs';
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, HeadingLevel } from 'docx';
import * as XLSX from 'xlsx';

const dir = new URL('./bijoy/', import.meta.url).pathname;
fs.mkdirSync(dir, { recursive: true });
const sut = (text, opts = {}) => new TextRun({ text, font: 'SutonnyMJ', ...opts });
const cell = (text, font) => new TableCell({ children: [new Paragraph({ children: [font ? sut(text) : new TextRun(text)] })] });

// 1. A Word letter typed in SutonnyMJ: heading, body, an English line, a table with English headers and Bijoy names.
//    The font table names SutonnyMJ, so weak words (Kwig = করিম) convert too.
const letter = new Document({
	sections: [{
		children: [
			new Paragraph({ heading: HeadingLevel.HEADING_1, children: [sut('m`m¨ ZvwjKv')] }), // সদস্য তালিকা
			new Paragraph({ children: [sut('Avgv‡`i mwgwZi m`m¨‡`i bvg I wVKvbv wb‡P †`Iqv n‡jv|')] }),
			new Paragraph({ children: [new TextRun('Prepared for the “Annual Meeting” – 2026, Café Room.')] }),
			new Table({
				rows: [
					new TableRow({ children: ['Name', 'District', 'Phone'].map(t => cell(t)) }),
					new TableRow({ children: [cell('Avãyj Kwig', 1), cell('ivRkvnx', 1), cell('01711-000001')] }),
					new TableRow({ children: [cell('dvwZgv LvZzb', 1), cell('XvKv', 1), cell('01811-000002')] }),
					new TableRow({ children: [cell('†gvt iwng DwÏb', 1), cell('PÆMÖvg', 1), cell('01911-000003')] }),
				],
			}),
		],
	}],
});
fs.writeFileSync(dir + 'letter.docx', await Packer.toBuffer(letter));

// 2. A sheet with English headers and Bijoy names, no font information (SheetJS writes none): found by the words alone.
const rows = [
	['Member', 'Father', 'Village', 'Amount'],
	['Avãyj Kwig', 'wcZv: †gvt iwng', 'kvwšÍbMi', 500],
	['dvwZgv †eMg', 'Avãyj gv‡jK', 'bZzbcvov', 750],
	['mvjgv LvZzb', 'iwdKzj Bmjvg', 'cyivZb evRvi', 1000],
	['Rahim Uddin', 'Karim Uddin', 'Mirpur', 250],
];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Members');
fs.writeFileSync(dir + 'members.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

// 3. The same rows as CSV (Windows-1252 bytes, as old Bijoy exports are) — the decoder's guess must still convert.
const csv = rows.map(r => r.map(v => (/[",]/.test(String(v)) ? `"${v}"` : v)).join(',')).join('\r\n');
const iconv = (await import('iconv-lite')).default;
fs.writeFileSync(dir + 'members.csv', iconv.encode(csv, 'win1252'));

// 4. English with the symbols Bijoy also uses: curly quotes, dashes, accents, ™ £ ° …. Nothing may change.
fs.writeFileSync(dir + 'english.md', `# Spring “Fresh” Menu — 2026

Don’t miss our café’s crème brûlée… it’s served at 4°C. Brand™ coffee from £5 · naïve résumé jalapeño.

| Item | Price |
| --- | --- |
| Piña colada | £7 |
| Bánh mì – classic | £6 |

JavaScript and YouTube on an iPhone at McDonald’s; Calvin Klein, Steadfast and bKash.
`);

// 5. An English note with one Bijoy name in it (no font): only the name converts.
fs.writeFileSync(dir + 'note.txt', 'The NID card of †gvt iwng DwÏb was checked on 2 March.\n\nPlease call Rahim Uddin about the delivery.\n');
console.log('wrote', fs.readdirSync(dir).join(', '));

// 6. A PDF: English in Helvetica, Bijoy in a font named SutonnyMJ. The font isn't ours to ship, so the Bijoy lines
//    are set in Helvetica-Oblique and the name is swapped afterwards (same length, so the file's offsets hold).
//    Only spans in that font convert: "Skills:" and "Rhythm" in Helvetica stay English.
const PDFDocument = (await import('pdfkit')).default;
const pdf = new PDFDocument({ size: 'A4', margin: 56, compress: false });
const parts = [];
pdf.on('data', d => parts.push(d));
const done = new Promise(r => pdf.on('end', r));
pdf.font('Helvetica-Bold').fontSize(16).text('Member card');
pdf.moveDown(0.5).font('Helvetica').fontSize(11).text('Skills: Rhythm, tsk-free typing.');
pdf.font('Helvetica-Oblique').text('bvg: Avãyj Kwig');
pdf.font('Helvetica-Oblique').text('wVKvbv: kvwšÍbMi, XvKv');
pdf.font('Helvetica').text('Phone: 01711-000001');
pdf.end();
await done;
const raw = Buffer.concat(parts).toString('latin1').replaceAll('/Helvetica-Oblique', '/SutonnyMJ-Regular');
fs.writeFileSync(dir + 'card.pdf', Buffer.from(raw, 'latin1'));
console.log('wrote card.pdf');
