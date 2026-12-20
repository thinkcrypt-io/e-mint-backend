// Writes the DX-05 test files (CSV in three encodings, JSON, JSON Lines, Markdown, text):
// `node test/fixtures/doc-extraction/make-text.mjs`. Checked by check-text.mjs against text.expect.json.
import fs from 'fs';
import iconv from 'iconv-lite';
const dir = new URL('./text/', import.meta.url).pathname;
fs.mkdirSync(dir, { recursive: true });
const put = (name, data) => fs.writeFileSync(dir + name, data);

// UTF-8 with a BOM (Excel's "CSV UTF-8"): Bangla, a quoted comma, a line break inside quotes.
put(
	'orders.csv',
	'\ufeff' +
		[
			'Order,Customer,Address,Total',
			'WEB-00001,রহিম উদ্দিন,"House 12, Road 5, Dhanmondi",1250',
			'WEB-00002,Karim Ahmed,"Flat 3B\nGulshan 2",800',
			'WEB-00003,Nasrin Akter,Mirpur 10,"2,400"',
		].join('\r\n') +
		'\r\n',
);

// Windows-1252 with semicolons (Excel in a European locale): accents and the pound sign.
put('suppliers.csv', iconv.encode(['Supplier;City;Note', 'Café Rouge;Paris;Prices in €', 'Brontë & Sons;Leeds;Pays in £'].join('\r\n'), 'win1252'));

// UTF-16LE with a BOM and tabs (Excel's "Unicode text").
put('stock.tsv', Buffer.concat([Buffer.from([0xff, 0xfe]), iconv.encode(['Item\tIn stock\tPrice', 'Rice 5kg\t40\t৳450', 'Lentils 1kg\t12\t৳140'].join('\r\n'), 'utf16le')]));

// An exported report: a title, a blank row, the table, a blank row, a total.
put('report.csv', ['Green Leaf Restaurant - Sales December 2026,,', ',,', 'Day,Orders,Sales', '2026-12-01,42,"18,400"', '2026-12-02,38,"16,950"', ',,', 'Total,80,"35,350"'].join('\n'));

// JSON: an object with plain values, a nested object, a list, an array of objects and a long text.
put(
	'restaurant.json',
	JSON.stringify(
		{
			name: 'Green Leaf Restaurant',
			open: true,
			rating: 4.6,
			tags: ['biryani', 'kebab', 'family'],
			address: { street: 'House 12, Road 5', area: 'Dhanmondi', city: 'Dhaka' },
			menu: [
				{ item: 'Chicken biryani', price: 350, size: { small: 250, large: 450 } },
				{ item: 'Borhani', price: 80, spicy: false },
			],
			about:
				'Green Leaf started in 2012 as a small biryani shop in Dhanmondi. Today it seats eighty people and delivers across Dhaka every day of the week, from eleven in the morning until eleven at night. Every dish is cooked fresh in the morning; nothing is kept for the next day. Large orders for weddings and office events need two days’ notice.',
			empty: {},
		},
		null,
		2,
	),
);

// JSON Lines: one object per line.
put('events.jsonl', ['{"time":"2026-12-01T10:00:00Z","event":"signup","user":"u1"}', '{"time":"2026-12-01T10:05:00Z","event":"order","user":"u1","total":1250}', ''].join('\n'));

// Broken JSON: a missing comma on line 3.
put('broken.json', '{\n  "a": 1\n  "b": 2\n}\n');

// Markdown: front matter, headings (# and underlined), a list, a pipe table, code, a link, emphasis, an image.
put(
	'guide.md',
	[
		'---',
		'title: Delivery guide',
		'author: Green Leaf',
		'version: 2',
		'---',
		'',
		'Delivery guide',
		'==============',
		'',
		'We deliver **every day** across [Dhaka](https://greenleaf.com.bd/delivery).',
		'',
		'![Map](map.png)',
		'',
		'## Charges',
		'',
		'| Area | Charge | Time |',
		'| --- | ---: | --- |',
		'| Inside Dhaka | 60 | Same day |',
		'| Outside Dhaka | 150 | 3 to 5 days |',
		'',
		'## Steps',
		'',
		'1. Place the order',
		'2. Pay on delivery',
		'3. Rate the rider',
		'',
		'```',
		'curl https://greenleaf.com.bd/api/track?order=WEB-00001',
		'```',
		'',
		'> Orders after 10 pm go out the next morning.',
		'',
	].join('\n'),
);

// Plain text: wrapped paragraphs and a bulleted list.
put(
	'notes.txt',
	[
		'Kitchen notes for the new menu. Every dish is cooked fresh in the morning',
		'and nothing is kept for the next day.',
		'',
		'Before opening:',
		'- check the gas line',
		'- count the cash box',
		'- switch on the freezer alarm',
		'',
	].join('\n'),
);
console.log('wrote', fs.readdirSync(dir).join(', '));
