# Document extraction (Hades knowledge from files)

Drafted 2026-12-19. Work orders: [WORK_ORDERS.md](WORK_ORDERS.md).

A business hands Hades its files: a price list in Excel, a brochure PDF, a policy in Word, a product export in CSV or
JSON. Hades must know what is in them.

- **Phase 1: read the file without AI.** Every supported file becomes the same structured result: headings,
  paragraphs, lists, tables and key–value pairs, plus clean Markdown and ready-to-use knowledge chunks. It is
  deterministic: the same file always gives the same output, at no token cost.
- **Phase 2: build the knowledge base with AI.** An AI model reads Phase 1's output and writes knowledge articles
  and Q&As. Hades AI, priced in credits, or the business's own key.

It is built and tested on the super admin first (`/doc-extraction` in `admin`). It reaches the Hades panel only
after Phase 1 passes there.

## What exists today

`library/functions/chatbot/documents.ts` (the Chatbot page's `POST /documents`) flattens a PDF (unpdf) or a .docx
(mammoth) to one plain string, or reads txt/md/csv/json/html as-is. It has no structure, no tables, no Excel and no
old .doc, and it cuts at 60,000 characters. The new engine replaces it, and `/documents` is moved onto the engine
in DX-09.

## Decisions (proposed, the user to confirm)

| # | Decision |
|---|---|
| D1 | One engine, `library/functions/extract/`, with one reader per format and one output shape (`Extraction`, below). Callers never see a format's library. |
| D2 | Phase 1 uses no AI and no network: pure Node libraries on the dyno. |
| D3 | Formats in Phase 1: PDF, DOCX, DOC, XLSX, XLS, CSV/TSV, JSON, TXT/MD and images (PNG, JPG, WebP, TIFF, BMP, GIF). HTML and PPTX are later. |
| D4 | **OCR is in Phase 1** (the user's call, 2026-12-19): scanned PDF pages and image files are read with tesseract.js, English + Bangla, no AI. A PDF page is OCR'd only when it has no text layer (`ocr: 'auto'`); `'always'` and `'off'` exist for testing. `DOC_OCR=off` turns it off on a server without the memory (see OCR below). |
| D5 | Limits: 20 MB a file, 500 PDF pages, 50 sheets, 100,000 spreadsheet rows. Past a limit: stop, keep what was read, add a warning. |
| D6 | The super admin keeps each run (`DocExtraction`: file name, type, size, time taken, result, warnings) so results can be compared across engine versions. The file itself goes to S3 under `doc-extraction/` so a run can be re-run; tenants' files later follow the project's own media rules. |
| D7 | Every result carries `engine: 'dx@<version>'`, so a later engine change can re-run old files and show what changed. |
| D8 | Phase 2 never reads the raw file, only Phase 1's `Extraction`. That keeps AI cost down and lets AI and non-AI results be compared side by side. |

## The output (`Extraction`)

```ts
type Extraction = {
	engine: string;                 // 'dx@1.0.0'
	file: { name: string; type: 'pdf' | 'docx' | 'doc' | 'xlsx' | 'xls' | 'csv' | 'json' | 'text'; bytes: number; sha256: string };
	meta: { title?: string; author?: string; created?: string; pages?: number; sheets?: string[]; language?: string };
	blocks: Block[];                // the document in reading order
	markdown: string;               // the blocks as Markdown (the human-readable result)
	text: string;                   // the blocks as plain text
	chunks: Chunk[];                // knowledge-ready pieces (DX-07)
	stats: { chars: number; words: number; blocks: number; tables: number; rows: number; ms: number };
	warnings: { code: string; message: string; page?: number; sheet?: string }[];
};
type Block =
	| { type: 'heading'; level: 1 | 2 | 3 | 4; text: string; page?: number }
	| { type: 'paragraph'; text: string; page?: number }
	| { type: 'list'; ordered: boolean; items: string[]; page?: number }
	| { type: 'table'; header: string[]; rows: string[][]; caption?: string; page?: number; sheet?: string }
	| { type: 'kv'; pairs: { key: string; value: string }[]; page?: number }   // "Phone: 017…", JSON objects
	| { type: 'pagebreak'; page: number };
type Chunk = { id: string; heading: string[]; text: string; chars: number; source: { page?: number; pages?: [number, number]; sheet?: string; rows?: [number, number] } };
```

Warning codes: `scanned_page`, `ocr_low_confidence`, `ocr_skipped`, `no_text`, `encrypted`, `truncated_pages`, `truncated_rows`, `encoding_guessed`,
`bijoy_converted`, `formula_without_value`, `merged_cells`, `password_protected`.

## How each format is read (Phase 1)

| Format | Library | How |
|---|---|---|
| PDF | **unpdf** (pdf.js), already installed | Per page `getTextContent()` gives each text run with its position and font size. Lines are rebuilt from y-positions. **Headings** are lines in a font clearly bigger than the body (the body size is the page's most common size) or bold short lines. **Lists** are lines starting with •, –, 1., a). **Tables** are runs of lines whose words line up in the same x-columns. Repeated top and bottom lines (headers, footers, page numbers) are removed. A page with no text but with images = `scanned_page`. Metadata via `getMetadata()`. |
| DOCX | **mammoth**, already installed | `convertToHtml` (not raw text) keeps headings, lists and tables; the HTML is walked into blocks with **htmlparser2** (lighter than cheerio, which isn't needed). See § Word (DX-03). |
| DOC (Word 97–2003) | **word-extractor** (new, MIT, pure JS) | Body text without styles: table rows, list items and guessed headings, footnotes at the end. Headers and footers left out. See § Word (DX-03). |
| XLSX | **SheetJS** `xlsx` (new, Apache-2.0, installed from cdn.sheetjs.com, not the stale npm copy) | Read one sheet at a time; see § Spreadsheets (DX-04). exceljs stays only to write the test fixture. |
| XLS (Excel 97–2003) | **SheetJS** | The same rules as XLSX; also the HTML and XML 2003 files many systems export with an .xls name. |
| CSV / TSV | **papaparse** (new, MIT) + **iconv-lite** (already there) | Delimiter guessed; encoding from the byte-order mark, UTF-16 zero bytes, a UTF-8 check, else Windows-1252 (no chardet: those four cover Excel's exports). Rows go through the spreadsheet rules. See § Text formats (DX-05). |
| JSON | built in | An array of objects → a `table` (nested objects one level deep → `a.b` columns). One object → `kv` blocks, nested objects and arrays → headings named by their key. Big arrays → a table plus `truncated_rows`. JSON Lines too. |
| TXT / MD | built in | Markdown headings (# and underlined), lists, pipe tables, code blocks and front matter are kept; links, emphasis and images become plain words; plain text is split into paragraphs. |
| Images, scanned pages | **tesseract.js** + **@napi-rs/canvas** + **sharp** | See OCR below. |
| Bangla (Bijoy) | **bijoy2unicode** (new, MIT, pure TS) for the letters + our own detector (`bijoy.ts`) | Bangla typed in SutonnyMJ-style ASCII is found word by word and converted to Unicode, with `bijoy_converted`. The package instead of our own map: it covers more conjuncts than the 2026-12-02 script. See § Bangla Bijoy (DX-06). |

New dependencies, all pure JS (nothing native, so no Heroku build trouble): `word-extractor`, `xlsx` (SheetJS),
`papaparse`, `iconv-lite` (already there through another package). DX-03 added `word-extractor`,
`htmlparser2` and `jszip` (jszip was already there through mammoth). DX-04 added SheetJS `xlsx` 0.20.3 from
cdn.sheetjs.com (the lockfile pins its URL and hash). DX-05 added `papaparse` (+ `@types/papaparse`); chardet was
left out (see CSV above). DX-06 added `bijoy2unicode` (no dependencies).

## PDF layout (DX-02)

`readers/pdfLayout.ts`, called from `readers/pdf.ts`. No AI; the steps, in order:

1. **Lines.** Every page's text runs (`getTextContent()`) are grouped into lines by baseline. Rotated or mirrored
   runs (watermarks, side notes) are left out. Bold comes from the page's loaded fonts (`commonObjs.get(font).bold`,
   after `getOperatorList()`). Letter-spaced words ("I N V O I C E") are joined back.
2. **Cells.** A line splits into cells where a gap is a column gap: at least 1.6× the font size and 1.8× the line's
   own word spacing (measured between one-word runs, so justified text doesn't split), 0.9× the size when the file
   writes whole phrases as one run, or a jump in the order the file wrote its text. A bullet or a list number before
   the text is never a cell.
3. **Running headers and footers**, document-wide: a line in the top or bottom 12% of the page that repeats (numbers
   aside) on at least half the pages, and page numbers ("3", "Page 3 of 9", "- 3 -"). A table's column headings that
   repeat on every page are kept (a row lined up with them follows).
4. **Two-column pages**: enough two-cell lines whose second cells start at the same x near the middle, both about a
   column wide. Read left column then right, between full-width lines (titles, a closing paragraph).
5. **Tables**: runs of multi-cell lines that share columns (cells start or end at the same x, or overlap one-to-one,
   for centred headings) and are evenly spaced (rows up to 4 sizes apart). A short line under a row that starts where
   one of its later cells starts is that cell wrapped (a statement's long description, "Week / 9/10"). Columns are the
   union of the cells' spans; the first row is the header. Two columns whose first cells end in ":" are a `kv` block.
6. **Headings**: lines at least 1.15× the body size (the size most characters are set in; 1.5× for a multi-cell
   line), levels by size, largest first; a short bold line on its own at body size is one level below.
7. **Lists and paragraphs**: bullets and numbers start items, an indented line close under an item continues it;
   paragraph lines join until a bigger gap, a size change, an indent or a short line ending a sentence. Hyphenated
   line ends are joined. A paragraph with no full stop at a page's end joins the next page's lower-case start.
8. **Undecodable text** (fonts with no character map, so `\u0000`/U+FFFD/private-use junk is over 5% of the page):
   read like a scan with OCR, warning `garbled_text`.

## Word (DX-03)

`readers/word.ts`. Test: `test/fixtures/doc-extraction/word.docx` + `word.doc` (made by `make-word.mjs`, the .doc
with macOS `textutil`), checked by `check-word.mjs` against `word.expect.json`.

**.docx**: mammoth turns the styles into HTML, htmlparser2 walks it.
1. **Headings**: Heading 1…6 styles. Title and Subtitle aren't in mammoth's map: they become level 1 and 2, and
   Heading N moves down one level when the file has a Title. A short paragraph wholly in bold (≤80 characters, no
   full stop) is a heading one level below the one above it. Levels stop at 4.
2. **Lists**: Word's own lists (bullets → unordered, numbers → ordered); nested items follow their parent item.
   Paragraphs typed with "•", "-", "1." at the start, two or more in a row, become a list too.
3. **Tables**: the first row is the header. Layout tables (forms, CVs) are split at rows that are one cell across the
   whole width: such a row is a paragraph, or a level-3 heading when it's a short "Label:". The rows between are a
   table, `kv` pairs (two columns, "Label:" first) or a line. A cell merged across fills the header row's columns but
   isn't repeated in other rows; a cell merged down repeats in each row (warning `merged_cells`). One-column tables
   (boxed notes) are paragraphs. Columns empty in every row are dropped.
4. **Links** keep their address: "our website (https://…)". **Footnotes and endnotes** go at the end as "[1] …"
   paragraphs, matching the [1] left in the text.
5. **Pictures** aren't read (warning `images_skipped` with the count). Headers, footers and comments are left out.
6. **Metadata**: title, author, created from `docProps/core.xml`, page count from `docProps/app.xml`.
7. Lines of only "____" or "-" (answer lines) are dropped; "---- Heading ----" decoration is trimmed.

**.doc**: word-extractor gives one line per paragraph. Lines ending in a tab are table rows (cells between tabs);
lines starting "\t•\t" or "1.\t" are list items; a short line with no full stop followed by more text is a heading
(level 1 for the first near the top, then 2). Footnotes, endnotes and text boxes are added at the end. No metadata.

**HTML named .doc**: Word's "Save as Web Page" and many systems' exports (CVs from job sites) are HTML with a .doc
name. They're read with the .docx walker after flattening Word's wrapper `div`s; the page `<title>` is the title.

Refused with a clear message: a password-protected .docx (it's an OLE file holding the encrypted zip), RTF named .doc.
A .docx renamed .doc is still read as .docx.

Tried on 11 real files (contracts, NDAs, forms, a CV, an SRS template, a 9,000-word encryption spec, a sponsorship
proposal with 13 tables): 30–550 ms each, headings and tables where the files have them.

## Spreadsheets (DX-04)

`readers/sheet.ts`, SheetJS for .xlsx, .xlsm, .xls and HTML / XML 2003 named .xls. Test: `excel.xlsx` (written by
exceljs, so the reader is checked against another library's file) + `excel.xls` (SheetJS BIFF8), made by
`make-excel.mjs`, checked by `check-excel.mjs` against `excel.expect.json`.

1. **Cells** read as Excel shows them ("1,200", "৳60", "12%"); dates as ISO dates (`2026-11-01`, with the time when
   there is one); TRUE/FALSE as Yes/No; errors (#N/A) empty. A formula gives its saved value; one never calculated
   is empty (warning `formula_without_value`). Links keep their address: "Delivery map (https://…)".
2. **Sheets**: each visible sheet with anything in it; with several, each starts with its name as a level-1 heading
   and the table blocks carry `sheet`. Hidden sheets are left out (warning `hidden_sheets`, names listed); empty
   sheets silently. At most 50 sheets (`truncated_sheets`) and 100,000 rows in all (`truncated_rows`).
3. **Lone lines** (one cell in the row): one or two at a time are titles: the first is a heading, a line right above a
   table is a heading (the table's title), others paragraphs. Five or more in back-to-back rows (three in a
   one-column sheet) are a list. Under a table, a lone number, or a label with nothing below it, is a table row
   (a total, a part-filled row), not a heading.
4. **Tables** start at a row with two or more cells. The first row is the header when it's all text; otherwise the
   columns are named A, B, C. A blank row ends a table only when a text row over other rows follows (a new table);
   blank rows inside data are skipped. Rows after a group label that carry on the same columns keep the header.
   Columns empty all down the table are dropped. Two columns with "Label:" first cells are `kv` pairs.
5. **Merged cells**: merged down repeats in each row ("Drinks" for both drinks); merged across fills a header row,
   and two header rows under a merged heading join ("Price Small", "Price Large"). Warning `merged_cells`.
6. **Memory**: SheetJS parses a sheet's whole XML (about 9 bytes of memory per byte). An .xlsx is read one sheet at a
   time, so only the biggest sheet is in memory. A sheet whose XML is over 16 MB (`DOC_SHEET_XML_MB`) is read up to
   the share of its rows that fits, with a `truncated_rows` warning naming it ("first 9,190 of 13,616 rows"). A
   workbook that unpacks past 200 MB is refused (also a guard against zip bombs). A real 7.5 MB salary workbook (37
   MB sheet XML, pivot caches): ~280 MB peak, 10 s.
7. **Metadata**: title, author, created from the workbook properties; `sheets` lists the sheets read.

Refused with a clear message: password-protected workbooks (an encrypted .xlsx is an OLE file) and damaged files.

Tried on 10 real workbooks (drug registers of 280–30,000 rows, a 4,000-row Bangla member list, a vendor form, budgets,
an 11-sheet salary workbook, a grant topsheet): 5 ms–2 s each, except the 7.5 MB salary file.

Checked on `test/fixtures/doc-extraction/layout.pdf` (made by `make-layout.mjs`, expected results in
`layout.expect.json`, `node test/fixtures/doc-extraction/check-layout.mjs` after a build) and on real files: a
28-page bank statement (one 6-column table a page, headings kept on each), an invoice, a quotation with a centred
timeline table, work orders and guides exported from the docs, a Google Docs checklist, and a Bangla bank receipt
whose fonts have no character map (OCR). About 10 ms a page.

## Text formats (DX-05)

`readers/text.ts`: CSV / TSV, JSON / JSON Lines (.jsonl, .ndjson), text / Markdown. Test: the files in
`test/fixtures/doc-extraction/text/` (made by `make-text.mjs`), checked by `check-text.mjs` against
`text.expect.json` (each file's Markdown, warnings and metadata, or the error it is refused with).

1. **Encoding** (all three): a byte-order mark says UTF-8 or UTF-16; without one, every other byte being zero is
   UTF-16; valid UTF-8 is UTF-8; anything else is read as Windows-1252, what Excel on Windows saves as "CSV", with
   `encoding_guessed` ("save it as CSV UTF-8 if letters look wrong"). Bijoy text is then converted (DX-06).
2. **CSV**: papaparse guesses comma, tab, semicolon (Excel in Europe) or pipe; a .tsv is tab. Quoted commas and line
   breaks inside quotes are kept (a line break becomes a space). The rows then go through the spreadsheet rules
   (`sheetBlocks` from readers/sheet.ts), so an exported report keeps its title as a heading, its table, and its
   total row. At most 100,000 rows (`truncated_rows`). A file with a quote left open is refused.
3. **JSON**: an array of objects is a table, columns in first-seen order, a nested object one level deep as
   `address.city` columns, deeper values as short JSON. An object's plain values (and short lists of them) are
   `kv` pairs; nested objects, arrays of objects, and long text (over 300 characters) get a heading named by the key,
   and their contents under it (six levels at most). Arrays of plain values are lists. `true`/`false` read as Yes/No,
   like spreadsheets. Not valid JSON → refused with where the mistake is ("line 3, column 3"); one value a line is
   JSON Lines. At most 100,000 items.
4. **Markdown** (.md, or a .txt that looks like it): front matter's `title` and `author` go to `meta`, its other
   keys a `kv` block; # and underlined (=== / ---) headings; lists; pipe tables become `table` blocks; fenced code is
   one paragraph with its line breaks; quotes lose their `>`; rules and HTML comments go; `[words](url)` becomes
   "words (url)", images go, emphasis and code marks go. **Plain text**: paragraphs (a wrapped line joins the one
   before), lists, # headings.

Memory, measured: a 19 MB CSV (230,000 rows, 100,000 read) ~320 MB peak, 1.1 s; an 18 MB JSON array (125,000
objects) ~380 MB, 1.2 s, the most of any format so far (the whole file is parsed at once). Real files: order and
lead exports, survey data of 23,000 and 58,000 rows (0.5–0.6 s), product lists, a checklist, Markdown docs of up to
150 KB.

## Bangla Bijoy (DX-06)

`bijoy.ts`, run on every format's blocks after its reader (not on OCR, which gives Unicode). Old Bangladeshi files
are typed in Bijoy: ASCII letters that show as Bangla only in SutonnyMJ ("Avgvi †mvbvi evsjv" = আমার সোনার বাংলা).
Test: the files in `test/fixtures/doc-extraction/bijoy/` (made by `make-bijoy.mjs`), checked by `check-bijoy.mjs`
against `bijoy.expect.json`; `english.md` (curly quotes, dashes, accents, ™ £ °) must come back unchanged.

1. **Words, not texts.** Each word is *strong* Bijoy (a Bijoy symbol next to a letter: e¨w³MZ; a word opening with
   † ‡ ˆ ‰, the vowel signs Bijoy types first: †gvt; ` or ~ inside a word; Bijoy's inner capitals with few vowels:
   wcZvi; a v (া) in a pair English never writes: bvg, ivRkvnx), *English* (a common word, a Bangladeshi place or
   form word, an all-caps short word, a link, an email, or a code: a digit straight after a letter, digits on both
   sides, `/ = % : @ # ( ) + *`, snake_case), *Latin-looking* (enough vowels: Rahim, but also Bijoy's Avey = আবু) or
   *weak* (anything else: Kwig = করিম). Symbols English puts next to letters (Don’t, well—known, 25°C, Brand™, £5,
   Café) don't count, and accented letters are weak on their own.
2. **The file decides how loose to be.** Word and Excel files name their fonts: a SutonnyMJ (or other …MJ) font in
   the font table or styles makes weak words convert too, and Latin-looking words in a text with a Bijoy word. Text
   files have no fonts ("Bijoy" in a CSV is a customer's name), so there the file must show it: a †-word somewhere,
   or a fifth of its texts in Bijoy. **PDFs convert span by span** while they are read: text drawn in a font named
   …MJ / Sutonny is converted, English set in other fonts on the same page is never touched.
3. **Mixed texts** split at English words; each stretch between them that holds a Bijoy word converts whole (weak
   words, numbers and single letters such as I = ও go with it). "The NID card of †gvt iwng DwÏb was checked" → "The
   NID card of মোঃ রহিম উদ্দিন was checked". A text that is one lone letter (B, C: options, columns) stays.
4. **Converting**: `convertBijoyToUnicode` from bijoy2unicode, then our fixes: ø is ্ল and œ is ন্ন (the package
   maps them to স্ন and ্ন; a hand-checked file agrees with ours in 101/111 and 63/66 cells), Bangla digits back to
   ASCII (numbers stay numbers for search and sums), stray control bytes dropped, NFC.
5. `bijoy_converted` says in how many places, and to check names (old files carry typing quirks).

Real files: the 2026-12-02 member sheet (72,000 cells, 6,774 in Bangla) converts 6,766 places, 1.8 s, 165 MB;
6,658 Bangla cells match the hand-checked Unicode copy exactly, and of the 116 others some are the copy's mistakes
(রবব্বানী) and some keys whose reading is open (Û as ন্ড or ণ্ড: both spellings are used). 157 other real files
(order exports, reports, CVs, sheets with Unicode Bangla, PDFs with an MJ font for one heading) convert nothing,
and a real Bijoy PDF converts its 4 Bijoy spans.

## OCR (built first, DX-01b)

- **tesseract.js 7** (Tesseract's LSTM engine in WebAssembly) with **@tesseract.js-data/eng** and
  **@tesseract.js-data/ben** (`best_int` data, 2.9 MB + 1.4 MB) shipped in node_modules: no download at run time.
  Both are copied once into one temp folder because a worker takes a single `langPath`.
- **PDF pages are drawn** with unpdf's `renderPageAsImage` on **@napi-rs/canvas** (prebuilt binary, Linux x64 in the
  lockfile) at about 2,000 px wide. unpdf's `inspectPages` tells a scan (images, fewer than 20 visible characters)
  from a text page; a scan with a hidden OCR layer keeps that text and isn't OCR'd again.
- **Images are cleaned with sharp**: EXIF rotation, white background, grey, scaled to 1,600–3,000 px, contrast
  stretched from the darkest to the lightest pixel. (Not sharp's default 1–99 % stretch: on a mostly blank page
  the text is under 1 % of the pixels and the paper turned black.)
- **Layout**: Tesseract's paragraphs, re-cut by row height. A line over 1.3× the page's usual row height is a
  heading (level 1 for the tallest size). Wrapped lines are joined. Each paragraph keeps its confidence; under 60 %
  gives `ocr_low_confidence`.
- **One worker per language set**, made on first use, closed after 5 quiet minutes.
- **Measured on the test files** (MacBook): an English page ≈ 1.3–3.3 s at 94–96 % confidence, a Bangla page
  ≈ 1.9 s at 85–95 % (one conjunct misread: রেষ্টুরেন্ট for রেস্টুরেন্ট). Memory while OCR runs ≈ 370–470 MB for
  the process. Too close to the web dyno's 512 MB, so OCR runs on its own worker dyno (DX-01c).

## Jobs and the worker dyno (DX-01c)

OCR runs on its **own worker dyno**, not the web dyno (the user's call, 2026-12-19): its memory can't touch the API,
and a long scan isn't held to Heroku's 30-second request limit.

- The web process stores the upload in GridFS (bucket `doc-extraction`) and a `DocExtraction` (`queued`), and
  answers at once. The page polls the run and shows `progress` ("page 7 of 20").
- `workers/extract.worker.ts` (Procfile `worker: node dist/workers/extract.worker.js`) loads only the database and
  the engine, claims the oldest queued job in one atomic update (two workers never take the same one), writes the
  `Extraction` JSON to GridFS and the headline stats on the run.
- A file the engine refuses (damaged, password, unsupported) fails at once; any other error is retried, up to 3
  tries. A job left `running` 15 minutes (the worker died) goes back in the queue. On SIGTERM (restarts, deploys)
  the worker stops and its job is re-queued.
- `DOC_EXTRACT_MODE=worker` on prod's web dyno: then only the worker runs jobs. Unset (local development) the web
  process runs each job itself right after answering.
- Memory (fixed 2026-12-20): pdf.js kept every decoded page until the document was destroyed, ≈ 30 MB a scanned
  PDF for good (512 MB on Heroku after two files). Each PDF is now destroyed after reading and each page freed
  after drawing; the worker also restarts Tesseract after every job. Twelve files in a row now stay at
  ≈ 330–400 MB (were 340 → 635 MB). On Heroku (Linux) freed memory stayed with glibc's per-thread pools
  (370–540 MB); `MALLOC_ARENA_MAX=2` on the app holds it at ≈ 410 MB, same speed. Safety net: over 450 MB after a job (`DOC_WORKER_MAX_MB`), the worker exits
  cleanly and Heroku starts a fresh one. Cost: one more
  Basic dyno; `heroku ps:scale worker=0` turns it off (jobs wait in the queue).

## Chunks (Phase 1, still no AI; built in DX-07)

Chunks are what the bot reads, so they are cut by structure, not by length alone (`toChunks` in `output.ts`):

- **A chunk never crosses a heading**, and carries its heading trail (`["Pricing", "Delivery"]`) so it makes sense
  on its own. Skipped levels (H1 → H3) leave no gaps in the trail.
- **Size**: a chunk closes once it reaches 1,200 characters and never goes past **1,500**. Long sections split at
  paragraph, list-item and pair ends; a split paragraph section repeats its last short paragraph at the top of the
  next chunk (one paragraph of overlap). A paragraph longer than 1,500 is cut at sentence ends (. ! ? । or a line
  break), then at spaces, then anywhere. A short lead-in ("Notes:") takes the first sentences of a long paragraph
  instead of standing alone.
- **Tables**: a small one (up to 750 characters) stays with the text around it ("We are open:" + its rows). Bigger
  ones go in chunks of **at most 25 rows and 1,500 characters**, as `Header: value; Header: value` lines (empty
  cells left out), the caption on every chunk and `source.rows` = `[first, last]`. Wide rows are cut to fit.
- **Lists and key-value blocks** split at item ends; numbered items keep their numbers.
- **Small pieces join**: a piece under 300 characters joins the one before it when the two sit together in the
  outline (same section, siblings, parent and child) and fit in 1,500; the headings below their shared trail are
  written into the text ("Phone\n017…"). Table chunks and different sheets never join.
- **Nothing is lost**: a heading with nothing under it (two headings in a row, a heading at the end of a page) is
  kept as a line of text in its parent's section.
- `source.page` is the first page; `source.pages` = `[first, last]` when a chunk runs over a page end.

Test: `check-chunks.mjs` (rules on made-up blocks + every fixture: none over 1,500, no trail gaps, every word of
the text in some chunk). Real files (157 office/text/PDF files from 2026-12-02, 27,000 chunks): before DX-07 3,501
chunks were over 3,000 characters (one 91,430) and 351 had gaps in the trail; now none are over 1,500, none have
gaps, and no word is missing from the chunks except header names of columns that are empty in every row.

## Super admin API (DX-08)

`routes-admin/docExtraction.router.ts`, under `/admin/api/doc-extraction`, on top of the jobs above. Every call answers
at once; the page polls a run while it is `queued` / `running`. Only the super admin's runs (`scope: 'admin'`) are
seen here; tenants' runs come later with their own routes.

| Call | What it does | Permission |
|---|---|---|
| `GET /info` | engine version, mode (worker / inline), limits (20 MB, 10 files a time, pages, sheets, rows), file types, OCR modes and languages | view |
| `POST /` | multipart, field `files` (up to 10) + `ocr` (auto / always / off) + `langs` (eng, ben, eng+ben) → `{ runs, refused }`. Files the engine can't read (wrong type, empty) are refused at once with a sentence; the others still go | create |
| `GET /` | runs, newest first: `page`, `limit` (≤ 100), `type`, `status`, `warnings=1`, `q` (part of the name, not a pattern) → `{ runs, total, busy, engine }` | view |
| `GET /:id` | one run: status, progress, stats, warnings, time taken, `stale` (read by an older engine) and `diff` | view |
| `GET /:id/result` | the whole `Extraction` (`?download=1` to save it as `<name>.json`); 409 until done | view |
| `GET /:id/file` | the uploaded file | view |
| `POST /:id/rerun` | read it again with today's engine (+ new `ocr` / `langs`); 400 while it is still going | edit |
| `DELETE /:id` | the run, its file and its result; 409 while it is being read | delete |

- **Re-run with diff**: before a finished run is queued again its numbers go to `previous` (engine, type, stats,
  warnings). Once the new read is done, `GET /:id` gives `diff`: each number before / after / change (blocks,
  characters, words, tables, rows, OCR pages…), the time taken before and after, and the warnings that came or went.
- **Files stay in GridFS**, not S3 (D6 said S3): the worker reads them from the database it already has, and they
  never touch the public media bucket. Delete removes both the file and the result.
- File names are read as UTF-8 (multer reads them as Latin-1), so Bangla names stay readable.
- Local development (no `DOC_EXTRACT_MODE`) reads uploads in the web process, one at a time, so ten files don't start
  ten OCR runs at once.
- **Permission + sidebar**: `scripts/seedDocExtraction.js` (after `npm run build`; safe to run again) adds the
  `doc-extraction` permission (view / create / edit / delete) and a **Document extraction** link in the Hades
  sidebar group. Run it on prod when the page (DX-10) ships, so the link never leads nowhere.
- Tested end to end against a private backend and database (40 checks): permissions (401 / 403 for a view-only
  role), five uploads with one refused and a Bangla name, every filter, result and file downloads, re-run with a
  diff, a scanned PDF (result 409 and delete 409 while it reads), delete (run, file and result gone), and tenants'
  runs kept out of the list.

## The super admin page: `/doc-extraction` (admin)

Built 2026-12-22 (DX-10): `admin/src/app/doc-extraction`, API calls in `store/services/docExtractionApi.ts`. `?run=<id>`
opens one file. Long results draw their first part with **Show more**; copies and downloads take everything. Not built
yet: **Test files / Run all** (needs DX-09).

- **Upload** (drag and drop, several files) → each runs at once and shows its time, size and warnings.
- **Result** tabs: **Preview** (the blocks drawn as a document: headings, tables as tables), **Markdown**, **Tables**
  (each table with its page or sheet, download as CSV), **Chunks** (as the bot will see them, with counts), **JSON**
  (the whole `Extraction`, copy/download), **Warnings**.
- **Runs** table: every past run, filter by type and by "has warnings", **Re-run** with the current engine and see
  what changed (block and character counts before/after).
- **Test files**: a fixed set of sample files (`backend/test/fixtures/doc-extraction/`) with their expected output,
  and a **Run all** button showing pass/fail per file. The same check runs from the command line
  (`npm run test:extract`).
- A `/docs/doc-extraction` guide and help links on each panel (the admin rule).

## Phase 2: the knowledge base, with AI

The input is the `Extraction` (its chunks and tables), never the file.

1. **Plan the cost first.** The token count of the chunks is known before any call, so the page shows "about X to Y
   credits" (the HD-33 way) and asks before it runs.
2. **Write articles.** One article per section, in plain sentences, with the facts kept exactly (prices, phone
   numbers, hours). The prompt forbids adding anything not in the text.
3. **Q&As.** The questions a customer would ask, each answered from the text, with the chunk it came from.
4. **Tables → facts.** Price lists and product sheets become short lines ("Delivery inside Dhaka: 60 BDT"),
   or are kept as records when the project has a matching model.
5. **Check.** Every number, email, phone and URL in an AI article must appear in the source text; anything that
   doesn't is flagged for review instead of saved.
6. **Review and save.** The articles and Q&As are shown side by side with their source; ticked ones are saved to
   `chatbot-knowledge` with `topic: 'document'` and a link to the run.

The model: Hades AI (the super admin's provider and key from HD-31/32, charged in credits once the HD-23 wallet
exists) or the business's own key. Long files are processed in batches of chunks so no single call is huge.

### As built for the super admin (2026-12-23)

- `library/functions/extract/knowledge.ts`. The model is picked per build (Haiku 5.5, Sonnet 5.6 or Opus 5.6) and runs on
  the Anthropic key under Hades → Config. Effort is `medium`; answers follow a JSON schema.
- A build is a second job on the run (`DocExtraction.knowledge`), done by the extraction worker. Batches are about
  10,000 characters, three at a time, 600,000 characters at most. Each is saved when written, so a restarted worker
  carries on. An answer that doesn't fit is asked again in halves.
- Entries (`article`, `qa`, `fact`) live in `doc-knowledge`. They are saved on build, with anything that fails the check
  marked, not after ticking as step 6 says. A new build replaces the old one only when it has finished.
- API under `/admin/api/doc-extraction/:id/knowledge`: `GET …/plan`, `POST`, `GET`, `PATCH …/:entry`, `DELETE …/:entry`.
- Not built: sending entries to a project's `chatbot-knowledge`, and credits.

## Phase 3: on the Hades panel

The Knowledge tab and setup step 3 (HD-06) get **Upload files** on the engine: Phase 1's result shows at once
(free), and **Let Hades write it up** runs Phase 2 for credits. The old `/documents` endpoint moves onto the engine
so mint-tenant's Chatbot page gets the better reading too.

## Open questions

- ~~Q1 OCR on prod~~: answered, a worker dyno (DX-01c).
- **Q2 Keep the files?** Proposed: the super admin's test files are kept in S3; tenants' files are kept only if they
  ask (otherwise only the result).
- **Q3 PPTX and HTML files** in Phase 1, or later?
