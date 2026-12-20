/**
 * The document extraction engine (docs/doc-extraction). `extract(file)` reads any supported file into one
 * `Extraction` without AI: blocks, Markdown, text, knowledge chunks, stats and warnings.
 *
 * Readers: PDF (layout from the text layer, OCR for scans), images (OCR), Word (.docx, .doc), Excel (.xlsx, .xls),
 * CSV / TSV, JSON / JSON Lines, text / Markdown.
 */
import crypto from 'crypto';
import { bijoyFontHint, fixBijoy } from './bijoy.js';
import { cleanLangs } from './ocr.js';
import { toChunks, toMarkdown, toText } from './output.js';
import { readImage } from './readers/image.js';
import { readPdf } from './readers/pdf.js';
import { readSheet } from './readers/sheet.js';
import { readCsv, readJson, readText } from './readers/text.js';
import { readDoc, readDocx, readWordHtml } from './readers/word.js';
import type { ExtractOptions, Extraction, FileType, InputFile, ReaderResult } from './types.js';
import { ENGINE, ExtractError, LIMITS } from './types.js';

export * from './types.js';
export { closeOcr, OCR_LANGS, DEFAULT_LANGS } from './ocr.js';

const EXT: Record<string, FileType> = {
	pdf: 'pdf',
	docx: 'docx',
	doc: 'doc',
	xlsx: 'xlsx',
	xlsm: 'xlsx',
	xls: 'xls',
	csv: 'csv',
	tsv: 'csv',
	json: 'json',
	jsonl: 'json',
	ndjson: 'json',
	txt: 'text',
	md: 'text',
	markdown: 'text',
	png: 'image',
	jpg: 'image',
	jpeg: 'image',
	webp: 'image',
	tif: 'image',
	tiff: 'image',
	bmp: 'image',
	gif: 'image',
};

/** The file's type from its first bytes, falling back to its extension. */
export const detectType = (file: InputFile): FileType | null => {
	const b = file.buffer;
	const ext = String(file.originalname || '').split('.').pop()?.toLowerCase() || '';
	const byExt = EXT[ext] || null;
	const hex = b.subarray(0, 8).toString('hex');
	if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
	if (hex.startsWith('89504e47') || hex.startsWith('ffd8ff') || hex.startsWith('47494638') || hex.startsWith('49492a00') || hex.startsWith('4d4d002a') || hex.startsWith('424d')) return 'image';
	if (hex.startsWith('52494646') && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image';
	// Office files are zips (docx/xlsx) or OLE (doc/xls): the extension says which. A .docx renamed .doc is still a zip.
	if (hex.startsWith('504b0304')) return byExt === 'docx' || byExt === 'xlsx' ? byExt : byExt === 'doc' ? 'docx' : byExt === 'xls' ? 'xlsx' : null;
	if (hex.startsWith('d0cf11e0')) {
		// A password-protected .docx/.xlsx is an OLE file holding the encrypted zip.
		if (byExt === 'docx' || byExt === 'xlsx') throw new ExtractError('That file is password-protected. Remove the password in Word or Excel and upload it again.');
		return byExt === 'doc' || byExt === 'xls' ? byExt : null;
	}
	if (b.subarray(0, 5).toString('latin1') === '{\\rtf') throw new ExtractError('That file is in RTF, not Word. Open it in Word and save it as .docx, then upload it again.');
	return byExt;
};

/** HTML (Word's "Save as Web Page", many systems' exports) named .doc. */
const isHtml = (b: Buffer) => /^(?:\ufeff)?\s*(?:<!doctype html|<html|<\?xml[^>]*>\s*<html|<meta)/i.test(b.subarray(0, 512).toString('utf8'));

export const extract = async (file: InputFile, opts: ExtractOptions = {}): Promise<Extraction> => {
	const started = Date.now();
	if (!file?.buffer?.length) throw new ExtractError('The file is empty.');
	if (file.buffer.length > LIMITS.bytes) throw new ExtractError(`That file is over ${LIMITS.bytes / 1024 / 1024} MB.`);
	const type = detectType(file);
	if (!type) throw new ExtractError('Upload a PDF, Word, Excel, CSV, JSON, text or image file.');
	// DOC_OCR=off turns OCR off on a server without the memory for it (≈ 300–400 MB while it runs).
	const ocrOff = String(process.env.DOC_OCR || '').toLowerCase() === 'off';
	const options: ExtractOptions = { ocr: ocrOff ? 'off' : opts.ocr || 'auto', langs: cleanLangs(opts.langs), maxPages: opts.maxPages, onProgress: opts.onProgress };

	let r: ReaderResult;
	if (type === 'pdf') r = await readPdf(file, options);
	else if (type === 'image') r = await readImage(file, options);
	else if (type === 'docx') r = await readDocx(file);
	else if (type === 'doc') r = isHtml(file.buffer) ? await readWordHtml(file) : await readDoc(file);
	else if (type === 'xlsx' || type === 'xls') r = await readSheet(file);
	else if (type === 'csv') r = await readCsv(file);
	else if (type === 'json') r = await readJson(file);
	else if (type === 'text') r = await readText(file);
	else throw new ExtractError('That file type isn’t read yet.');

	const warnings = [...(r.warnings || [])];
	// Bangla typed in Bijoy (SutonnyMJ) → Unicode. OCR output is Unicode already. PDFs convert span by span as they
	// are read (by each span's font); Word and Excel name their fonts once for the whole file, so for them a Bijoy
	// font lets weak words convert too. Text files carry no fonts (and a name like Bijoy is just a name).
	let blocks = r.blocks;
	if (type !== 'image') {
		const hint = ['docx', 'doc', 'xlsx', 'xls'].includes(type) && (await bijoyFontHint(file.buffer));
		const fixed = fixBijoy(blocks, hint);
		const places = fixed.converted + (r.bijoy || 0);
		if (fixed.converted) {
			blocks = fixed.blocks;
			if (r.meta?.title) r.meta.title = (fixBijoy([{ type: 'paragraph', text: r.meta.title }], hint).blocks[0] as { text: string }).text;
		}
		if (places)
			warnings.push({ code: 'bijoy_converted', message: `Bangla typed in Bijoy (SutonnyMJ) was converted to Unicode in ${places.toLocaleString('en')} ${places === 1 ? 'place' : 'places'}. Old Bijoy files sometimes carry typing quirks: check names.` });
	}

	if (ocrOff && warnings.some(w => w.code === 'ocr_skipped')) warnings.push({ code: 'ocr_skipped', message: 'OCR is turned off on this server (DOC_OCR=off).' });
	const text = toText(blocks);
	if (!text && !warnings.some(w => w.code === 'ocr_skipped')) warnings.push({ code: 'no_text', message: 'No text was found in this file.' });
	const tables = blocks.filter(b => b.type === 'table');
	return {
		engine: ENGINE,
		file: { name: String(file.originalname || 'document'), type, bytes: file.buffer.length, sha256: crypto.createHash('sha256').update(file.buffer).digest('hex') },
		meta: r.meta || {},
		blocks,
		markdown: toMarkdown(blocks),
		text,
		chunks: toChunks(blocks),
		stats: {
			chars: text.length,
			words: text ? text.split(/\s+/).filter(Boolean).length : 0,
			blocks: blocks.filter(b => b.type !== 'pagebreak').length,
			tables: tables.length,
			rows: tables.reduce((n, t: any) => n + t.rows.length, 0),
			ms: Date.now() - started,
			ocrPages: r.ocrPages || 0,
			ocrMs: r.ocrMs || 0,
		},
		warnings,
	};
};
