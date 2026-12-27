# Document extraction: work orders

Plan: [README.md](README.md). Drafted 2026-12-19.

When a WO is done: commit and push it (backend → `mint` v3, admin → main), add the help link on each new panel,
and write the status and hashes here. The backend deploy to Heroku is manual (the user).

## Phase 1: read files without AI (super admin)

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| DX-01 | Engine skeleton: `library/functions/extract/` with the `Extraction` types, format detection (extension + magic bytes), limits, warnings, `toMarkdown` / `toText`, first-cut chunker, engine version; PDF text layer read as paragraphs and text/Markdown files (layout waits for DX-02) | backend | S | done 2026-12-19 |
| DX-01b | **OCR first** (the user's call): tesseract.js eng+ben, scanned PDF pages drawn with @napi-rs/canvas, image files, sharp clean-up, headings from row height, confidence warnings, `DOC_OCR=off`; test files in `test/fixtures/doc-extraction/` (`make-fixtures.mjs` regenerates them) | backend | M | done 2026-12-19 |
| DX-01c | **OCR on its own worker dyno** (the user's call): `DocExtraction` jobs (file + result in GridFS bucket `doc-extraction`), atomic claim oldest-first, page progress, retry up to 3, jobs of a dead worker re-queued after 15 min, SIGTERM-safe; `workers/extract.worker.ts` + Procfile `worker`; `DOC_EXTRACT_MODE=worker` on prod, inline by default | backend | M | done 2026-12-19 |
| DX-01d | Worker memory: destroy each PDF and free each drawn page (was ≈ 30 MB leaked a PDF), fresh Tesseract per job, restart over 450 MB (`DOC_WORKER_MAX_MB`) | backend | S | done 2026-12-20 |
| DX-02 | PDF reader on unpdf: lines from positions, headings by font size, lists, repeated header/footer removal, column tables, metadata, scanned/encrypted detection. Built as `readers/pdfLayout.ts` (README § PDF layout); also two-column pages, key-value lines, wrapped table cells, letter-spaced words, and pages with undecodable fonts sent to OCR (`garbled_text`). Test: `test/fixtures/doc-extraction/layout.pdf` + `check-layout.mjs` | backend | L | done 2026-12-20 |
| DX-03 | Word readers: DOCX via mammoth HTML → blocks (headings, lists, tables); DOC via word-extractor. Built as `readers/word.ts` (README § Word); also Title styles, bold-line headings, layout tables (forms/CVs) split at full-width rows, merged cells, footnotes, links with addresses, typed lists, HTML saved as .doc, password/RTF refused. Test: `word.docx` + `word.doc` + `check-word.mjs` | backend | M | done 2026-12-20 |
| DX-04 | Spreadsheet readers: XLSX and XLS: header row, merged cells, cached formula values, dates, hidden sheets. Built as `readers/sheet.ts` on SheetJS for both (README § Spreadsheets); also several tables per sheet, titles and group labels, two-row headers, kv sheets, links, HTML/XML named .xls, one sheet at a time with a memory budget (big sheets read partly, 200 MB unpacked cap). Test: `excel.xlsx` + `excel.xls` + `check-excel.mjs` | backend | M | done 2026-12-20 |
| DX-05 | CSV/TSV (papaparse + encoding detection), JSON (tables / kv / nested headings), TXT/MD. Built as `readers/text.ts` (README § Text formats): own encoding check instead of chardet; CSV rows through the spreadsheet rules; JSON Lines; Markdown pipe tables, code, front matter. Test: `text/` files + `check-text.mjs` | backend | S | done 2026-12-20 |
| DX-06 | Bijoy → Unicode detection and conversion for Bangla text in any format. Built as `bijoy.ts` (README § Bangla Bijoy): bijoy2unicode for the letters + own word-level detector; Word/Excel font hint, PDFs by span font; ø/œ fixes; ASCII digits. Test: `bijoy/` files + `check-bijoy.mjs` | backend | S | done 2026-12-21 |
| DX-07 | Chunker: heading trails, 800–1,500 chars with overlap, tables in 25-row chunks as `Header: value` lines. Built in `output.ts` (README § Chunks): hard 1,500 cap (sentences, then spaces), small tables stay with their text, small pieces join neighbours with headings in the text, empty headings kept, `source.pages`. Test: `check-chunks.mjs` | backend | S | done 2026-12-21 |
| DX-08 | Super admin API + model: `DocExtraction` runs, `POST /admin/api/doc-extraction` (upload → run), list/get, re-run with diff, S3 keep; permissions + sidebar seed. Built as `routes-admin/docExtraction.router.ts` (README § Super admin API): info, upload ≤ 10 files, list + filters, run + `diff`, result, file, re-run, delete; files kept in GridFS, not S3; `scripts/seedDocExtraction.js` (run on prod 2026-12-22) | backend | M | done 2026-12-21 |
| DX-09 | Test files + expected outputs in `test/fixtures/doc-extraction/`, `npm run test:extract`, `POST …/test-all` | backend | M | todo |
| DX-10 | Admin `/doc-extraction` page: upload with OCR and language choice, result tabs (Preview, Text, Markdown, Tables, Chunks, JSON, Warnings), runs table with search and filters, re-run + diff, delete; `/docs/doc-extraction` guide. Built before DX-09, so **Run all tests** isn't on it: add the button with DX-09. Sidebar link and permission come from `scripts/seedDocExtraction.js`, run on prod 2026-12-22 | admin | L | done 2026-12-22, admin b53ce27 |
| DX-11 | Move the Chatbot page's `POST /documents` onto the engine (keeps its response shape) | backend | S | todo |

**Gate:** the user tests Phase 1 on the super admin with real files before Phase 2 starts.

## Phase 2: build the knowledge base with AI

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| DX-20 | Cost estimate from the chunks' tokens (credits range, HD-33 formula). **Dollars part done**: `GET /:id/knowledge/plan` gives a range per model, shown before a build. Credits come with Phase 3 | backend + admin | S | part done 2026-12-23 |
| DX-21 | Article writer and Q&A writer over batches of chunks, on the Hades AI provider or an own key. Built as `library/functions/extract/knowledge.ts`: Anthropic only, on the key under Hades → Config; a second job on the run, taken by the extraction worker; each batch is saved as it's written; entries in `doc-knowledge`. Tested with a stand-in for Claude; **no real build yet** (the saved key only opens on production) | backend | M | done 2026-12-23 |
| DX-22 | Tables → facts (and → records when a model matches) | backend | M | todo |
| DX-23 | Fact check: numbers, emails, phones, URLs must be in the source; flag the rest. Phones are checked as numbers; Bangla and English digits count as the same. Names and wording aren't checked | backend | S | done 2026-12-23 |
| DX-24 | Super admin: run Phase 2 on a run, side-by-side review, save ticked items to a test project's `chatbot-knowledge`. **Built**: Build knowledge base on a file that has been read, progress, the saved entries with filters, search, It's correct and delete; guide `/docs/doc-extraction#knowledge`. Entries save on build (the user's wording) instead of after ticking. **Left**: sending entries to a project's `chatbot-knowledge` | admin | M | part done 2026-12-23 |

## Phase 3: on the Hades panel

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| DX-30 | Hades Knowledge tab + setup step 3: Upload files (Phase 1 result at once), "Let Hades write it up" (Phase 2, credits) | backend + mint-hades | M | done as HD-35 (docs/hades-panel) 2026-12-27; setup step 3 not changed |
| DX-31 | Hades docs + website: the file upload help article and feature copy | mint-ai-website | S | todo |
