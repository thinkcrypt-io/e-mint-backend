// Checks DX-06 (Bangla typed in Bijoy → Unicode): `npx tsc` first, then
// `node test/fixtures/doc-extraction/check-bijoy.mjs [md|write]`. The files are made by make-bijoy.mjs;
// bijoy.expect.json holds each file's Markdown and warning codes. english.md must come back unchanged.
import fs from 'fs';
const { extract } = await import('../../../dist/library/functions/extract/index.js');
const file = new URL('./bijoy.expect.json', import.meta.url);
const dir = new URL('./bijoy/', import.meta.url).pathname;
const mode = process.argv[2];
const ex = mode === 'write' ? {} : JSON.parse(fs.readFileSync(file, 'utf8'));
const names = mode === 'write' ? fs.readdirSync(dir).sort() : Object.keys(ex);
let failed = 0;
for (const name of names) {
	const r = await extract({ buffer: fs.readFileSync(dir + name), originalname: name });
	const got = { warnings: r.warnings.map(w => w.code), markdown: r.markdown };
	if (mode === 'write') {
		ex[name] = got;
		continue;
	}
	if (mode === 'md') console.log(r.markdown, '\n');
	const fails = [];
	if (got.markdown !== ex[name].markdown) fails.push(`markdown:\n${got.markdown}`);
	if (JSON.stringify(got.warnings) !== JSON.stringify(ex[name].warnings)) fails.push(`warnings ${got.warnings}`);
	if (name === 'english.md' && got.markdown.trim() !== fs.readFileSync(dir + name, 'utf8').trim()) fails.push('English text changed');
	failed += fails.length;
	console.log(name.padEnd(14), fails.length ? `FAIL\n- ${fails.join('\n- ')}` : 'PASS', `| ${r.stats.ms} ms`);
}
if (mode === 'write') fs.writeFileSync(file, JSON.stringify(ex, null, '\t') + '\n'), console.log('wrote', names.length);
else console.log(failed ? `${failed} FAILED` : 'ALL PASS');
