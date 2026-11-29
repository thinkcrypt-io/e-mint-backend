/**
 * The text of a document uploaded on the Chatbot page (docs/chatbot D4): PDF (unpdf), Word .docx (mammoth), and
 * plain text, Markdown, CSV, JSON and HTML. It becomes a Chatbot knowledge article; the file itself isn't kept.
 */
import { plain } from './knowledge.js';

export const DOC_MAX_BYTES = 10 * 1024 * 1024;
/** One document's share of what the bot can read. */
export const DOC_MAX_CHARS = 60_000;

const TEXT = /\.(txt|md|markdown|csv|tsv|json|html?|xml)$/i;

export class DocError extends Error {}

export const documentText = async (file: { buffer: Buffer; originalname: string; mimetype?: string }) => {
	const name = String(file.originalname || 'document');
	let text = '';
	if (/\.pdf$/i.test(name) || file.mimetype === 'application/pdf') {
		// unpdf ships ESM-only types this project's module resolution can't see
		const { extractText, getDocumentProxy }: any = await import('unpdf' as string);
		try {
			const pdf = await getDocumentProxy(new Uint8Array(file.buffer));
			const out: any = await extractText(pdf, { mergePages: true });
			text = Array.isArray(out.text) ? out.text.join('\n') : String(out.text || '');
		} catch {
			throw new DocError('That PDF couldn’t be read. If it’s a scan, it has no text to take out.');
		}
	} else if (/\.docx$/i.test(name)) {
		const mammoth: any = await import('mammoth');
		try {
			text = (await (mammoth.default || mammoth).extractRawText({ buffer: file.buffer })).value;
		} catch {
			throw new DocError('That Word file couldn’t be read. Save it as .docx and try again.');
		}
	} else if (/\.doc$/i.test(name)) {
		throw new DocError('Old Word files (.doc) can’t be read. Save it as .docx or PDF and upload that.');
	} else if (TEXT.test(name) || String(file.mimetype || '').startsWith('text/')) {
		text = file.buffer.toString('utf8');
		if (/\.(html?|xml)$/i.test(name)) text = plain(text);
	} else {
		throw new DocError('Upload a PDF, Word (.docx), text, Markdown, CSV or HTML file.');
	}
	text = text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
	if (!text) throw new DocError('There’s no text in that file.');
	const trimmed = text.length > DOC_MAX_CHARS;
	return { title: name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Document', text: trimmed ? text.slice(0, DOC_MAX_CHARS) : text, trimmed, chars: Math.min(text.length, DOC_MAX_CHARS) };
};
