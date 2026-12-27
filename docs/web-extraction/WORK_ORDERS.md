# Web extraction: work orders

Plan: [README.md](README.md). Drafted 2026-12-23. When a WO is done: commit and push (backend → `mint` v3, admin → main),
add the help link on each panel, and write the status here. The Heroku deploy is manual.

## Phase 1: read and audit a website, without AI

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| WX-01 | Reader: guarded fetch, robots.txt, sitemaps, page HTML → blocks / links / contacts / data | backend | L | done 2026-12-23 |
| WX-02 | Crawl job on the worker in slices, shared text, duplicates, audit, facts, linked files | backend | L | done 2026-12-23 |
| WX-03 | Super admin API, permission, sidebar seed | backend | M | done 2026-12-23 |
| WX-04 | Admin `/web-extraction` page and `/docs/web-extraction` guide | admin | L | done 2026-12-23 |

**Checks** (after `npm run build`; `DIST=<folder>` for another build):

- `node test/fixtures/web-extraction/check-page.mjs` — page text, addresses, robots.txt, the private-network guard.
- `MONGO_CONNECTION_URI=mongodb://127.0.0.1:<port>/<scratch> node test/fixtures/web-extraction/check-crawl.mjs` — a whole crawl
  of a small website it serves itself: redirects, broken links, copies, shared text, files, 429, stop, a dead worker, delete.
- `MONGO_CONNECTION_URI=… node test/fixtures/web-extraction/check-knowledge.mjs` — sections, ticks, generating, updating after the
  site changed, stop, a refused key, a dead worker, with a stand-in for Anthropic. Nothing is sent or paid for.
- `MONGO_CONNECTION_URI=… node test/fixtures/web-extraction/check-chat.mjs` — the chat: only live entries sent, answers without a
  source refused, wrong numbers marked, big knowledge bases searched, errors. Also with a stand-in.

**Going live:** deploy the backend to Heroku (web and worker), then run `node scripts/seedWebExtraction.js` on production for the
permission and the sidebar link.

**Gate passed 2026-12-23:** the user tried it. Their answer: contents first, the audit in its own tab. Plan, approved
the same day: [CONTENTS_AND_KNOWLEDGE.md](CONTENTS_AND_KNOWLEDGE.md).

## Phase 2: contents, selection and the knowledge base

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| WX-05 | Contents tab (pages in folders, each page's sections with their text, search in text), SEO audit tab for everything about problems, and the reading faults found on samcbangladesh.org | backend + admin | L | done 2026-12-23 |
| WX-06 | Ticks for pages, sections, folders, files and shared text, saved on the server; the bar at the bottom | backend + admin | M | done 2026-12-23 |
| WX-10 | Generate knowledge base from what is ticked: cost and what will change first, progress, entries with their page's address; shared builder with documents | backend + admin | L | done 2026-12-23 |
| WX-11 | After reading a website again: show which ticked pages changed or are gone, and generate only those | backend + admin | M | done 2026-12-23 |
| WX-13 | Chat tab: ask a website's knowledge base questions, answered only from its entries, with sources, checked numbers and cost; nothing saved | backend + admin | M | done 2026-12-23 |
| WX-12 | Send entries to a project's `chatbot-knowledge` (with DX-24's remaining part) | backend + admin | M | todo; Hades projects have their own since HD-35 (docs/hades-panel) |

No real Claude build has been run yet: the first one on production is the test of the writing itself.

## Later

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| WX-20 | Pages drawn by JavaScript: render them in a browser service (a browser doesn't fit in the worker's 512 MB) | backend | M | todo |
| WX-21 | Test links to other websites | backend | S | todo |
| WX-22 | Read a website again on a schedule and tell someone what changed | backend + admin | M | todo |
