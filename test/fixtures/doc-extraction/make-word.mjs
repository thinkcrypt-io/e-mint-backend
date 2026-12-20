// The Word test files for DX-03: `node make-word.mjs <dir>` writes word.docx (expected results: word.expect.json).
// word.doc is made from it on a Mac: `textutil -convert doc word.docx -output word.doc`.
import fs from 'fs';
import {
	AlignmentType,
	Document,
	ExternalHyperlink,
	Footer,
	FootnoteReferenceRun,
	Header,
	HeadingLevel,
	ImageRun,
	LevelFormat,
	Packer,
	Paragraph,
	Table,
	TableCell,
	TableRow,
	TextRun,
	WidthType,
} from 'docx';
import zlib from 'zlib';

const dir = process.argv[2] || '.';
const p = (text, opts = {}) => new Paragraph({ children: [new TextRun(text)], ...opts });
const cell = (text, bold = false) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text, bold })] })] });
const row = (cells, bold = false) => new TableRow({ children: cells.map(c => cell(c, bold)) });

// A 2×2 red PNG, so the file has a picture the reader can't use.
const png = (() => {
	const crc = buf => {
		let c, t = [];
		for (let n = 0; n < 256; n++) {
			c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			t[n] = c >>> 0;
		}
		c = 0xffffffff;
		for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const td = Buffer.concat([Buffer.from(type), data]);
		const c = Buffer.alloc(4);
		c.writeUInt32BE(crc(td));
		return Buffer.concat([len, td, c]);
	};
	const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
	const raw = Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 0, 0]);
	return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
})();

const doc = new Document({
	title: 'Staff handbook',
	creator: 'Green Leaf',
	numbering: {
		config: [
			{ reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START }] },
			{
				reference: 'dots',
				levels: [
					{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.START },
					{ level: 1, format: LevelFormat.BULLET, text: '◦', alignment: AlignmentType.START },
				],
			},
		],
	},
	footnotes: { 1: { children: [p('Ramadan hours are posted a week before.')] } },
	sections: [
		{
			headers: { default: new Header({ children: [p('Green Leaf Restaurant · Staff handbook')] }) },
			footers: { default: new Footer({ children: [p('Confidential – staff only')] }) },
			children: [
				new Paragraph({ text: 'Staff handbook', heading: HeadingLevel.TITLE }),
				new Paragraph({ text: '1. Opening hours', heading: HeadingLevel.HEADING_1 }),
				new Paragraph({
					children: [
						new TextRun('We are open from Saturday to Thursday, eleven in the morning to eleven at night. During Ramadan the hours change.'),
						new FootnoteReferenceRun(1),
					],
				}),
				new Paragraph({ children: [new TextRun('Arrive fifteen minutes before your shift starts.')], numbering: { reference: 'dots', level: 0 } }),
				new Paragraph({ children: [new TextRun('Wear the green apron and keep your name badge on.')], numbering: { reference: 'dots', level: 0 } }),
				new Paragraph({ children: [new TextRun('Badges are at the front desk.')], numbering: { reference: 'dots', level: 1 } }),
				new Paragraph({ children: [new TextRun('Hand over the till with the count written down.')], numbering: { reference: 'dots', level: 0 } }),
				new Paragraph({ text: '2. Delivery charges', heading: HeadingLevel.HEADING_1 }),
				new Table({
					width: { size: 100, type: WidthType.PERCENTAGE },
					rows: [
						row(['Area', 'Charge', 'Time'], true),
						row(['Inside Dhaka', '60', 'Same day']),
						row(['Dhaka suburbs', '100', 'Next day']),
						row(['Outside Dhaka', '150', '3 to 5 days']),
					],
				}),
				new Paragraph({ children: [new TextRun({ text: 'Notes', bold: true })] }),
				new Paragraph({
					children: [
						new TextRun('Orders over 2,000 taka are delivered free. See '),
						new ExternalHyperlink({ children: [new TextRun({ text: 'our website', style: 'Hyperlink' })], link: 'https://greenleaf.com.bd/delivery' }),
						new TextRun(' for the map.'),
					],
				}),
				new Paragraph({ children: [new ImageRun({ type: 'png', data: png, transformation: { width: 40, height: 40 } })] }),
				new Paragraph({ text: '2.1 Packing', heading: HeadingLevel.HEADING_2 }),
				p('Hot food goes in the foil boxes, cold food in the paper ones.'),
				new Paragraph({ text: '3. Closing the restaurant', heading: HeadingLevel.HEADING_1 }),
				new Paragraph({ children: [new TextRun('Switch off the tandoor and the fryers.')], numbering: { reference: 'steps', level: 0 } }),
				new Paragraph({ children: [new TextRun('Count the till and lock the cash in the safe.')], numbering: { reference: 'steps', level: 0 } }),
				new Paragraph({ children: [new TextRun('Set the alarm and lock both doors.')], numbering: { reference: 'steps', level: 0 } }),
				new Paragraph({ text: '4. Contacts', heading: HeadingLevel.HEADING_1 }),
				new Table({
					width: { size: 100, type: WidthType.PERCENTAGE },
					rows: [row(['Manager:', 'Rafiq Hasan, 01712-345678']), row(['Kitchen:', '01812-000111']), row(['Email:', 'hello@greenleaf.com.bd'])],
				}),
			],
		},
	],
});

fs.writeFileSync(`${dir}/word.docx`, await Packer.toBuffer(doc));
console.log('wrote', `${dir}/word.docx`);
