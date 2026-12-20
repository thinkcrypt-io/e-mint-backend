// Checks the DX-03 Word readers: `npx tsc` first, then `node test/fixtures/doc-extraction/check-word.mjs [md]`.
import fs from 'fs';
const { extract } = await import('../../../dist/library/functions/extract/index.js');
const ex = JSON.parse(fs.readFileSync(new URL('./word.expect.json', import.meta.url), 'utf8'));
let failed = 0;
for (const kind of ['docx', 'doc']) {
	const F = new URL(`./word.${kind}`, import.meta.url).pathname;
	const r = await extract({ buffer: fs.readFileSync(F), originalname: `word.${kind}` });
	if (process.argv[2] === 'md') console.log(r.markdown, '\n');
	const e = ex[kind];
	const fails = [];
	const ok = (c, m) => !c && fails.push(m);
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
	const heads = r.blocks.filter(b => b.type === 'heading').map(b => [b.level, b.text]);
	ok(same(heads, e.headings), `headings ${JSON.stringify(heads)}`);
	const lists = r.blocks.filter(b => b.type === 'list').map(b => [b.ordered, b.items.length]);
	ok(same(lists, e.lists), `lists ${JSON.stringify(lists)}`);
	for (const p of e.paragraphs) ok(r.blocks.some(b => b.type === 'paragraph' && b.text === p), `paragraph: ${p}`);
	for (const a of ex.absent) ok(!r.text.includes(a), `should be gone: ${a}`);
	const t = r.blocks.find(b => b.type === 'table');
	ok(t && same([t.header, t.rows], [ex.table.header, ex.table.rows]), `table ${JSON.stringify(t)}`);
	const kv = r.blocks.find(b => b.type === 'kv');
	ok(kv && same(kv.pairs.map(p => [p.key, p.value]), ex.kv), `kv ${JSON.stringify(kv)}`);
	ok(same(r.warnings.map(w => w.code), e.warnings), `warnings ${r.warnings.map(w => w.code)}`);
	if (e.title) ok(r.meta.title === e.title, `title ${r.meta.title}`);
	failed += fails.length;
	console.log(kind, fails.length ? `FAIL ${fails.length}\n- ${fails.join('\n- ')}` : 'ALL PASS', '|', r.stats.ms, 'ms');
}
process.exitCode = failed ? 1 : 0;
