// Checks the DX-05 readers (CSV / TSV, JSON / JSON Lines, text / Markdown): `npx tsc` first, then
// `node test/fixtures/doc-extraction/check-text.mjs [md]`. The files are made by make-text.mjs; text.expect.json
// holds each file's Markdown, warnings and metadata (or the error it must be refused with).
import fs from 'fs';
const { extract } = await import('../../../dist/library/functions/extract/index.js');
const ex = JSON.parse(fs.readFileSync(new URL('./text.expect.json', import.meta.url), 'utf8'));
const dir = new URL('./text/', import.meta.url).pathname;
let failed = 0;
for (const [name, want] of Object.entries(ex)) {
	const fails = [];
	let r, err;
	try {
		r = await extract({ buffer: fs.readFileSync(dir + name), originalname: name });
	} catch (e) {
		err = e.message;
	}
	if (want.error) {
		if (err !== want.error) fails.push(`error ${err || 'none'}`);
	} else if (err) fails.push(`threw ${err}`);
	else {
		if (process.argv[2] === 'md') console.log(r.markdown, '\n');
		if (r.file.type !== want.type) fails.push(`type ${r.file.type}`);
		if (r.markdown !== want.markdown) fails.push(`markdown:\n${r.markdown}`);
		if (JSON.stringify(r.warnings.map(w => w.code)) !== JSON.stringify(want.warnings)) fails.push(`warnings ${r.warnings.map(w => w.code)}`);
		if (JSON.stringify(r.meta) !== JSON.stringify(want.meta)) fails.push(`meta ${JSON.stringify(r.meta)}`);
	}
	failed += fails.length;
	console.log(name.padEnd(16), fails.length ? `FAIL\n- ${fails.join('\n- ')}` : 'PASS', r ? `| ${r.stats.ms} ms` : '');
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exitCode = failed ? 1 : 0;
