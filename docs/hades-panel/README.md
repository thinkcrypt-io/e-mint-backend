# Hades panel: the app where a business hires Hades

Plan, 2026-12-16. Work orders: [WORK_ORDERS.md](WORK_ORDERS.md). Progress and the next step: [HANDOFF.md](HANDOFF.md).
Builds on [`docs/chatbot`](../chatbot/README.md) (the engine, knowledge, chat.js, mint-chat Worker, Meta, WhatsApp, voice),
[`docs/social-connect`](../social-connect) (one Mint Meta app, Embedded Signup) and [`docs/spaces`](../spaces/README.md).
The product and its six skills come from the Hades website (`e-mint/mint-ai-website/PLAN.md`, hades.tcrypt.site).

## The user's words (2026-12-16)

> create a panel like mint for hades, plan - just the hades features, user registers, opens the hades panel configures,
> gives knowledgebase and installs hades. plan the full panel and write the work orders properly. create a repo and
> deploy to hades.mintapp.dev
>
> also the panel should have the full step by step setup so that user has a very easy setup and configuration
>
> the hades panel should be like mint-tenant so that nothing new is there but theme like hades — i mean create a new
> theme for hades

So the panel is the Hades product, not Mint. A business owner registers, a guided setup walks them through everything
step by step, and at the end Hades answers on their website and social inboxes. After that the panel is where they
read conversations, pick up leads and bookings, and tune Hades. There are no models, builders, automations or developer
tools anywhere.

## The customer's path

```
hades.tcrypt.site ──"Hire Hades"──▶ hades.mintapp.dev/register ──▶ /setup (7 steps) ──"Go live"──▶ /home
```

1. **Register** (one screen): your name, work email, password, business name. Country is guessed from the browser and
   can be changed. Nothing else. They land in the setup wizard signed in.
2. **Setup wizard** (`/setup`): seven short steps. Each one is a single screen with a working default, so "Continue"
   always works. Progress is saved after every field, and they can leave and come back to the same step.
3. **Go live**: Hades starts answering on the channels they installed. The wizard becomes a checklist on Home for
   anything they skipped.
4. **Every day**: Home, Inbox, Leads, Bookings. Knowledge, Skills and Hades's settings when they want to change something.

## The setup wizard: easy first

The rules that make it easy (D7):

- **Never ask for what we can find.** Step 1 reads their website and fills in the business name, what they do, contact
  details, languages and pages. They only correct it.
- **Every step has a default that works.** Skipping is always allowed ("Skip, use the default"), and the default is safe.
- **At most three things to decide per screen.** Anything advanced is folded under "More options".
- **Plain words.** Hades is "Hades" or "your agent", never "bot" or "provider". The skill's real tool name is shown in
  mono next to the plain title, as on the website.
- **See it before you commit.** A live preview of the chat bubble sits beside steps 2 to 5, and step 6 is a real test chat.
- **One help link per step**, to that step's section of the Hades docs (hades.tcrypt.site/docs). This follows the
  doc-links-on-every-step rule.

| # | Step | What they see | What they decide | Default | Saves to |
|---|---|---|---|---|---|
| 1 | **Your business** | Type your website (or "I don't have one"). Hades reads it and shows what it found: name, one-line description, contact, opening hours if listed, languages, *N pages Hades will learn from*. | Correct anything wrong | What the site says | `hades.business`, `websites[]` |
| 2 | **Meet your Hades** | Name, job (Sales & support / Support / Sales / Receptionist), tone (Warm / Professional / Playful), first message. Live bubble preview. | Job and tone | "Hades", Sales & support, Warm | `name`, `greeting`, `hades.persona` → compiled `instructions` |
| 3 | **Teach Hades** | The website from step 1 (pages read). Upload files (PDF, Word, CSV, text). Questions & answers: suggested ones taken from the site to tick, plus your own. A meter: *Hades knows enough to start*. | Tick suggestions, add files | The website alone | `chatbot-knowledge`, `websites[]` |
| 4 | **Skills** | Six cards, one per skill. Each has a switch and the one setting it needs (D11). | Switches and where alerts go | Knowledge, leads and handover on, alerts to the owner's email | `hades.skills` |
| 5 | **Power** | Two cards: **Hades credits** (default, shows the trial balance) or **Your own AI key** (provider, paste the key, Test). | Credits or own key | Credits (trial) | `provider`, `model`, `apiKey` |
| 6 | **Try it** | A real chat with everything saved so far, with tool calls shown as they happen. "Fix this answer" on any reply saves a question & answer. | Nothing, just try | | `chatbot-knowledge` |
| 7 | **Install** | Where Hades works: **Website** (one line to copy, tabs for WordPress / Shopify / Wix / Webflow / Squarespace / HTML, "Email it to my developer", **Check install**), **Cloudflare (no code)**, **Messenger & Instagram** (Connect Facebook), **WhatsApp** (Connect WhatsApp). Then **Go live**. | One channel at least | Website | existing chatbot install + Meta + WhatsApp |

## After setup: the panel

The addresses below are the target. Until each page's WO, the sidebar (`HADES_NAV`) opens the mint-tenant screen that
does the job: Inbox = `/<project>/chat-conversations`, Hades / Knowledge / Voice / Install = `/<project>/chatbot?tab=…`,
Messenger & Instagram and WhatsApp = `/<project>/social-bot`, Team = `/<project>/project-people`.

| Sidebar | Page | What it does | Built from |
|---|---|---|---|
| **Home** | `/home` | Hades's status (live, paused, out of credits), today's chats, leads and bookings, credits left, recent conversations, setup checklist if anything was skipped | new facade `hades/overview` |
| **Inbox** | `/inbox`, `/inbox/[id]` | Every conversation from every channel. Filters: open, lead, handed over, closed. The thread, take over / give back, reply (website live; Messenger, Instagram, WhatsApp through the staff send), team notes | chat-conversations + chat-messages, CB-10 reply, socket push |
| **Leads** | `/leads` | Everyone who left a name and contact, with what they wanted and the chat. Status, export CSV | chat-conversations `status: lead` |
| **Bookings** | `/bookings` | Appointments Hades booked: upcoming, past, cancelled. Opening hours and slots | new kit model `appointments` (HD-15) |
| **Knowledge** | `/knowledge` | Websites (re-read now), files, questions & answers, and **Unanswered**: what customers asked that Hades didn't know, each with "Add the answer" | chatbot knowledge API + new insights |
| **Skills** | `/skills` | The six skills and their settings | `hades.skills` |
| **Hades** | `/agent` | Name, job, tone, first message, rules ("never promise discounts"), languages, chat bubble look, voice | existing settings + bubble + voice |
| **Install** | `/install` | Website, Cloudflare, Messenger & Instagram, WhatsApp, each with its status and last activity | existing install, Meta, WhatsApp, Cloudflare |
| **Power & credits** | `/power` | Credits or own key, balance, replies left, burn rate and days left, usage by day, the rate card, buy credits, plan ([CREDITS.md](CREDITS.md)) | new wallet (HD-23) |
| **Team** | `/team` | Invite teammates who answer chats (WO-50 project members, Member role) | existing invitations |
| **Account** | `/account` | Profile, password, two-factor, sessions, sign out | existing tenant account API |
| **Help** | link | Hades docs, contact support | hades.tcrypt.site/docs, support tickets |

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **A Hades customer is a Mint tenant account.** Registering is tenant `POST /auth/register` with `product: 'hades'`. It creates the TenantUser, the Organization (the business) and the Hades project in one go, and answers with the token. | Email verification, forgot password, sessions, two-factor, notifications and invitations all exist for tenant accounts. The chatbot API (`/tenant/api/p/:id/chatbot/*`) already serves the project owner, so most screens need no new endpoint. |
| D2 | **A Hades is a project with `type: 'app'` and `edition: 'hades'`** (`PROJECT_EDITIONS` gains `hades`). Making one (at sign-up or with New project, `edition: 'hades'` on an app project) sets `chatbotEnabled: true` — the edition is the unlock, where other projects wait for the super admin — and writes ChatbotSettings with the Hades defaults (built-in AI, not live). The kit chat models are built by the first settings save, as for any chatbot. | It reuses everything keyed on the project and the chatbot, with no new type to thread through the tenant app. Phase 1 is one Hades per account, but nothing stops a second one later (agencies, more brands). |
| D3 | **`mint-hades` is a copy of mint-tenant with a new Hades theme** (the user's call, 2026-12-16), the way mint-commerce is. `IS_HADES_PANEL` opens only Hades's pages (`HADES_ACCOUNT_PAGES`, `HADES_PROJECT_PAGES`, `HADES_MODELS` in `panel.ts`; `proxy.ts` redirects the rest) and the sidebar is a fixed `HADES_NAV`. The `hades` theme in `theme/palettes.ts` (paper `#f4f3ee`, ink `#0d0d0c`, ember `#ff4a1c`, Inter Tight, JetBrains Mono labels, square corners) is always on (`HADES_THEME_ONLY`). | Nothing new where mint-tenant already has the screen: the chatbot, knowledge, voice, install, Messenger/WhatsApp, inbox tables and team all come as they are, and their fixes flow in by copying. The theme carries the look of the site the customer just left. Pages in the table above that mint-tenant lacks (Home overview, Leads, Bookings, Skills, Power) are built as new pages in mint-hades by their WOs. |
| D4 | **Address: `hades.mintapp.dev`** on the Vercel project `mint-hades`. `hades` joins `RESERVED_SPACES`. | `*.mintapp.dev` stays on mint-panel. An exact name wins over the wildcard on Vercel, as `app.`, `admin.` and `docs.mintapp.dev` already do. |
| D5 | **A small facade `/tenant/api/p/:id/hades/*`** for what the chatbot API lacks: setup state, reading the site, suggested Q&As, skills, overview numbers, unanswered questions, bookings, credits. Everything else calls the existing chatbot endpoints. A tenant app opening an `edition: 'hades'` project sends the user to the Hades panel. | One way in, no duplicated logic. |
| D6 | **Setup state is on ChatbotSettings `hades.setup`**: `{ step, done: { business, agent, knowledge, skills, power, test, install }, liveAt }`. The panel opens `/setup` until `liveAt` is set. Other pages stay reachable, and Hades simply doesn't answer until **Go live** (the existing `live` switch). | Nothing locks people out of their own panel. "Go live" is one clear moment. |
| D7 | **Easy by default** (the rules in "The setup wizard" above). | The user's words: "very easy setup and configuration". |
| D8 | **Power: Hades credits or your own key.** Credits = provider `hades` (new in `CHATBOT_PROVIDERS`): Hades runs on Thinkcrypt's own AI account (Claude Haiku 5.5, server side, Thinkcrypt's key), like Thinkcrypt's own bot. Own key = the existing project-key providers (Anthropic, OpenAI, Gemini). | The site sells exactly this choice. It's a second exception to the "AI through the user's own AI over MCP" rule (the first is Thinkcrypt's bot), because Hades is a paid product where we sell the thinking. |
| D9 | **Credits are a wallet per organization**: `HadesWallet { balance, trialEndsAt, plan }` + `HadesLedger { kind: trial/topup/included/reply/refund/adjust, credits, conversation, tokens }`. A reply on provider `hades` is charged after it's sent, by the tokens it used, at Anthropic's price × 15 % VAT × overhead × markup (**[CREDITS.md](CREDITS.md)**, the user's call 2026-12-16). At zero, Hades sends the fallback line and emails the owner. Low balance (20 %) and empty both email. | One balance even when an account has several Hades. The ledger explains every number on the Power page. Metering by real tokens keeps every reply above cost, whatever the model or knowledge size. |
| D10 | **Everyone pays a basic fee; credits are only for Hades's own AI** (the user's call, 2026-12-16). With their own key a customer pays the basic fee only; on Hades credits they pay the basic fee plus credits. Plans (Trial 7 days, Solo / Growth / Agency) set the fee and the limits: how many Hades, channels, knowledge size, teammates, monthly included credits. Phase 1: trial on sign-up, the super admin sets a plan by hand. | The fee pays for the platform, credits pay for the AI. Checkout waits for the gateway decision (question 3). |
| D11 | **Skills live on ChatbotSettings `hades.skills`**. The engine offers the AI only the tools that are switched on. | `search_knowledge` (always on), `capture_lead` (alerts to these emails; the existing `save_lead`), `check_product_availability` (source: a Mint store you own / a product file / your Shopify or WooCommerce site), `book_appointment` (opening hours, slot length, gap, days ahead), `send_email` (from Hades with reply-to your email; daily cap), `handover_to_human` (when: they ask / unhappy / not sure; alert these emails). |
| D12 | **Bookings are a kit model `appointments`** (name, email, phone, service, starts, ends, status, conversation, notes), installed with the chat models. Free slots come from weekly hours − bookings − closed days. A confirmation goes to both sides with a cancel link. | Same as the chat models: records the panel and automations can use. Google Calendar comes later (question 5). |
| D13 | **Products for `check_product_availability`** come from one source: a Mint store project the same account owns (products, variants, stock), a CSV or sheet uploaded into kit model `hades-products`, or the site's own feed (Shopify `/products.json`, WooCommerce Store API), read like websites with a 6 h cache. | Covers stores on Mint, on Shopify or Woo, and anyone with a spreadsheet. |
| D14 | **Alerts**: a new lead, a handover and a new booking each send an email and a panel notification to the people set on the skill. | Easy to start with. WhatsApp alerts can come later. |
| D15 | **The super admin** gets Oversight → Hades accounts (admin repo): list, credits ± with a reason, plan, suspend. | Hand-run until checkout exists. |

## Backend: what exists and what's new

| Need | Exists | New |
|---|---|---|
| Accounts, sign-in, reset, verify email, 2FA, sessions | tenant `/auth/*` | `product: 'hades'` on register (HD-02) |
| Agent settings, knowledge, documents, websites, test chat | `/tenant/api/p/:id/chatbot/*` | `hades` block on ChatbotSettings |
| Website chat, bubble look, team replies | chat.js, socket `/chat`, CB-09/10 | |
| Cloudflare install | CB-13 | |
| Messenger, Instagram, WhatsApp | `/chatbot/meta/*`, `/chatbot/whatsapp/*` | |
| Leads, handover | `save_lead`, conversation status | alerts (HD-13) |
| Read the site in step 1, suggested Q&As | `websites.ts`, siteCheck `fetchPage` | `hades/site-read`, `hades/suggest` (HD-04, HD-06) |
| Products, bookings, email to customer | | HD-14, HD-15, HD-16 |
| Credits, plans | | HD-23 to HD-26 |

## Open questions for the user

1. ~~What a credit buys and what it costs.~~ Answered 2026-12-16: credits by real tokens, 1 credit = $0.01, see [CREDITS.md](CREDITS.md). Still open there: the basic fee's amount and period, VAT on our own sales, packs, expiry.
2. **Trial**: 7 days (the site says so) and how many credits? Suggested: 7 days or 200 replies, whichever comes first.
3. ~~Checkout~~ Answered 2026-12-26: Polar and Paddle, chosen in the super admin (HD-24). USD only.
4. ~~Own key~~ Answered 2026-12-16: the basic fee only, no credits and no per-reply fee.
5. **Bookings**: built-in calendar only at first, with Google Calendar later?
6. **Mint access**: can a Hades customer also open their project at app.mintapp.shop (an upsell to full Mint), or are they Hades-only?
7. **Email sender** for `send_email` and booking confirmations: a Hades address with reply-to the business, or the business's own SMTP ([messaging](../messaging))?
