/**
 * Document extraction (docs/doc-extraction): every file becomes one `Extraction`, whatever its format.
 * Phase 1 reads files without AI; Phase 2 (AI knowledge) reads only this shape, never the file.
 */

export const ENGINE = 'dx@0.6.0';

export type FileType = 'pdf' | 'docx' | 'doc' | 'xlsx' | 'xls' | 'csv' | 'json' | 'text' | 'image';

export type Block =
	| { type: 'heading'; level: 1 | 2 | 3 | 4; text: string; page?: number }
	| { type: 'paragraph'; text: string; page?: number; ocr?: boolean; confidence?: number }
	| { type: 'list'; ordered: boolean; items: string[]; page?: number }
	| { type: 'table'; header: string[]; rows: string[][]; caption?: string; page?: number; sheet?: string }
	| { type: 'kv'; pairs: { key: string; value: string }[]; page?: number }
	| { type: 'pagebreak'; page: number };

export type WarningCode =
	| 'scanned_page'
	| 'ocr_low_confidence'
	| 'ocr_skipped'
	| 'no_text'
	| 'garbled_text'
	| 'encrypted'
	| 'truncated_pages'
	| 'truncated_rows'
	| 'encoding_guessed'
	| 'bijoy_converted'
	| 'formula_without_value'
	| 'merged_cells'
	| 'images_skipped'
	| 'hidden_sheets'
	| 'truncated_sheets'
	| 'unsupported';

export type Warning = { code: WarningCode; message: string; page?: number; sheet?: string };

// source.pages: first and last page when the chunk runs over a page end.
export type Chunk = { id: string; heading: string[]; text: string; chars: number; source: { page?: number; pages?: [number, number]; sheet?: string; rows?: [number, number] } };

export type OcrMode = 'auto' | 'always' | 'off';
/** Tesseract language codes joined with '+': 'eng', 'ben', 'eng+ben'. */
export type OcrLangs = string;

export type ExtractOptions = {
	/** auto: OCR only pages with no text layer (and image files); always: every PDF page; off: never. */
	ocr?: OcrMode;
	langs?: OcrLangs;
	maxPages?: number;
	/** Called as pages are read (the job worker shows it as "page 7 of 20"). */
	onProgress?: (done: number, of: number, stage: string) => void;
};

export type Extraction = {
	engine: string;
	file: { name: string; type: FileType; bytes: number; sha256: string };
	meta: { title?: string; author?: string; created?: string; pages?: number; sheets?: string[]; language?: string };
	blocks: Block[];
	markdown: string;
	text: string;
	chunks: Chunk[];
	stats: { chars: number; words: number; blocks: number; tables: number; rows: number; ms: number; ocrPages: number; ocrMs: number };
	warnings: Warning[];
};

/** What a reader hands back; index.ts adds the rest. */
// bijoy: spans a reader already converted from Bijoy (PDF text drawn in SutonnyMJ).
export type ReaderResult = { blocks: Block[]; meta?: Extraction['meta']; warnings?: Warning[]; ocrPages?: number; ocrMs?: number; bijoy?: number };

export type InputFile = { buffer: Buffer; originalname: string; mimetype?: string };

export class ExtractError extends Error {
	constructor(message: string, public status = 400) {
		super(message);
	}
}

/** Engine limits (D5). */
export const LIMITS = { bytes: 20 * 1024 * 1024, pages: 500, sheets: 50, rows: 100_000 };
