// Checks the DX-04 spreadsheet reader: `npx tsc` first, then `node test/fixtures/doc-extraction/check-excel.mjs [md]`.
import fs from 'fs';
const { extract } = await import('../../../dist/library/functions/extract/index.js');
const ex = JSON.parse(fs.readFileSync(new URL('./excel.expect.json', import.meta.url), 'utf8'));
let failed = 0;
for (const kind of ['xlsx', 'xls']) {
	const F = new URL(`./excel.${kind}`, import.meta.url).pathname;
	const r = await extract({ buffer: fs.readFileSync(F), originalname: `excel.${kind}` });
	if (process.argv[2] === 'md') console.log(r.markdown, '\n');
	const fails = [];
	const ok = (c, m) => !c && fails.push(m);
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
	const heads = r.blocks.filter(b => b.type === 'heading').map(b => [b.level, b.text]);
	ok(same(heads, ex.headings), `headings ${JSON.stringify(heads)}`);
	const tables = r.blocks.filter(b => b.type === 'table').map(t => ({ header: t.header, rows: t.rows, sheet: t.sheet }));
	ok(same(tables, ex.tables), `tables ${JSON.stringify(tables)}`);
	const kv = r.blocks.find(b => b.type === 'kv');
	ok(kv && same(kv.pairs.map(p => [p.key, p.value]), ex.kv), `kv ${JSON.stringify(kv)}`);
	for (const a of ex.absent) ok(!r.text.includes(a), `should be gone: ${a}`);
	for (const [k, v] of Object.entries(ex.meta)) ok(same(r.meta[k], v), `meta.${k} ${JSON.stringify(r.meta[k])}`);
	ok(same(r.warnings.map(w => w.code), ex.warnings[kind]), `warnings ${r.warnings.map(w => w.code)}`);
	failed += fails.length;
	console.log(kind, fails.length ? `FAIL ${fails.length}\n- ${fails.join('\n- ')}` : 'ALL PASS', '|', r.stats.ms, 'ms');
}
process.exitCode = failed ? 1 : 0;
