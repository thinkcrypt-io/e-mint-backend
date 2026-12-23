# Contents first, then a knowledge base from what is ticked

Drafted 2026-12-23 after the user tried phase 1. **Approved ("Build all four") and built the same day.**
Work orders: [WORK_ORDERS.md](WORK_ORDERS.md) (WX-05, 06, 10, 11).

The user's words: the goal is "to list the pages and contents of the page, from which user selects the contents and
clicks generate knowledge base". What phase 1 shows first is an SEO audit; that moves to a tab named **SEO audit**.

## The page

Tabs, in order: **Contents** (opens first) · **Knowledge base** · **Chat** · **SEO audit** · **Site details** · **Download**.

- **Contents**, computer: pages on the left, the open page's contents on the right. Phone: the list, and a page opens over it.
  - List: tick box, title, address, words, and its state: not used, in the knowledge base, changed since.
  - Pages with the same first folder (`/product/…`) are grouped; ticking the group ticks them all.
  - Linked files and the text repeated on every page are items in the same list.
  - Contents: the page split at its headings into sections, each with a tick box and its full text, tables included.
  - Ticking a page ticks all its sections. Some sections ticked shows the half-ticked box.
  - Search looks in titles, addresses **and text**. "Select all" means everything the search found, not only what is on screen.
  - A page with no readable text is listed with the reason and can't be ticked. Broken pages and redirects are only in SEO audit.
  - A bar stays at the bottom: "5 pages, 3,210 words selected", Clear, **Generate knowledge base**.
- **Knowledge base**: the entries (articles, questions, facts), each with a link to its page; search, filter, delete, "to check".
- **SEO audit**: everything the Audit tab has, the table of every address with its problems, broken pages, response times,
  and a page's links, images and search-engine data.

## Decisions

| # | Decision |
|---|---|
| K1 | Nothing is ticked at the start. The user chooses what goes in. |
| K2 | One knowledge base per website, and **the ticks say what is in it**. Generating writes the pages that are new or changed, keeps the rest as they are, and removes entries of what was unticked. The dialog says so in numbers before starting. |
| K3 | A page is the smallest thing rewritten: if its ticked text changed, all of its entries are written again. Entries never mix pages, so each has one address. |
| K4 | Ticks are saved on the server as they're made (page key + section), so they survive leaving the page and reading the website again. A section is known by its heading and its place among equal headings; one that is gone is dropped, and a new one on a fully ticked page is ticked. |
| K5 | The model is Claude on the key under Hades → Config, as for documents: Haiku by default, Sonnet or Opus if chosen. The cost is shown first. |
| K6 | The document builder (`extract/knowledge.ts`) is split so both share the prompt, batching, number check, cost and retry code. Documents keep working exactly as now. |
| K7 | One generation reads at most 2,000,000 characters. Over that it asks to untick some; it never cuts silently. |
| K8 | The old entries stay in use until the new ones are all written. A failure changes nothing. |

## Checked on the user's own run (samcbangladesh.org, 13 pages, 4,999 words)

- Its pages split at headings into 1 to 21 sections (FAQ: 21, one per question), so section ticks are useful.
- All of it on Haiku: about $0.02 at most by the document builder's estimate.
- Faults fixed in WX-05: letters animated one by one are read as separate paragraphs ("D O N A T E"), and slider
  buttons ("Previous Next") were kept as text. `/team`, `/blogs` and `/newsletter` gave under 25 words because JavaScript loads
  their lists after the page opens: "Loading…" is dropped, and the page is marked `partial` ("Some text may be missing").
  Sites read before this need Read again to get these fixes.

## How it's built

- `sections.ts`: a page cut at its headings; a section's id is a hash of its heading, plus its place among equal ones.
- `web-picks` (`webPick.model.ts`, `picks.ts`): one document per ticked page. `hash` is the ticked text now, `built` the text
  its entries were written from; comparing the two gives new / in / changed / out. After a reading `reconcilePicks` updates
  them. A page is only called gone on a 404, 410 or redirect, or when it wasn't found by a reading that covered the whole
  site; otherwise it's `unread` and its entries stay. A moved page's ticks follow the redirect.
- `web-knowledge` (`webKnowledge.model.ts`): the entries. Those of a running build have `live: false`.
- `webExtract/knowledge.ts`: the build, a job on `web-extractions.knowledge`, 45-second slices, three calls at once. What was
  ticked at the start is frozen on the picks (`job…`), so ticking during a build is for the next one.
- Small pages share a call. Each entry goes to the page of its first chunk and is checked against that page's text only.
- `sharedKeys` on the run: text shared at the last reading stays shared while two pages have it, so a page more or less
  doesn't make every page look changed.
- An entry the user deleted comes back when its page is written again. Unticking the section keeps it out.

## The chat (WX-13)

Asked for by the user 2026-12-23: a tab to experiment with, "chat would only reply from the generated knowledge base".
`webExtract/chat.ts`; it isn't the projects' chatbot (`library/functions/chatbot`) and nothing is saved.

- Only `live` entries are sent, never the pages. Up to about 80,000 tokens the whole knowledge base goes, cached for five
  minutes; that also keeps it under the 100,000 where Haiku's price goes up.
- Over that, Haiku writes search words from the conversation (in the knowledge base's languages, so a Bangla question finds
  English entries), and the best matches (BM25) up to 25,000 tokens are sent. If that call fails, the question's own words do.
- The answer is JSON: `kind`, `sources`, `text`. An "answer" that names no real entry is replaced by "That isn't in the
  knowledge base." Numbers, emails and links that aren't in the entries sent, or in the person's own messages, are marked.
- One request must end within Heroku's 30 seconds, so Claude gets 26 and low effort.
- Asking needs the edit permission, as it costs money.
