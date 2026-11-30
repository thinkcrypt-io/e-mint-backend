# Chatbot — work orders

| WO | What | Status |
| --- | --- | --- |
| CB-01 | `chatbotEnabled` on projects + super admin Edit; settings model; kit models; engine (Anthropic / OpenAI / Gemini, knowledge, save_lead, staff pause); tenant API (settings, models picker, documents, demo chat); public chat + staff endpoints | done 2026-11-29 (smoke `chatbot.mjs`, 48 checks) — backend not deployed |
| CB-02 | Tenant panel Chatbot page: locked state, AI & key, behaviour, knowledge (articles, documents, model sources), demo chat, install (website snippet, server channels) | done 2026-11-29 (mint-tenant 9c178e4, pushed); `chatbot` added to PROJECT_PAGES; shows only after the backend deploy |
| CB-03 | Thinkcrypt website: the chat bubble and the Meta webhook call Mint's chatbot (env switch, current bot stays the fallback) | planned |
| CB-04 | Guide in mint-docs, website feature mention | guide done 2026-11-29 (mint-docs 7561b10, docs.mintapp.shop/chatbot); website mention not yet (the feature is per-project, turned on by Mint) |
| CB-05 | Pick which records a page gives the bot (every / only these / all but these, searchable list); a conversation's whole thread on its own record page (bubbles by day, copy/download, follow-up beside it); the Thinkcrypt site's bot reads every page of the Thinkcrypt, Mint and Commerce OS websites from their sitemaps | done 2026-12-01 (backend 06b46cf8, mint-tenant 6d186b4 + 0337241, thinkcrypt-website 2475293) — backend not deployed: the record picker's list needs it |
| CB-06 | Websites the bot reads (Knowledge tab): every page in each site's sitemap as plain text (`library/functions/chatbot/websites.ts`), read at most every 6 h per server, menus/footers kept once, 6k characters a page, 80 pages and 10 sites; knowledge cap 480k characters for Claude/GPT/Gemini (Mint AI keeps 150k) | done 2026-12-01 (mint-tenant 4003cde) — backend not deployed; then add www.thinkcrypt.dev, www.mintapp.site, commerce.tcrypt.site to Thinkcrypt's bot |

Deploy: backend (Heroku, manual) before the website's switch is turned on.
