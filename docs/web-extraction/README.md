# Web extraction (knowledge from a website)

Drafted 2026-12-23. Work orders: [WORK_ORDERS.md](WORK_ORDERS.md). Sister of [document extraction](../doc-extraction/README.md).

Give Mint a website's address. It reads the whole site, says what is wrong with it, and keeps everything written on it.

- **Phase 1: read and audit the website, without AI.** Every page is found, read and saved as headings, paragraphs,
  lists, tables and key-value pairs, with ready-to-use chunks. The audit comes out of the same visit. (This is built.)
- **Phase 2: choose contents, and write a knowledge base with AI.** The user ticks pages and sections; Claude reads that
  saved text, never the website, and writes entries the way it does for documents. After another reading only pages that
  changed are sent. (This is built: [CONTENTS_AND_KNOWLEDGE.md](CONTENTS_AND_KNOWLEDGE.md).)

It lives on the super admin first: `/web-extraction` in `admin`.

## Decisions

| # | Decision |
|---|---|
| W1 | One engine, `library/functions/webExtract/`. It shares the document engine's `Block` and `Chunk` shapes, chunker and file readers, so Phase 2 can reuse the document knowledge builder. |
| W2 | Pages are found from the sitemaps (robots.txt, `/sitemap.xml`, `/sitemap_index.xml`, `/wp-sitemap.xml`) **and** by following links, so a page missing from either is still found, and the audit can say so. |
| W3 | One site = the address's host, with and without `www.`. Subdomains are other sites. |
| W4 | robots.txt is followed unless the person turns that off for a site they may read in full. The reader names itself (`MintWebReader`) and slows down when asked (Crawl-delay, 429, 503). It never tries to get past a block: a refused page is reported as refused. |
| W5 | Limits: 1,000 pages by default, up to 3,000; 3 MB of HTML a page; 50 linked files of 20 MB each. Anything left out is counted and shown. |
| W6 | One Mongo document per page (`web-pages`), not one big result: 3,000 pages never sit in memory together, and Phase 2 can take changed pages only. |
| W7 | A crawl runs on the extraction worker in slices of about 40 seconds. Files, knowledge builds and other websites get their turn in between, and a restarted worker carries on from the pages left. |
| W8 | Text repeated across pages (menus, footers, banners, a delivery note on every product) is kept once, as the site's **shared text**, so knowledge isn't built from it hundreds of times. |
| W9 | Only public addresses are fetched. The check is made on the address the connection really uses, so a name that changes its answer can't reach the private network. |
| W10 | No browser: a page whose text is drawn by JavaScript is marked `needs_js`, never passed off as read. Its title, description and structured data are still kept. WX-20 adds rendering. |

## How a website is read

1. **Start.** Fetch the address, following redirects to the site's real address. Read robots.txt and the sitemaps.
2. **Pages.** Closest to the home page first, four at a time. Each page gives its text, its links (new ones join the
   queue), images, contacts, structured data and problems. Links that do something (log out, add to cart) are never opened;
   tracking parameters are dropped; at most 20 addresses that differ only by `?…` are read per path.
3. **Files.** PDF, Word, Excel and CSV files the pages link to go through the document engine.
4. **Finish.** Shared text is worked out, duplicates marked, broken links traced to the pages that hold them, and the
   audit and the site's facts (name, emails, phones, addresses, social pages) are written on the run.

## Page text

`page.ts` walks the HTML. Menus, the site header and footer, cookie notices, scripts and form controls are left out.
Collapsed text (accordions, tabs) is kept, and an accordion's button becomes its heading. Tables use the Word reader's
rules. Structured data (JSON-LD) is kept on the page; what it says that the text doesn't (a price, a brand, an FAQ
answer) is added at the end under "Details from the page's data".

## Audit

Per page: broken, unreachable, refused, redirect, title missing / long / repeated, description missing / repeated, H1
missing / several, little text, noindex, needs JavaScript, images without alt text, slow, broken links on it, same as
another page, not in the sitemap, in the sitemap but linked from nowhere. For the site: HTTPS, robots.txt, sitemap.
There is no made-up score: the page shows how many pages have each problem and lists them. Links to **other** websites
are listed but not tested (WX-21).

## Data

- `web-extractions` (`webExtraction.model.ts`): the run: address, options, state, counts, what was found, audit, facts.
- `web-pages` (`webPage.model.ts`): one page, file or the shared text: audit fields, `blocks`, `own` (blocks that aren't
  shared), `chunks`, links, images, data, `hash` (of its own text: how Phase 2 knows a page changed).

## API: `/admin/api/web-extraction`

Permissions `web-extraction` (view / create / edit / delete), seeded with the sidebar link by `scripts/seedWebExtraction.js`.

| Call | What it does |
|---|---|
| `GET /info` | Limits and engine version |
| `POST /` `{ url, maxPages?, files?, robots? }` | Start reading a website |
| `GET /` `?page&limit&status&q` | Websites read, newest first |
| `GET /:id` | One run: progress, audit, facts |
| `GET /:id/pages` `?show&issue&q&sort&page&limit` | Its pages and files |
| `GET /:id/pages/:page` | One page in full |
| `GET /:id/export` `?format=md\|json\|csv` | Everything, streamed |
| `POST /:id/stop` | Stop and keep what was read |
| `POST /:id/rerun` | Read it again (new options allowed) |
| `GET /:id/contents` `?q&folder&state&page&limit` | What can be ticked, folders, what is ticked (`state`: ticked, unticked, in, changed) |
| `GET /:id/contents/:page` | One page in sections, with its ticks |
| `PUT /:id/picks` | `{ page, sections }`, `{ on, page }`, or `{ on, q?, folder?, state? }` for everything a list shows |
| `GET /:id/knowledge/plan` `?again=1` | What a build would write, take out and keep, and its cost |
| `POST /:id/knowledge` `{ model, again? }` | Write the knowledge base from the ticks |
| `POST /:id/knowledge/stop` | Stop; it stays as it was |
| `GET /:id/knowledge` `?kind&check&q&of&page&limit` | Its entries (`of`: one page's) |
| `GET /:id/chat` | Is there a key and a knowledge base, the models, questions to try |
| `POST /:id/chat` `{ messages: [{ role, text }], model? }` | One answer from the entries, its sources, what to check, its cost |
| `PATCH`, `DELETE /:id/knowledge/:entry` | `{ checked: true }`; delete one |
| `DELETE /:id` | The run, its pages, ticks and knowledge base |
