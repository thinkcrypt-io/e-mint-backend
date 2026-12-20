// Checks the DX-07 chunker: `npx tsc` first, then `node test/fixtures/doc-extraction/check-chunks.mjs [show|ocr]`
// (`ocr` adds the scanned fixtures, which take a few minutes).
// Part 1 feeds made-up blocks to toChunks and checks each rule; part 2 runs every fixture file and checks that
// no chunk is over 1,500 characters, no heading trail has gaps, and no text from the blocks is lost.
import fs from 'fs';
const { toChunks } = await import('../../../dist/library/functions/extract/output.js');
const { extract } = await import('../../../dist/library/functions/extract/index.js');
const MAX = 1500;
let failed = 0;
const check = (name, ok, info = '') => {
	if (!ok) failed++;
	console.log(name.padEnd(58), ok ? 'PASS' : `FAIL ${info}`);
};
const para = (n, word = 'word') => ({ type: 'paragraph', text: Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ') + '.' });
const h = (level, text) => ({ type: 'heading', level, text });
const show = process.argv[2] === 'show';

// 1. A chunk never crosses a heading, and carries its trail.
{
	const c = toChunks([h(1, 'Pricing'), para(150, 'p'), h(2, 'Delivery'), para(150, 'd'), h(1, 'Returns'), para(150, 'r')]);
	if (show) console.log(c);
	check('headings split chunks', c.length === 3);
	check('trail: parent + child', JSON.stringify(c[1].heading) === '["Pricing","Delivery"]', JSON.stringify(c[1].heading));
	check('trail: back to top level', JSON.stringify(c[2].heading) === '["Returns"]');
}
// 2. Skipped levels leave no empty slots (H1 then H3).
{
	const c = toChunks([h(1, 'Guide'), h(3, 'Step one'), para(200)]);
	check('skipped heading level: no gap', JSON.stringify(c[0].heading) === '["Guide","Step one"]', JSON.stringify(c[0].heading));
}
// 3. A long section splits at paragraph ends, under MAX, with one short paragraph repeated across the cut.
{
	const paras = Array.from({ length: 12 }, (_, i) => para(40, `s${i}w`));
	const c = toChunks([h(1, 'Long'), ...paras]);
	if (show) console.log(c.map(x => x.chars));
	check('long section: several chunks', c.length >= 3, c.length);
	check('long section: all under 1,500', c.every(x => x.chars <= MAX));
	check('long section: overlap paragraph repeated', c.slice(1).every((x, i) => x.text.split('\n\n')[0] === c[i].text.split('\n\n').pop()));
}
// 4. One huge paragraph is cut at sentence ends; a sentence-less wall of text at spaces.
{
	const sentences = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} says something useful.`).join(' ');
	const c = toChunks([{ type: 'paragraph', text: sentences }]);
	check('huge paragraph: cut at sentence ends', c.length > 1 && c.every(x => x.chars <= MAX && /\.$/.test(x.text)));
	const wall = toChunks([{ type: 'paragraph', text: 'abc '.repeat(2000) }]);
	check('wall of text: cut at spaces', wall.every(x => x.chars <= MAX && !x.text.startsWith(' ')));
	const blob = toChunks([{ type: 'paragraph', text: 'x'.repeat(4000) }]);
	check('one 4,000-letter word: hard cut', blob.length === 3 && blob.every(x => x.chars <= MAX));
	const bn = toChunks([{ type: 'paragraph', text: Array.from({ length: 80 }, (_, i) => `এটি ${i} নম্বর বাক্য।`).join(' ') }]);
	check('Bangla: cut at ।', bn.length > 1 && bn.every(x => x.chars <= MAX && x.text.endsWith('।')), bn.map(x => x.text.slice(-3)));
}
// 5. Tables: big ones in ≤25-row chunks as "Header: value" lines, caption on each, row numbers in source.
{
	const rows = Array.from({ length: 60 }, (_, i) => [`Item ${i}`, `${i * 10}`, i % 7 ? 'yes' : '']);
	const c = toChunks([h(1, 'Price list'), { type: 'table', header: ['Name', 'Price', 'In stock'], rows, caption: 'Prices 2026', sheet: 'Sheet1' }]);
	if (show) console.log(c[0]);
	check('table: 3 chunks of ≤25 rows', c.length === 3 && c.every(x => x.text.split('\n').length <= 26), c.map(x => x.source.rows));
	check('table: rows in source', JSON.stringify(c.map(x => x.source.rows)) === '[[1,25],[26,50],[51,60]]');
	check('table: Header: value lines', c[0].text.split('\n')[1] === 'Name: Item 0; Price: 0' && c[0].text.split('\n')[2] === 'Name: Item 1; Price: 10; In stock: yes', c[0].text.split('\n').slice(1, 3));
	check('table: caption on every chunk', c.every(x => x.text.startsWith('Prices 2026\n')));
	check('table: sheet + trail kept', c.every(x => x.source.sheet === 'Sheet1' && x.heading[0] === 'Price list'));
	const wide = toChunks([{ type: 'table', header: ['Notes'], rows: Array.from({ length: 25 }, () => ['n '.repeat(150)]) }]);
	check('table: wide rows held to 1,500 too', wide.length > 1 && wide.every(x => x.chars <= MAX), wide.map(x => x.chars));
	const tiny = toChunks([h(1, 'Hours'), { type: 'paragraph', text: 'We are open:' }, { type: 'table', header: ['Day', 'Time'], rows: [['Sat', '10–6'], ['Sun', 'closed']] }]);
	check('small table stays with its lead-in', tiny.length === 1 && tiny[0].text === 'We are open:\n\nDay: Sat; Time: 10–6\nDay: Sun; Time: closed', JSON.stringify(tiny[0]?.text));
}
// 6. Small sections join siblings / parent, headings written into the text; far-apart sections and tables don't.
{
	const c = toChunks([h(1, 'Contact'), { type: 'paragraph', text: 'Reach us any day.' }, h(2, 'Phone'), { type: 'paragraph', text: '017 0000 0000' }, h(2, 'Email'), { type: 'paragraph', text: 'hello at example' }]);
	if (show) console.log(c);
	check('small sections join', c.length === 1, c.length);
	check('joined: shared trail + headings in text', JSON.stringify(c[0].heading) === '["Contact"]' && c[0].text === 'Reach us any day.\n\nPhone\n017 0000 0000\n\nEmail\nhello at example', JSON.stringify(c[0]));
	const far = toChunks([h(1, 'A'), h(2, 'A1'), h(3, 'A1x'), { type: 'paragraph', text: 'deep' }, h(1, 'B'), { type: 'paragraph', text: 'top' }]);
	check('far-apart sections stay apart', far.length === 2, far.length);
	const big = toChunks([h(1, 'One'), para(150), h(1, 'Two'), para(150)]);
	check('full-size sections stay apart', big.length === 2);
}
// 7. Lists and key-value blocks split at item ends; pages give a range.
{
	const items = Array.from({ length: 80 }, (_, i) => `Point ${i}: ${'detail '.repeat(5)}`);
	const c = toChunks([{ type: 'list', ordered: true, items }]);
	check('long list: split at items, numbers kept', c.length > 1 && c.every(x => x.chars <= MAX && /^\d+\. Point/.test(x.text)) && c[1].text.startsWith(`${c[0].text.split('\n').length + 1}.`));
	const kv = toChunks([{ type: 'kv', pairs: Array.from({ length: 100 }, (_, i) => ({ key: `Field ${i}`, value: 'value '.repeat(4) })) }]);
	check('long kv: split at pairs', kv.length > 1 && kv.every(x => x.chars <= MAX && x.text.startsWith('Field ')));
	const pg = toChunks([{ type: 'paragraph', text: 'Starts on page two.', page: 2 }, { type: 'pagebreak', page: 3 }, { type: 'paragraph', text: 'Ends on page three.', page: 3 }]);
	check('pages: first page + range', pg.length === 1 && pg[0].source.page === 2 && JSON.stringify(pg[0].source.pages) === '[2,3]', JSON.stringify(pg[0]?.source));
	check('ids in order', toChunks([h(1, 'a'), para(150), h(1, 'b'), para(150)]).map(x => x.id).join() === 'c1,c2');
	check('empty input: no chunks', toChunks([]).length === 0 && toChunks([{ type: 'pagebreak', page: 2 }]).length === 0);
	const lone = toChunks([h(1, 'Only a heading')]);
	check('heading with nothing under it kept as text', lone.length === 1 && lone[0].text === 'Only a heading' && !lone[0].heading.length, JSON.stringify(lone));
	const row = toChunks([h(1, 'Menu'), h(2, 'Starters'), h(2, 'Mains'), para(150)]);
	check('empty sibling heading goes to the parent section', row.length === 1 && row[0].heading.join() === 'Menu' && row[0].text.startsWith('Starters\n\nMains\nword0'), JSON.stringify(row.map(x => [x.heading, x.text.slice(0, 20)])));
	const three = toChunks([h(1, 'Shop'), h(2, 'Hours'), h(3, 'Weekdays'), { type: 'paragraph', text: '9 to 5' }, h(3, 'Friday'), { type: 'paragraph', text: 'closed' }, h(2, 'Phone'), { type: 'paragraph', text: '017' }]);
	check('three small sections: every heading kept', three.length === 1 && /Hours\nWeekdays\n9 to 5\n\nFriday\nclosed\n\nPhone\n017/.test(three[0].text), JSON.stringify(three));
}

// Part 2: every fixture file.
const dir = new URL('./', import.meta.url).pathname;
const files = [
	...fs.readdirSync(dir).filter(f => /\.(pdf|docx?|xlsx?|png)$/.test(f) && (process.argv[2] === 'ocr' || !/^(scan-|menu-|mixed)/.test(f))),
	...fs.readdirSync(dir + 'text').map(f => `text/${f}`),
	...fs.readdirSync(dir + 'bijoy').map(f => `bijoy/${f}`),
];
const words = s => (s.match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 2);
for (const f of files) {
	let r;
	try {
		r = await extract({ buffer: fs.readFileSync(dir + f), originalname: f.split('/').pop() });
	} catch (e) {
		if (!/^(text\/(bad|empty)|.*unsupported)/.test(f)) console.log(f.padEnd(58), 'refused:', e.message);
		continue;
	}
	const over = r.chunks.filter(c => c.chars > MAX).length;
	const gaps = r.chunks.filter(c => c.heading.some(x => !x)).length;
	// Every word of the extracted text is in some chunk (heading trails count).
	const have = new Set(r.chunks.flatMap(c => [...words(c.text), ...c.heading.flatMap(words)]));
	const lost = [...new Set(words(r.text))].filter(w => !have.has(w));
	check(`${f} (${r.chunks.length} chunks)`, !over && !gaps && !lost.length, `over ${over} gaps ${gaps} lost ${lost.slice(0, 5)}`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
if (failed) process.exitCode = 1;
