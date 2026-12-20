/**
 * PDF: the text layer through unpdf (pdf.js) read for layout (pdfLayout.ts, DX-02), and OCR for pages that have
 * none (scans, DX-01b).
 */
import { ocrImage } from '../ocr.js';
import type { Block, ExtractOptions, InputFile, ReaderResult, Warning } from '../types.js';
import { ExtractError, LIMITS } from '../types.js';
import { LOW_CONFIDENCE, ocrBlocks } from './image.js';
import { bodySize, dropRunningLines, headingSizes, joinLines, pageBlocks, readPageLines, unfoldColumns, type PageLines } from './pdfLayout.js';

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

	// Always looked at, so a scan is reported even with OCR off.
	const inspection = await unpdf.inspectPages(pdf).catch(() => null);

	// Pass 1: every page's lines (words with positions), so headers, footers and the body size are found document-wide.
	const pages: PageLines[] = [];
	for (let i = 0; i < max; i++) {
		opts.onProgress?.(i, max, 'layout');
		pages.push(await readPageLines(pdf, i + 1).catch(() => ({ page: i + 1, width: 0, height: 0, lines: [], chars: 0 })));
	}
	const isScan = (p: PageLines) => {
		const look = inspection?.pages?.[p.page - 1];
		const visible = look ? look.textLength - look.invisibleTextLength : p.chars;
		// A scan with a hidden OCR layer (rendering mode 3) already has its text: use it unless OCR is forced.
		return !!look && visible < SCAN_CHARS && look.imageCount > 0 && p.chars < SCAN_CHARS;
	};
	// Fonts without a character map give a text layer of junk (\u0000, U+FFFD, private-use codes): read those
	// pages like scans. Symbol-font bullets (U+F0xx) are private-use too, so it takes a real share of the page.
	const isGarbled = (p: PageLines) => {
		const all = p.lines.map(l => l.text).join('').replace(/\s/g, '');
		const bad = (all.match(/[\u0000-\u0008\u000E-\u001F\uFFFD\uE000-\uF8FF]/g) || []).length;
		return all.length >= SCAN_CHARS && bad / all.length > 0.05;
	};
	const garbled = new Set(pages.filter(p => !isScan(p) && isGarbled(p)).map(p => p.page));
	const textPages = pages.filter(p => !isScan(p) && !garbled.has(p.page));
	dropRunningLines(textPages);
	for (const p of textPages) unfoldColumns(p);
	const body = bodySize(textPages);
	const levels = headingSizes(textPages, body);

	// Pass 2: blocks, and OCR for scanned pages.
	const blocks: Block[] = [];
	let ocrPages = 0;
	let ocrMs = 0;
	const scanned: number[] = [];
	for (const p of pages) {
		const n = p.page;
		opts.onProgress?.(n - 1, max, 'pages');
		const scan = isScan(p);
		if (n > 1) blocks.push({ type: 'pagebreak', page: n });
		const junk = garbled.has(n);
		if (mode === 'always' || (mode === 'auto' && (scan || junk))) {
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
			if (scan) scanned.push(n);
			if (junk) warnings.push({ code: 'garbled_text', page: n, message: `Page ${n}’s text couldn’t be decoded (its fonts have no character map), so it was read with OCR.` });
			if (r.paragraphs.length && r.confidence < LOW_CONFIDENCE)
				warnings.push({ code: 'ocr_low_confidence', page: n, message: `Page ${n} was hard to read (confidence ${r.confidence}%). Check it before using it.` });
			continue;
		}
		if (scan) warnings.push({ code: 'ocr_skipped', page: n, message: `Page ${n} is a scan and OCR is off, so it wasn’t read.` });
		if (junk) warnings.push({ code: 'garbled_text', page: n, message: `Page ${n}’s text couldn’t be decoded (its fonts have no character map) and OCR is off, so it may be unreadable.` });
		const own = pageBlocks(p, body, levels);
		// A paragraph that runs on from the last page: no full stop there, a lower-case start here.
		const before = lastText(blocks);
		const first = own[0];
		if (before?.type === 'paragraph' && first?.type === 'paragraph' && !/[.!?:।]["'’”)\]]?$/u.test(before.text) && /^\p{Ll}/u.test(first.text)) {
			before.text = joinLines([before.text, first.text]);
			own.shift();
		}
		blocks.push(...own);
	}
	opts.onProgress?.(max, max, 'pages');
	if (scanned.length)
		warnings.push({ code: 'scanned_page', message: `${scanned.length === 1 ? `Page ${scanned[0]} is a scan` : `${scanned.length} pages are scans`}, read with OCR (pages ${compact(scanned)}).` });
	const bijoy = pages.reduce((n, p) => n + (p.bijoy || 0), 0);
	return { blocks, meta, warnings, ocrPages, ocrMs, ...(bijoy && { bijoy }) };
};

/** The last block that isn't a page break. */
const lastText = (blocks: Block[]) => {
	for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].type !== 'pagebreak') return blocks[i];
	return undefined;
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
