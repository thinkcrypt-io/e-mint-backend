/**
 * The document extraction engine (docs/doc-extraction). `extract(file)` reads any supported file into one
 * `Extraction` without AI: blocks, Markdown, text, knowledge chunks, stats and warnings.
 *
 * Readers so far: PDF (layout from the text layer, OCR for scans), images (OCR), Word (.docx, .doc), Excel (.xlsx,
 * .xls), text/Markdown. DX-05 adds CSV and JSON.
 */
import crypto from 'crypto';
import { cleanLangs } from './ocr.js';
import { toChunks, toMarkdown, toText } from './output.js';
import { readImage } from './readers/image.js';
import { readPdf } from './readers/pdf.js';
import { readSheet } from './readers/sheet.js';
import { readDoc, readDocx, readWordHtml } from './readers/word.js';
import { textBlocks } from './readers/paragraphs.js';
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

const NOT_YET: Partial<Record<FileType, string>> = {
	csv: 'CSV files are read from DX-05.',
	json: 'JSON files are read from DX-05.',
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
	else if (type === 'text') r = { blocks: textBlocks(file.buffer.toString('utf8'), undefined, true) };
	else throw new ExtractError(NOT_YET[type] || 'That file type isn’t read yet.');

	const blocks = r.blocks;
	const warnings = [...(r.warnings || [])];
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
