# Chatbot

An AI assistant a project runs on its own website (and, through the site's server, on Facebook and Instagram).
The tenant panel has a **Chatbot** page per project: which AI and model, the project's own API key, what the bot knows,
how it behaves, and a demo chat. Every chat lands in the project's own models, so tables, record pages and automations
work on them like on any other records.

## Decisions

- **D1 — Super admin turns it on per project.** `TenantProject.chatbotEnabled` (Super admin → Tenant projects → Edit).
  Every project sees the Chatbot page in its sidebar; until it's turned on the page says it's locked and nothing answers.
- **D2 — The project's own key.** The AI is called server side with the API key the team types in (sealed with
  `lib/crypto/secret.ts`, never read back — the panel only learns the last 4 characters). Mint doesn't pay for it.
  This is the second exception to "AI via the user's own AI over MCP": the key is still the user's.
- **D3 — Providers:** Anthropic (Claude, through `@anthropic-ai/sdk`), OpenAI and Google Gemini (their REST APIs).
  The model is a list for Claude and a typed name for the others.
- **D4 — Chats are kit models**, installed the first time the chatbot is saved (and adopted when the project already
  has them, as the Thinkcrypt Website project does):
  - Chat conversations `/chat-conversations`: channel, chat id, name, email, phone, interest, status (open / lead /
    handover / closed), bot off, last message, started on, team notes.
  - Chat messages `/chat-messages`: conversation, from (user / assistant / staff), message.
  - Chatbot knowledge `/chatbot-knowledge`: title, topic, content, bot uses it, order. Uploaded documents become
    articles here (text taken out of PDF, Word, text, Markdown, CSV and HTML files).
- **D5 — What the bot knows** = the instructions on the Chatbot page + active knowledge articles + records of the
  project's own models the team picks (model, which fields, how many, active ones only), rebuilt at most every
  2 minutes and capped at about 150,000 characters.
- **D6 — Leads.** The bot has a `save_lead` tool on every provider. A name with a phone or email makes the conversation
  a `lead`; asking for a person makes it `handover` (never back from handover to lead). The project's automations
  react to that (Thinkcrypt's emails the team).
- **D7 — The team takes over.** A `staff` message in a conversation keeps the bot quiet there for the hours set on the
  page (12 by default); **Bot off** stops it for that conversation; `closed` too.
- **D8 — Where it answers:** `POST /public/api/chatbot/chat?apiKey=mint_pk_…` `{ visitorId, message, page }` for a
  website (rate-limited per visitor and per address). Other channels (`messenger`, `instagram`) and staff messages
  need a server key: `POST /public/api/chatbot/chat` with `channel`, and `POST /public/api/chatbot/staff`.
- **D9 — The demo chat** on the page uses the saved settings plus any unsaved changes, saves nothing and never
  emails anyone (save_lead is answered without writing).

- **D10 — A website's chat runs over socket.io** (namespace `/chat`, websocket only). Heroku drops an HTTP request at
  30 s and a cold Mint AI takes longer; a socket also lets the team's replies reach the visitor at once. The socket
  checks nothing itself: each event goes to the public HTTP route over loopback (`/public/api/chatbot…`) with the
  browser's Origin and address, so the project key, the domain check (D8) and the rate limit are the same everywhere.
- **D11 — `chat.js` is the bubble** (`<script src="https://<api>/public/chat.js" data-key="mint_pk_…" defer>`). It speaks
  socket.io's wire format over a plain WebSocket (no 50 KB client), lives in a Shadow DOM so the site's CSS can't reach
  it, and keeps its visitor id in localStorage. When a WebSocket can't open it uses `POST /chatbot/chat`.
- **D12 — `mint-chat` is a Cloudflare Worker of its own,** separate from mint-edge: a site that wants only the chat
  adds it in its own Cloudflare account with one variable (MINT_KEY). It puts `chat.js` before `</body>` of every
  HTML page and carries `/_mint-chat/*` (the script, the socket, the API) to Mint from the site's own domain.

## Pieces

| Piece | Where |
| --- | --- |
| Settings model | `library/models/tenancy/chatbotSettings.model.ts` |
| Engine (providers, knowledge, reply, documents) | `library/functions/chatbot/` |
| Tenant API `/tenant/api/p/:projectId/chatbot` | `routes-tenant/chatbot.router.ts` |
| Public API `/public/api/chatbot/*` | `routes-public/public.router.ts` |
| Tenant page | `mint-tenant/src/app/chatbot` |
| Website chat socket (`/chat`) | `library/functions/chatbot/socket.ts` |
| The bubble, `chat.js` | `routes-public/chat.ts` |
| Cloudflare Worker | `e-mint/mint-chat` (repo aiasifistiaque/mint-chat) |

Work orders: [WORK_ORDERS.md](WORK_ORDERS.md).
