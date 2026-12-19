/** An image file (photo of a menu, a screenshot, a scanned page): OCR only. */
import sharp from 'sharp';
import { ocrImage, type OcrParagraph } from '../ocr.js';
import type { Block, ExtractOptions, InputFile, ReaderResult, Warning } from '../types.js';
import { ExtractError } from '../types.js';

export const LOW_CONFIDENCE = 60;

export const ocrBlocks = (paragraphs: OcrParagraph[], page?: number): Block[] =>
	paragraphs.map(p =>
		p.heading
			? { type: 'heading', level: p.heading, text: p.text, ...(page && { page }) }
			: { type: 'paragraph', text: p.text, ocr: true, confidence: p.confidence, ...(page && { page }) }
	);

export const readImage = async (file: InputFile, opts: ExtractOptions): Promise<ReaderResult> => {
	if (opts.ocr === 'off') return { blocks: [], warnings: [{ code: 'ocr_skipped', message: 'This is an image and OCR is off, so nothing was read.' }] };
	try {
		await sharp(file.buffer).metadata();
	} catch {
		throw new ExtractError('That image couldn’t be opened.');
	}
	const r = await ocrImage(file.buffer, opts.langs);
	const warnings: Warning[] = [];
	if (r.paragraphs.length && r.confidence < LOW_CONFIDENCE)
		warnings.push({ code: 'ocr_low_confidence', message: `The text was hard to read (confidence ${r.confidence}%). Check it before using it.` });
	return { blocks: ocrBlocks(r.paragraphs), warnings, ocrPages: 1, ocrMs: r.ms };
};
