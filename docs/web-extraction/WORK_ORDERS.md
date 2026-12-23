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

**Going live:** deploy the backend to Heroku (web and worker), then run `node scripts/seedWebExtraction.js` on production for the
permission and the sidebar link.

**Gate:** the user tries Phase 1 on real websites before Phase 2 starts.

## Phase 2: update the knowledge base with AI

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| WX-10 | Build knowledge base on a website: the document builder (`extract/knowledge.ts`) over the pages' and shared text's chunks, cost shown first; each entry carries its page's address | backend + admin | M | todo |
| WX-11 | Update: read the site again, compare each page's `hash`, rewrite entries of changed pages only, take out those of pages that are gone, and show what changed before saving | backend + admin | M | todo |
| WX-12 | Send entries to a project's `chatbot-knowledge` (with DX-24's remaining part) | backend + admin | M | todo |

## Later

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| WX-20 | Pages drawn by JavaScript: render them in a browser service (a browser doesn't fit in the worker's 512 MB) | backend | M | todo |
| WX-21 | Test links to other websites | backend | S | todo |
| WX-22 | Read a website again on a schedule and tell someone what changed | backend + admin | M | todo |
