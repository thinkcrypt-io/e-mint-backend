/**
 * Bijoy → Unicode (docs/doc-extraction DX-06). Bangla typed with the Bijoy keyboard in SutonnyMJ-style fonts is
 * stored as Latin letters and symbols ("Avgvi †mvbvi evsjv" for আমার সোনার বাংলা); it reads as nonsense without the
 * font. After a reader has made its blocks, `fixBijoy` finds such text and converts it, with `bijoy_converted`.
 *
 * The letters are converted by the `bijoy2unicode` package (MIT, pure TS); deciding *what* is Bijoy is ours, since
 * its own check flags any text with a curly quote or an accent. Word by word:
 * - **strong**: a Bijoy symbol inside or at the start of a word (†mvbvi, KZ©vi, e¨w³MZ), or a word mixing cases the
 *   way Bijoy does and English doesn't (wcZvi, ivRkvnx);
 * - **English**: a common English word, or a plainly English-looking one (enough vowels, no inner capitals);
 * - **weak**: anything else ("bvg", "Kwig"): Bijoy only in a file already shown to be Bijoy.
 * A text is converted when its words lean Bijoy; in a mixed sentence only the Bijoy words are. The file counts as
 * Bijoy when a Bijoy font is named in it (SutonnyMJ, …MJ, Bijoy) or three texts are strongly Bijoy; then weak texts
 * (a column of names) are converted too. Digits stay 0–9 so phone numbers and amounts stay searchable.
 */
import { convertBijoyToUnicode } from 'bijoy2unicode';
import type { Block } from './types.js';

const BN = /[\u0980-\u09FF]/;
// Symbols Bijoy uses for vowel signs and conjuncts. Accented letters (é, ü) are left out: they are real Latin text.
const MARK = /[\u0080-\u00BF\u00CD\u00D7\u00E6\u00F7\u00FF\u0152\u0153\u0160\u0161\u0178\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u2122]/;
// Of those, the ones English puts next to letters (Don’t, well—known, wait…, 25°C, Brand™, £5, Café·Bar) are no sign
// on their own; © ° µ × count only with letters on both sides (Kg©KZ©vi).
const EVERYDAY = /[\u00A0\u00AD\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u2122\u00AE\u00A3\u20AC\u00A2\u00A5\u00A7\u00B6\u00B7\u2022]/;
const BOTH_SIDES = /[\u00A9\u00B0\u00B5\u00D7\u00F7]/;
// Other accented letters are Bijoy too (Avãyj = আব্দুল) but also French and Spanish (Café, José): weak on their own.
const ACCENT = /[\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FE]/;
const LEAD = /^[\u2020\u2021\u02C6\u2030]/; // †, ‡ (ে), ˆ, ‰ (ৈ) come before the letter they follow in speech
const COMMON = new Set(
	(
		'a an the and or but if of to in on at by for from with as is are was were be been being am do does did done have has had not no yes ' +
		'this that these those it its he she they we you i me my our your his her their them us who what when where why how which ' +
		'all any some each every one two three four five six seven eight nine ten first last new old good best more most less ' +
		'name names date time day days year month phone mobile email address city road house area total amount price paid due ' +
		'number no. id code type status note notes remarks description item items qty quantity unit rate cost balance account ' +
		'bank branch office company ltd limited member members list page report sheet table form father mother son daughter wife ' +
		'husband village post district division upon thana union ward present permanent signature sign ' +
		'dhaka chittagong chattogram khulna rajshahi sylhet barisal barishal rangpur mymensingh bangladesh ' +
		'mr mrs ms dr md mohammad muhammad bkash nagad rocket upay sslcommerz steadfast pathao redx paperfly ' +
		'please thank thanks dear sir madam regards will can may must should would could shall about after before into over under up down out ' +
		'here there then than so such only also just very well per via vs etc ok'
	).split(/\s+/),
);

/** A Bijoy symbol next to a letter: e¨w³MZ, msµvšÍ. */
const bijoySymbol = (w: string) => {
	const ch = [...w];
	return ch.some((c, i) => {
		if (!MARK.test(c) || EVERYDAY.test(c)) return false;
		const before = /[A-Za-z`]/.test(ch[i - 1] || '') || MARK.test(ch[i - 1] || '');
		const after = /[A-Za-z`]/.test(ch[i + 1] || '') || MARK.test(ch[i + 1] || '');
		return BOTH_SIDES.test(c) ? before && after : before || after;
	});
};

// latin: reads like a Latin word (enough vowels) but isn't a known one: Rahim, or Bijoy's Avey (আবু).
type Kind = 'strong' | 'english' | 'latin' | 'weak' | 'none';

const letters = (w: string) => w.replace(/[^A-Za-z]/g, '');

/** One whitespace-separated word. */
const wordKind = (w: string): Kind => {
	if (!/[A-Za-z]/.test(w) && !MARK.test(w)) return 'none'; // digits, punctuation
	if (/^(https?:|www\.|mailto:)|@[\w-]+\.\w|^[\w.-]+\.(com|org|net|bd|io|gov|edu)\b/i.test(w)) return 'english';
	const core = w.replace(/^[("'\[]+|[)"'\],.;:!?]+$/g, '');
	if (BN.test(core)) return 'none';
	// Codes, ids, links and paths: Bijoy's only ASCII letters besides A–Z are _ ` ~ | & ^ (থ দ ূ । ্ ্ব). A number
	// before a word is Bijoy too (10wU = ১০টি, 2020mv‡j), but not a digit straight after a letter (x86) or between letters.
	if (/[A-Za-z][0-9]|[0-9][^\s]*[A-Za-z][^\s]*[0-9]|[\/=%:@#{}<>()\[\]+*$]|^[A-Za-z]{2,}(_[A-Za-z]{2,})+$/.test(core)) return 'english';
	const l = letters(core);
	if (/[A-Za-z]/.test(core) && (LEAD.test(core) || bijoySymbol(core))) return 'strong';
	// ` (দ) and ~ (ূ) inside a word: e`kvi, f~wg. English doesn't write them there.
	if (/[A-Za-z]`|`[A-Za-z]|[A-Za-z]~[A-Za-z]/.test(core)) return 'strong';
	if (!l) return MARK.test(core) ? 'weak' : 'none';
	if (COMMON.has(core.toLowerCase()) || COMMON.has(l.toLowerCase())) return 'english';
	if (ACCENT.test(core)) return 'weak';
	const vowels = (l.match(/[aeiouyAEIOUY]/g) || []).length / l.length;
	// Bijoy's inner capitals: wcZvi, ivRkvnx, PvKzix. English ones (JavaScript, YouTube, iPhone, McDonald) have vowels.
	if (/[a-z`][A-Z]/.test(l) && !/[A-Za-z]\.[A-Za-z]/.test(core) && vowels < 0.3 && /[vwxZ`_~]/.test(core) && !/^[A-Z]{2,}[a-z]*s?$/.test(l)) return 'strong';
	// Bijoy's "v" (া) after a consonant, in pairs English never writes: bvg (নাম), eiwkvj (বরিশাল), Zvi (তার).
	if (l.length >= 3 && !/^[A-Z]+$/.test(l) && /(?<![oO])bv|[cfgjkmpqwxzKLMNPRSTUWXYZ_]v|v[bcfghjkmpqwxzKLMNPRZ]|^w[bcdfgjklmnpqstvxzA-Z`_]/.test(core)) return 'strong';
	if (/^[A-Z]+$/.test(l) && l.length >= 2 && l.length <= 5) return 'english'; // VAT, NID, BDT
	if (vowels >= 0.3) return 'latin';
	return 'weak';
};

/** How a whole text leans: its words' kinds counted. */
const lean = (s: string) => {
	const c = { strong: 0, english: 0, latin: 0, weak: 0 };
	for (const w of s.split(/\s+/)) {
		const k = wordKind(w);
		if (k !== 'none') c[k]++;
	}
	return c;
};

const toAsciiDigits = (s: string) => s.replace(/[০-৯]/g, d => String(d.charCodeAt(0) - 0x09e6));
/** Bijoy text → Unicode (ASCII digits kept). */
// Two keys the package maps differently from SutonnyMJ, checked against a hand-verified file: ø is ্ল (l-fola), œ is ন্ন.
export const convert = (s: string) =>
	toAsciiDigits(convertBijoyToUnicode(s.replace(/ø/g, '\uE001').replace(/œ/g, '\uE002')))
		.replace(/\uE001/g, '\u09CD\u09B2')
		.replace(/\uE002/g, '\u09A8\u09CD\u09A8')
		.replace(/[\u0080-\u009F]/g, '') // stray control bytes old files carry
		.normalize('NFC');

/**
 * Converts the Bijoy words of one text. `loose` means the file is Bijoy (its font, or many Bijoy texts): then weak
 * words convert on their own, and in a text that has a Bijoy word, Latin-looking words (Avey = আবু) do too.
 */
const fixText = (s: string, loose: boolean): string => {
	if (!s || BN.test(s) || !/[A-Za-z\u0080-\u2122]/.test(s)) return s;
	if (/^\W*[A-Za-z]\W*$/.test(s)) return s; // a lone letter (B, C — options, columns) stays
	const c = lean(s);
	const latinIsBijoy = loose && c.strong > 0;
	const english = c.english + (latinIsBijoy ? 0 : c.latin);
	if (!c.strong && !(loose && c.weak)) return s;
	if (!english || c.strong >= english * 3) return convert(s);
	if (!c.strong) return s; // weak words next to English ones stay: the text is English with a name or two
	// Mixed: split at English words; each stretch between them that holds a Bijoy word converts whole
	// (weak words, digits and single letters such as I = ও go with their neighbours).
	const parts = s.split(/(\s+)/);
	const isEnglish = (p: string) => {
		if (!p.trim() || /^[A-Z]$/.test(p)) return false;
		const k = wordKind(p);
		return k === 'english' || (k === 'latin' && !latinIsBijoy);
	};
	let out = '';
	let i = 0;
	while (i < parts.length) {
		if (isEnglish(parts[i])) {
			out += parts[i++];
			continue;
		}
		let j = i;
		while (j < parts.length && !isEnglish(parts[j])) j++;
		const stretch = parts.slice(i, j).join('');
		const core = stretch.trim();
		const hasBijoy = parts.slice(i, j).some(p => p.trim() && wordKind(p) === 'strong');
		out += hasBijoy && core ? stretch.replace(core, convert(core)) : stretch;
		i = j;
	}
	return out;
};

/** Every string of a block, rewritten by `f` (a copy; the block itself is left alone). */
const strings = (b: Block, f: (s: string) => string): Block => {
	switch (b.type) {
		case 'heading':
		case 'paragraph':
			return { ...b, text: f(b.text) };
		case 'list':
			return { ...b, items: b.items.map(f) };
		case 'table':
			return { ...b, header: b.header.map(f), rows: b.rows.map(r => r.map(f)), ...(b.caption && { caption: f(b.caption) }) };
		case 'kv':
			return { ...b, pairs: b.pairs.map(p => ({ key: f(p.key), value: f(p.value) })) };
		default:
			return b;
	}
};

/** Bijoy fonts by name: SutonnyMJ and the other …MJ faces (TonnyMJ, SulekhaMJ). Not "Bijoy" itself: it is a common name. */
export const bijoyFontNamed = (text: string) => /Sutonny|[A-Z][A-Za-z]+O?MJ\b/.test(text);

export const fixBijoy = (blocks: Block[], fontHint = false): { blocks: Block[]; converted: number } => {
	let strongTexts = 0; // texts that are mostly Bijoy
	let leadTexts = 0; // texts with a word that opens with Bijoy's †/‡ (ে) and reads as Bijoy: real Bijoy prose is full of them
	let lettered = 0;
	for (const b of blocks)
		strings(b, s => {
			if (s && !BN.test(s) && /[A-Za-z]/.test(s)) {
				lettered++;
				const c = lean(s);
				if (c.strong && c.strong >= (c.english + c.latin) * 0.5) strongTexts++;
				if (s.split(/\s+/).some(w => LEAD.test(w) && wordKind(w) === 'strong')) leadTexts++;
			}
			return s;
		});
	// Without the font, a file must show it: a †-word, or a fifth of its texts in Bijoy (ids and codes don't count).
	if (!fontHint && !leadTexts && !(strongTexts >= 3 && strongTexts >= lettered * 0.2)) return { blocks, converted: 0 };
	const loose = fontHint || strongTexts >= Math.min(3, Math.max(1, Math.ceil(lettered * 0.1)));
	let converted = 0;
	const out = blocks.map(b =>
		strings(b, s => {
			const t = fixText(s, loose);
			if (t !== s) converted++;
			return t;
		}),
	);
	return { blocks: out, converted };
};

/**
 * Whether the file names a Bijoy font: an Office zip's font table and styles, or for other files (.doc, .xls, PDF,
 * text) their raw bytes read as Latin-1 and as UTF-16 (Office binary files store font names in either).
 */
export const bijoyFontHint = async (buffer: Buffer): Promise<boolean> => {
	if (buffer.subarray(0, 4).toString('hex') === '504b0304') {
		try {
			const JSZip: any = (await import('jszip')).default;
			const zip = await JSZip.loadAsync(buffer);
			for (const name of ['word/fontTable.xml', 'word/styles.xml', 'xl/styles.xml']) {
				const f = zip.file(name);
				if (f && bijoyFontNamed(await f.async('string'))) return true;
			}
		} catch {}
		return false;
	}
	const head = buffer.subarray(0, 8 * 1024 * 1024);
	return bijoyFontNamed(head.toString('latin1')) || bijoyFontNamed(head.toString('utf16le')) || bijoyFontNamed(head.subarray(1).toString('utf16le'));
};
