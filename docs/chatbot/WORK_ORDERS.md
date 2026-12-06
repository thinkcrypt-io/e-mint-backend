# Chatbot — work orders

| WO | What | Status |
| --- | --- | --- |
| CB-01 | `chatbotEnabled` on projects + super admin Edit; settings model; kit models; engine (Anthropic / OpenAI / Gemini, knowledge, save_lead, staff pause); tenant API (settings, models picker, documents, demo chat); public chat + staff endpoints | done 2026-11-29 (smoke `chatbot.mjs`, 48 checks) — backend not deployed |
| CB-02 | Tenant panel Chatbot page: locked state, AI & key, behaviour, knowledge (articles, documents, model sources), demo chat, install (website snippet, server channels) | done 2026-11-29 (mint-tenant 9c178e4, pushed); `chatbot` added to PROJECT_PAGES; shows only after the backend deploy |
| CB-03 | Thinkcrypt website: the chat bubble and the Meta webhook call Mint's chatbot (env switch, current bot stays the fallback) | planned |
| CB-04 | Guide in mint-docs, website feature mention | guide done 2026-11-29 (mint-docs 7561b10, docs.mintapp.shop/chatbot); website mention not yet (the feature is per-project, turned on by Mint) |
| CB-05 | Pick which records a page gives the bot (every / only these / all but these, searchable list); a conversation's whole thread on its own record page (bubbles by day, copy/download, follow-up beside it); the Thinkcrypt site's bot reads every page of the Thinkcrypt, Mint and Commerce OS websites from their sitemaps | done 2026-12-01 (backend 06b46cf8, mint-tenant 6d186b4 + 0337241, thinkcrypt-website 2475293) — backend not deployed: the record picker's list needs it |
| CB-06 | Websites the bot reads (Knowledge tab): every page in each site's sitemap as plain text (`library/functions/chatbot/websites.ts`), read at most every 6 h per server, menus/footers kept once, 6k characters a page, 80 pages and 10 sites; knowledge cap 480k characters for Claude/GPT/Gemini (Mint AI keeps 150k) | done + deployed 2026-12-01 (backend 1ae9cda3, mint-tenant 4003cde); Thinkcrypt reads its 3 websites: 127 pages, 391k characters |
| CB-07 | Website chat over socket.io: namespace `/chat` (project key + visitor id, the project's domains only); `chat:hello` (on, name, greeting, look, the visitor's thread), `chat:send` (the reply, no 30 s limit), `chat:message` (a team reply, pushed live). Handled by the HTTP routes over loopback, so the key, the domain check and the rate limit are theirs. New `GET /chatbot/thread` | planned |
| CB-08 | `chat.js` — the chat bubble any website adds with one `<script>`: Shadow DOM, socket.io spoken directly over a WebSocket (no library), HTTP when a WebSocket can't open, the thread kept across pages, team replies live; served at `/public/chat.js` | planned |
| CB-09 | The bubble's look on the Chatbot page (Behaviour → Website bubble): colour, left/right, the button's words, open by itself after N seconds | planned |
| CB-10 | Team replies to website chats from the conversation page: a reply box (website chats only) saves a team message — the bot goes quiet there (D7) and the visitor sees it at once | planned |
| CB-11 | `mint-chat` — a Cloudflare Worker of its own (repo `e-mint/mint-chat`) in the customer's Cloudflare account: puts `chat.js` into every page and carries the chat (script, socket, API) through the site's own domain; one-file bundle for the dashboard | planned |
| CB-12 | Install tab: Script / Cloudflare / your own code / server channels; mint-docs guide; website mention | planned |

Deploy: backend (Heroku, manual) before the website's switch is turned on.
