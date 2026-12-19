/**
 * PDF: the text layer through unpdf (pdf.js), and OCR for pages that have none (scans). DX-01b: pages are read as
 * text; DX-02 adds layout (headings by font size, tables by columns, headers/footers).
 */
import { ocrImage } from '../ocr.js';
import type { Block, ExtractOptions, InputFile, ReaderResult, Warning } from '../types.js';
import { ExtractError, LIMITS } from '../types.js';
import { LOW_CONFIDENCE, ocrBlocks } from './image.js';
import { textBlocks } from './paragraphs.js';

/** A page with fewer visible characters than this, and an image on it, is a scan. */
const SCAN_CHARS = 20;
/** Pages are drawn about this wide for OCR (≈ 240 DPI on A4). */
const RENDER_WIDTH = 2000;

export const readPdf = async (file: InputFile, opts: ExtractOptions): Promise<ReaderResult> => {
	// unpdf ships ESM-only types this project's module resolution can't see
	const unpdf: any = await import('unpdf' as string);
	let pdf: any;
	try {
		pdf = await unpdf.getDocumentProxy(new Uint8Array(file.buffer));
	} catch (e: any) {
		if (/password/i.test(String(e?.name || e?.message))) throw new ExtractError('That PDF is password-protected. Remove the password and upload it again.');
		throw new ExtractError('That PDF couldn’t be opened. It may be damaged.');
	}
	// Always closed after: pdf.js keeps every decoded page image until the document is destroyed (≈ 30 MB a scanned
	// PDF that never came back, so a long-running worker grew past its dyno's memory).
	try {
		return await readOpen(unpdf, pdf, opts);
	} finally {
		await Promise.resolve(pdf.destroy?.()).catch(() => {});
	}
};

const readOpen = async (unpdf: any, pdf: any, opts: ExtractOptions): Promise<ReaderResult> => {
	const warnings: Warning[] = [];
	const mode = opts.ocr || 'auto';
	const total: number = pdf.numPages;
	const max = Math.min(total, opts.maxPages || LIMITS.pages);
	if (total > max) warnings.push({ code: 'truncated_pages', message: `Only the first ${max} of ${total} pages were read.` });

	const meta: ReaderResult['meta'] = { pages: total };
	try {
		const { info } = await unpdf.getMeta(pdf);
		if (info?.Title) meta.title = String(info.Title).trim() || undefined;
		if (info?.Author) meta.author = String(info.Author).trim() || undefined;
		if (info?.CreationDate) meta.created = String(info.CreationDate);
	} catch {
		/* no metadata */
	}

	const { text: pages }: { text: string[] } = await unpdf.extractText(pdf, { mergePages: false });
	// Always looked at, so a scan is reported even with OCR off.
	const inspection = await unpdf.inspectPages(pdf).catch(() => null);

	const blocks: Block[] = [];
	let ocrPages = 0;
	let ocrMs = 0;
	const scanned: number[] = [];
	for (let i = 0; i < max; i++) {
		const n = i + 1;
		opts.onProgress?.(i, max, 'pages');
		const text = String(pages[i] || '');
		const look = inspection?.pages?.[i];
		const visible = look ? look.textLength - look.invisibleTextLength : text.replace(/\s/g, '').length;
		// A scan with a hidden OCR layer (rendering mode 3) already has its text: use it unless OCR is forced.
		const hasLayer = text.replace(/\s/g, '').length >= SCAN_CHARS;
		const isScan = !!look && visible < SCAN_CHARS && look.imageCount > 0 && !hasLayer;
		if (i > 0) blocks.push({ type: 'pagebreak', page: n });
		if (mode === 'always' || (mode === 'auto' && isScan)) {
			const page = await pdf.getPage(n);
			const width = page.getViewport({ scale: 1 }).width || 595;
			const scale = Math.min(4, Math.max(1, RENDER_WIDTH / width));
			let png: Uint8Array | null = await unpdf.renderPageAsImage(pdf, n, { canvasImport: () => import('@napi-rs/canvas' as string), scale });
			page.cleanup?.();
			const r = await ocrImage(png!, opts.langs);
			png = null;
			ocrPages += 1;
			ocrMs += r.ms;
			blocks.push(...ocrBlocks(r.paragraphs, n));
			if (isScan) scanned.push(n);
			if (r.paragraphs.length && r.confidence < LOW_CONFIDENCE)
				warnings.push({ code: 'ocr_low_confidence', page: n, message: `Page ${n} was hard to read (confidence ${r.confidence}%). Check it before using it.` });
			continue;
		}
		if (isScan) warnings.push({ code: 'ocr_skipped', page: n, message: `Page ${n} is a scan and OCR is off, so it wasn’t read.` });
		blocks.push(...textBlocks(text, n));
	}
	opts.onProgress?.(max, max, 'pages');
	if (scanned.length)
		warnings.push({ code: 'scanned_page', message: `${scanned.length === 1 ? `Page ${scanned[0]} is a scan` : `${scanned.length} pages are scans`}, read with OCR (pages ${compact(scanned)}).` });
	return { blocks, meta, warnings, ocrPages, ocrMs };
};

/** [1,2,3,5] → "1–3, 5" */
const compact = (pages: number[]) => {
	const out: string[] = [];
	for (let i = 0; i < pages.length; i++) {
		let j = i;
		while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
		out.push(j > i ? `${pages[i]}–${pages[j]}` : String(pages[i]));
		i = j;
	}
	return out.join(', ');
};
