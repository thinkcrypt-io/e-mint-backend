/**
 * OCR without AI (docs/doc-extraction, DX-01b): tesseract.js (WebAssembly Tesseract, LSTM) on the dyno, with
 * English and Bangla data shipped in node_modules (@tesseract.js-data/*, best_int) so nothing is downloaded at run
 * time. One worker per language set, made on first use and closed after a quiet spell to give the memory back
 * (the Basic dyno has 512 MB). Images are cleaned with sharp first: grey, normalised, scaled up when small.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import sharp from 'sharp';

const require = createRequire(import.meta.url);

export const OCR_LANGS = ['eng', 'ben'] as const;
export const DEFAULT_LANGS = 'eng+ben';
const IDLE_MS = 5 * 60 * 1000;
/** Tesseract reads best around 300 DPI; text this narrow is scaled up first. */
const MIN_WIDTH = 1600;
const MAX_WIDTH = 3000;

export type OcrParagraph = { text: string; confidence: number; heading?: 1 | 2 };
export type OcrResult = { text: string; confidence: number; paragraphs: OcrParagraph[]; ms: number };

/** Both languages' data in one folder, since a worker takes one langPath. Copied once per dyno boot. */
let dataDir: string | null = null;
const langDir = () => {
	if (dataDir) return dataDir;
	const dir = path.join(os.tmpdir(), 'mint-tessdata');
	fs.mkdirSync(dir, { recursive: true });
	for (const lang of OCR_LANGS) {
		const src = path.join(path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`)), '4.0.0_best_int', `${lang}.traineddata.gz`);
		const dest = path.join(dir, `${lang}.traineddata.gz`);
		if (!fs.existsSync(dest) || fs.statSync(dest).size !== fs.statSync(src).size) fs.copyFileSync(src, dest);
	}
	dataDir = dir;
	return dir;
};

export const cleanLangs = (langs?: string) => {
	const picked = String(langs || DEFAULT_LANGS)
		.split('+')
		.map(l => l.trim())
		.filter(l => (OCR_LANGS as readonly string[]).includes(l));
	return picked.length ? [...new Set(picked)].join('+') : DEFAULT_LANGS;
};

type Slot = { worker: Promise<any>; timer?: NodeJS.Timeout; busy: number };
const workers = new Map<string, Slot>();

const workerFor = (langs: string): Slot => {
	let slot = workers.get(langs);
	if (!slot) {
		const worker = (async () => {
			const { createWorker, OEM }: any = await import('tesseract.js' as string);
			const cache = path.join(os.tmpdir(), 'mint-tesscache');
			fs.mkdirSync(cache, { recursive: true });
			return createWorker(langs.split('+'), OEM.LSTM_ONLY, { langPath: langDir(), cachePath: cache, gzip: true, logger: () => {} });
		})();
		slot = { worker, busy: 0 };
		workers.set(langs, slot);
		// A worker that failed to start is dropped, so the next call tries again.
		worker.catch(() => workers.delete(langs));
	}
	return slot;
};

const release = (langs: string, slot: Slot) => {
	slot.busy -= 1;
	if (slot.timer) clearTimeout(slot.timer);
	if (slot.busy > 0) return;
	slot.timer = setTimeout(async () => {
		if (slot.busy > 0 || workers.get(langs) !== slot) return;
		workers.delete(langs);
		try {
			await (await slot.worker).terminate();
		} catch {
			/* already gone */
		}
	}, IDLE_MS);
	slot.timer.unref?.();
};

/**
 * Grey PNG at a width Tesseract reads well, contrast stretched from the darkest to the lightest pixel. Not the
 * default 1%–99% stretch: on a mostly blank page the text is under 1% of the pixels, so that turned the paper black.
 */
export const prepareImage = async (input: Buffer | Uint8Array) => {
	const img = sharp(Buffer.from(input), { failOn: 'none' }).rotate();
	const { width = 0 } = await img.metadata();
	const target = width && width < MIN_WIDTH ? MIN_WIDTH : width > MAX_WIDTH ? MAX_WIDTH : 0;
	return (target ? img.resize({ width: target }) : img).flatten({ background: '#ffffff' }).grayscale().normalise({ lower: 0, upper: 100 }).png().toBuffer();
};

const tidy = (s: string) =>
	String(s || '')
		.replace(/\r/g, '')
		.replace(/[ \t]+/g, ' ')
		.replace(/ *\n */g, '\n')
		.trim();

/** OCR one image. Paragraphs come from Tesseract's own layout analysis, in reading order. */
export const ocrImage = async (input: Buffer | Uint8Array, langs?: string): Promise<OcrResult> => {
	const started = Date.now();
	const key = cleanLangs(langs);
	const png = await prepareImage(input);
	const slot = workerFor(key);
	slot.busy += 1;
	try {
		const worker = await slot.worker;
		const { data }: any = await worker.recognize(png, {}, { text: true, blocks: true });

		const paragraphs = layout(data);
		return { text: tidy(data?.text), confidence: Math.round(Number(data?.confidence) || 0), paragraphs, ms: Date.now() - started };
	} finally {
		release(key, slot);
	}
};

type Line = { text: string; height: number; confidence: number; para: number };

/**
 * Tesseract's paragraphs, re-cut by line height: a line clearly taller than the page's usual line is a heading
 * (level 1 for the tallest size), even when Tesseract put it in the paragraph above. A paragraph's other lines are
 * one sentence wrapped by the page width, so they're joined back.
 */
const layout = (data: any): OcrParagraph[] => {
	const lines: Line[] = [];
	let para = 0;
	for (const block of data?.blocks || [])
		for (const p of block?.paragraphs || []) {
			para += 1;
			for (const l of p?.lines || []) {
				const text = tidy(l.text);
				if (!text) continue;
				// Tesseract's row height (x-height + ascenders + descenders) is steady across a line's letters; the box isn't.
				const height = Number(l.rowAttributes?.rowHeight) || Math.max(0, Number(l.bbox?.y1) - Number(l.bbox?.y0)) || 0;
				lines.push({ text, height, confidence: Number(l.confidence) || 0, para });
			}
		}
	if (!lines.length) return [];
	const sorted = lines.map(l => l.height).sort((a, b) => a - b);
	const body = sorted[Math.floor(sorted.length / 2)] || 1;
	const tallest = sorted[sorted.length - 1];
	const isHeading = (l: Line) => l.height > body * 1.3 && l.text.length <= 120;
	const out: OcrParagraph[] = [];
	let cur: Line[] = [];
	const flush = () => {
		if (!cur.length) return;
		const text = cur
			.map(l => l.text)
			.join('\n')
			.replace(/-\n(?=\p{Ll})/gu, '')
			.replace(/\n/g, ' ');
		out.push({ text, confidence: Math.round(cur.reduce((n, l) => n + l.confidence, 0) / cur.length) });
		cur = [];
	};
	for (const l of lines) {
		if (isHeading(l)) {
			flush();
			const prev = out[out.length - 1];
			// A heading wrapped onto two lines stays one heading.
			if (prev?.heading && (prev as any)._para === l.para) prev.text += ` ${l.text}`;
			else out.push(Object.assign({ text: l.text, confidence: Math.round(l.confidence), heading: (l.height >= tallest * 0.9 ? 1 : 2) as 1 | 2 }, { _para: l.para }));
			continue;
		}
		if (cur.length && cur[cur.length - 1].para !== l.para) flush();
		cur.push(l);
	}
	flush();
	return out.map(({ text, confidence, heading }) => ({ text, confidence, ...(heading && { heading }) }));
};

/** For tests and shutdown: close every worker now. */
export const closeOcr = async () => {
	const all = [...workers.values()];
	workers.clear();
	await Promise.all(all.map(async s => (await s.worker.catch(() => null))?.terminate?.()));
};
