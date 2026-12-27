# Hades panel: work orders

Plan: [README.md](README.md). Drafted 2026-12-16. Progress and the next step: [HANDOFF.md](HANDOFF.md).

When a WO is done:

- Commit and push it. Backend goes to `mint` v3 (worktree `e-mint-v3/backend`); the app goes to `aiasifistiaque/mint-hades` main, where a push is a Vercel deploy.
- Put the help link on every new step or panel, pointing to that section of the Hades docs (`mint-ai-website/content/docs`).
- Update the Hades website and its `chatbot-knowledge` when the product changes.
- Write the status and the hashes here and in HANDOFF.md.

The backend deploy is manual (the user), so a panel feature that needs new backend code works on prod only after that.

## Status

### Phase 0: the app and accounts

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| HD-01 | `mint-hades` = mint-tenant copy: the Hades theme (always on), Hades-only pages + fixed sidebar, Hades branding and sign-in look, one-step register (`product: 'hades'`) → `/setup`, the 7-step setup wizard on the existing chatbot API, Vercel project + `hades.mintapp.dev` | mint-hades | M | done 2026-12-16 (e3918ce, ea7c319) |
| HD-02 | Register with `product: 'hades'`: org + project `type: 'app'`, `edition: 'hades'`, `chatbotEnabled`, Hades ChatbotSettings defaults (trial wallet waits for HD-23). `hades` in `PROJECT_EDITIONS` and `RESERVED_SPACES`. `GET /tenant/api/hades/me`. The tenant app sends Hades projects to the panel. Smoke `hades-register.mjs` | backend + mint-tenant | M | done 2026-12-16 (backend 5c75666b, not deployed) |
| HD-03 | Panel account: pick the Hades project from `hades/me`, verify-email banner + code, reset password page, sign out everywhere, `/account` (profile, password, 2FA, sessions) | mint-hades | S | todo |

### Phase 1: the setup wizard (the heart of it)

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| HD-04 | Step 1 **Your business**: `POST hades/site-read` (home + sitemap through siteCheck `fetchPage`: name from og:site_name/title, description, emails/phones, hours if listed, languages, page count); save `hades.business` + `websites[]`; "I don't have a website" path | backend + mint-hades | M | done 2026-12-16 |
| HD-05 | Step 2 **Meet your Hades**: name, job, tone, first message, language. Presets compile to `instructions` (`chatbot/hades/presets.ts`, editable later as "Rules"). Live bubble preview from `bubble` | backend + mint-hades | S | todo |
| HD-06 | Step 3 **Teach Hades**: the website's pages read, file upload (existing `/documents`), Q&A (chatbot-knowledge), `POST hades/suggest` turns site pages into suggested Q&As to tick, plus the "knows enough to start" meter | backend + mint-hades | M | todo |
| HD-07 | Step 4 **Skills**: six cards with switches and each one's single setting; `hades.skills` saved; the engine offers only the tools that are on (skills that aren't built yet show "coming soon") | backend + mint-hades | M | todo |
| HD-08 | Step 5 **Power**: provider `hades` (credits, Thinkcrypt's key, Haiku 5.5) added to `CHATBOT_PROVIDERS`; the credits card shows the trial balance; the own-key card uses the existing provider + key + Test | backend + mint-hades | S | todo (the `hades` provider is done in HD-31; left: the trial balance and the own-key Test) |
| HD-09 | Step 6 **Try it**: test chat on the existing `/try` with tool calls returned and shown; "Fix this answer" saves a Q&A | backend + mint-hades | S | todo |
| HD-10 | Step 7 **Install** + **Go live**: website line with platform tabs, "Email it to my developer", **Check install** (`hades/check-install` finds chat.js with this key on their page); Cloudflare, Messenger & Instagram, WhatsApp through the existing flows; Go live sets `live` + `hades.setup.liveAt` | backend + mint-hades | M | todo |
| HD-11 | Wizard comfort: resume at the saved step, skip with defaults, progress saved per field, Home checklist for skipped steps, one help link per step | mint-hades | S | todo |

### Phase 2: the six skills, for real

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| HD-12 | `search_knowledge` as a real tool once knowledge passes the prompt cap (search the articles and pages, return the best few), so big businesses fit | backend | M | todo |
| HD-13 | `capture_lead` alerts (email + panel notification to the skill's people) and `handover_to_human` rules (they ask / unhappy / not sure) with alerts and the existing pause | backend | S | todo |
| HD-14 | `check_product_availability`: sources = a Mint store you own, a CSV/sheet into kit `hades-products`, or a Shopify / WooCommerce feed (6 h cache); answers stock, price, variants | backend + mint-hades | M | todo |
| HD-15 | `book_appointment`: kit `appointments`, weekly hours, slot length, gap, days ahead, closed days; free slots; confirmation to both sides with a cancel link; the Bookings page | backend + mint-hades | L | todo |
| HD-16 | `send_email`: email the customer (quote, summary, confirmation) from the Hades sender with reply-to the business and the team copied; daily cap; logged on the conversation | backend | M | todo |

### Phase 3: everyday pages

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| HD-17 | **Home**: `hades/overview` (live state, today's chats / leads / bookings, credits, recent conversations), setup checklist | backend + mint-hades | M | todo |
| HD-18 | **Inbox**: every channel, filters, thread by day, take over / give back, reply (website live over the socket; Messenger / Instagram / WhatsApp through the staff send), notes, new-message sound + tab badge | mint-hades (+ backend staff send per channel) | L | todo |
| HD-19 | **Leads**: list, status, the chat beside it, export CSV | mint-hades | S | todo |
| HD-20 | **Knowledge** page + **Unanswered** (`hades/unanswered`: questions Hades couldn't answer, grouped; "Add the answer" makes a Q&A) | backend + mint-hades | M | todo |
| HD-21 | **Skills**, **Hades** (persona, rules, bubble look, voice) and **Install** pages: the wizard's screens as tabs, with status and last activity per channel | mint-hades | M | todo |
| HD-22 | **Team**: invite teammates as project members (Member role), who answer the Inbox; remove; roles limited to Owner / Teammate | mint-hades | S | todo |

### Phase 4: credits and plans

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| HD-23 | `HadesWallet` + `HadesLedger` (milli-credits); `HadesPricing` settings (VAT, overhead, gateway, markup, credit price, Anthropic prices); trial on register; meter each reply on provider `hades` by its tokens of each kind ([CREDITS.md](CREDITS.md)); Haiku prompts kept under 100K tokens; out of credits → fallback line + email; low-balance email; **Power & credits** page (balance, replies left, burn rate, days left, usage by day, rate card, ledger) | backend + mint-hades | M | done and deployed 2026-12-26 (v349; not tried on a real Anthropic account). Balance, days left and history are on **Billing**; left out: rate card, use by model, most expensive chats, expiry |
| HD-24 | **Buy credits and plans** (user asked 2026-12-26: "integrate both polar and paddle … from superadmin we can select which gateway we want currently and provide the apikeys there. also if we want the sandbox or real account"): super admin **Hades → Payments** picks Polar, Paddle or none, sandbox or live for each, and keeps the keys. Hades panel **Billing** sells the packs and plans of Hades → Plans & fees. Smoke `hades-payments.mjs` | backend + admin + mint-hades | L | done and deployed 2026-12-26 (v349; not tried on a real Polar or Paddle account) |
| HD-25 | Basic fee + plans (Trial, Solo, Growth, Agency): the fee, limits on Hades count, channels, knowledge size, teammates, included credits; enforced; upgrade screen | backend + mint-hades | M | waits for the basic fee's amount and period |
| HD-26 | Super admin: Oversight → Hades accounts (list, credits ± with a reason, plan, suspend; credits sold, Anthropic cost, VAT, margin) and **Hades → Pricing** (the `HadesPricing` settings with the rate card worked out live) | admin + backend | S | todo (list and suspend: done in HD-30) |

### Phase 5: launch

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| HD-27 | Hades website: "Hire Hades" and "Sign in" go to hades.mintapp.dev; the docs get a "Set up in the panel" section per wizard step (the help links' targets); `chatbot-knowledge` updated | mint-ai-website + Mint project "mint ai" | S | todo |
| HD-28 | Hades sells Hades: the "mint ai" project hires its own Hades (its knowledge already exists) and the site runs it | mint-ai-website | S | todo |
| HD-29 | A demo login (view only, 1-hour link like DL-01…06) into a filled Hades, linked from the site | backend + mint-ai-website | S | todo |
| HD-30 | **Every country** (`hades-countries`: flag, phone extension) in the sign-up, New organization and organization settings; super admin **Hades → Countries** (edit, switch off) and **Hades → Sign-ups** (business, country, Hades, setup, live, suspend) | backend + mint-hades | S | done 2026-12-16 (backend not deployed) |
| HD-31 | **Hades AI from the super admin**: provider `hades` (the choice a new Hades starts with) answers with the Anthropic key and model set in admin **Hades → Hades AI** (`hades-ai` collection, key sealed, last four shown); no key yet → RunPod. Hades projects only. No credits or metering yet (HD-23). Smoke `hades-register.mjs` | backend + admin + mint-hades | S | done 2026-12-16 (backend not deployed) |
| HD-32 | **Hades configuration in the super admin** (user asked 2026-12-16): **Hades → Hades AI** picks which AI answers (Anthropic, OpenAI, Google Gemini or RunPod) with a key and model for each; **Hades → Plans & fees** (plans: basic fee in $ and ৳, trial/once/month/year, credits included, limits; credit packs; how long bought credits last); **Hades → Token pricing** (VAT, overhead, gateway, markup, credit price, each model's price per kind of token with the long-prompt price, cost examples). One `hades-pricing` document (`library/functions/hadesPricing.function.ts`, `routes-admin/hadesPricing.router.ts`); a token-pricing save bumps its version for HD-23's ledger. Guides `/docs/hades-ai`, `/docs/hades-pricing`. The pricing half of HD-26 | backend + admin | S | done 2026-12-16 (backend not deployed) |
| HD-33 | **How Hades learns the website** (user asked 2026-12-16: "when a website link is given, ai should read the whole website … a modal that if users want ai analysis of website or just read the sitemap, ai analytics would cost them tokens - from {amount} to {amount}"): after step 1 saves a website (and from *Teach Hades*) the panel asks **Just read the pages** (free, word for word as before) or **AI analysis**. `POST hades/site-estimate` reads the pages (the chatbot's reader, 80 pages, 6000 chars) and prices the analysis as a credit range on the Hades AI model (3–4.5 chars a token; notes 6%+300 to 25%+800 tokens a call, 200K chars a call); own key → a $ range billed by their provider; Hades's own model → free. `PUT hades/site-mode` `analysis` runs in the background (`hadesSiteAnalysis.function.ts`, `providers.write` returns token usage) and saves `hades.siteAnalysis` (status, notes, usage, credits, pricingVersion); `knowledge.ts` uses the notes instead of that site's pages. Provider errors on Hades AI reach the customer as one plain line. Credits are worked out and stored, **not taken** until HD-23. Docs: hades.tcrypt.site/docs/websites#ai-analysis. Smoke: `scripts/tenancy-smoke/hades-site-analysis.mjs`. | | | |
| HD-34 | **A daily cap on Hades AI**: Hades → Hades AI → Replies a day (`dailyCap`, 500 until set, 1…1,000,000). An agent on Hades AI answers at most `min(its owner's own "answers a day", the cap)`; past it visitors get the fallback line and the AI isn't asked. The tenant Chatbot page is told the cap (`hadesCap`). Smoke `hades-ai-cap.mjs` | backend + admin + mint-hades | S | done 2026-12-17 (backend not deployed) |
| HD-35 | **Hades learns from files and websites, for credits** (user asked 2026-12-27: "make the knowledge generation from pdf or website like what we did on the superadmin panel … selected package should have the number of credits. upon knowledge generation or chat, the credits would decrease"): the super admin's Document and Web extraction in Chatbot → Knowledge, with credits instead of dollars; the package and its credits on Knowledge and Billing. See below | backend + mint-hades + mint-docs | L | done 2026-12-27 |
| HD-36 | **Usage** (user asked 2026-12-27: "a option called usage, also the credits available. on click should go to the usage page"): the account menu's Usage row shows the credits left and opens `/usage`: credits, today's limits, credits by day, what used them (channel, analysis, knowledge), by Hades when an organization has more than one (only for those who manage it), and the 30-day history. `GET hades/usage?tz=` (`hadesPay/usage.ts`) for build or manage-projects. Only limits that are applied are shown: answers a day (`dailyLimitOf`, now shared with `reply()`), voice minutes, files, websites. Plan limits (HD-25) aren't enforced, so they aren't there. Smoke `hades-usage.mjs` | backend + mint-hades + guides | M | built 2026-12-27, not deployed |
| HD-37 | **The chatbot's tabs are pages** (user asked 2026-12-27: "separate sidebar options, with a dedicated full page. not smaller tabs"), mint-hades only: `/chatbot` = AI & key, `/chatbot/behaviour`, `/knowledge`, `/voice`, `/install`, each in the sidebar. `chatbot/layout.tsx` (`HadesProvider`) keeps unsaved changes and the test chat between them; `HadesPage` is the frame; `?tab=` links redirect. The test chat is beside AI & key, Behaviour and Voice, and behind a button on Knowledge and Install | mint-hades + guides | M | built 2026-12-27, not deployed |

Order: HD-01 → 02 → 03 → 04 to 11 (the wizard, in step order) → 13 → 17 → 18 → 19 → 23 → 27. Then the rest by the
user's pick. HD-25 waits for the answer to question 1.

## Specs

### HD-01: the app (done 2026-12-16)

- Repo `e-mint/mint-hades` → `aiasifistiaque/mint-hades` (private), Vercel project `mint-hades`, domain `hades.mintapp.dev`, port 3800 locally.
- A copy of mint-tenant (D3): `git archive` of mint-tenant 74e9f58, then the Hades changes. Env as mint-tenant: `NEXT_PUBLIC_BACKEND=https://api.mintapp.cloud/tenant/api`, `NEXT_PUBLIC_URL=https://hades.mintapp.dev`, `NEXT_PUBLIC_SIDEBAR_TYPE=server`. Push to main deploys.
- `panel.ts`: `IS_HADES_PANEL`, `APP_NAME='Hades'`, the three allow-lists; `proxy.ts` `hadesHidden()` redirects any other page to `/dashboard` or `/<project>/chatbot`. `useSidebarNav.ts` `HADES_NAV` (Home, Set up Hades, Inbox, Hades, Knowledge, Voice, Install, Messenger & Instagram, Team).
- Theme: `hades` in `palettes.ts` (light + dark palettes and a full look), `DEFAULT_THEME='hades'`, `HADES_THEME_ONLY` forces it and hides the Themes menu item; `theme/index.ts` global CSS defaults are the Hades look too, so signed-out pages match. Inter Tight via a Google Fonts stylesheet in `app/layout.tsx` (not `next/font/google`).
- Branding: metadata, manifest, `icon.svg`, `apple-icon.png` and `public/icons/*` from the Hades mark; `AuthFrame.tsx` redrawn in the website's look (ink band, ember eye, square fields); `/` redirects to `/dashboard`.
- Register: one step (name, email, password, business, country), sends `product: 'hades'`; if the server refuses `product` (HD-02 not deployed) it signs up without it. Then `/setup` (`sessionStorage panel:next`, read once by `NotLoggedIn`).
- `/setup` (`src/app/setup`): with no project, step 1 creates it (`type: 'app'`, `edition: 'hades'`, retried without `edition` if refused) and opens `/<project>/setup?step=2`. Steps 2–7 save through `PUT chatbot` (name/greeting/instructions, websites, collectLeads, provider/key/model, live), Try it is the chatbot's DemoChat, and each step has a "How this works" link to hades.tcrypt.site/docs. Done steps: from the settings, else localStorage `hades-setup:<project id>` (moves to the server in HD-04). A locked project (no `chatbotEnabled`) shows a banner and can't save — that's every new project until HD-02 is deployed.

### HD-02: register a Hades (done 2026-12-16)

As built (backend 5c75666b; mint-hades a8bd310; mint-tenant: see Status in HANDOFF.md):

- `library/functions/hades.function.ts`: `HADES_PROJECT`, `hadesUrl()` (`HADES_FRONTEND_URL`, default
  https://hades.mintapp.dev), a projectHooks.created hook writing the first ChatbotSettings for `edition: 'hades'`
  (`name: 'Hades'`, `provider: 'runpod'` — the built-in AI, so nothing is pasted first — `live: false`), `hadesProjects()`
  for `hades/me`, `hadesWelcomeMail()`.
- `createProject`: `edition: 'hades'` → `chatbotEnabled: true`; a Hades named like its organization gets the
  organization's slug as its address (not `<org>-<org>`).
- Register: `product: 'hades'` → the project named for the business, `TenantUser.product = 'hades'`, the Hades welcome
  (link to `<hades>/<publicSlug>/setup`) instead of MINT's, and `{ token, project }`. If the project can't be made the
  sign-up still succeeds (logged) and the panel's step 1 makes it.
- New project: `edition` `hades` for `type: 'app'` only, `seo` for `type: 'website'` only (400 otherwise).
- `GET /tenant/api/hades/me` → `{ user, projects: [{ _id, name, publicSlug, organization, live, createdAt }] }`.
  Setup state joins it in HD-04.
- The chat models are not built at sign-up: the first `PUT chatbot` (setup step 2) builds them, as for every project.
- Panel logins (`panelAuth`, `app`) are unchanged: mint-hades signs in owner accounts, not panel logins.
- mint-hades: a sign-up with `project` in the answer goes straight to `/<publicSlug>/setup?step=2`.
- mint-tenant (3f54aa6): a Hades project shows as "Hades" and opens `<hades>/<publicSlug>/chatbot` in a new tab.

The original spec:

- `routes-tenant/auth/auth.router.ts` register: optional `product: Joi.valid('hades')`. When it's `hades`: after `createOrganization`, `createProject(req, org, { name: <organization>, type: 'app' }, { edition: 'hades', chatbotEnabled: true })`. Then install the kit chat models (as the first chatbot save does), write ChatbotSettings `{ name: 'Hades', provider: 'hades', live: false, hades: { setup: { step: 1, done: {} } } }` and the trial wallet (once HD-23 exists; until then, nothing).
- Skip the tenant onboarding questions and the Mint welcome email, and send a Hades welcome instead ("Your Hades is ready to set up", link to `/setup`).
- `GET /tenant/api/hades/me` → `{ user, projects: [{ _id, name, publicSlug, setup, live }] }` for projects with `edition: 'hades'` in the user's organizations.
- mint-tenant: a project with `edition: 'hades'` shows "Open in Hades" and goes to hades.mintapp.dev, not the Mint pages.
- `hades` in `RESERVED_SPACES` (and a check that no project already uses it).
- Smoke `scripts/tenancy-smoke/hades-register.mjs`: register → token → `hades/me` lists one project at step 1 → a second register with the same email is refused → a plain register (no product) still makes no project.

### HD-04: Your business (done 2026-12-16)

As built (backend 8b56f623, not deployed; mint-hades d15d8e7):

- ChatbotSettings `hades.setup` `{ step 1–7, done: { business, agent, knowledge, skills, power, test, install }, liveAt }`
  and `hades.business` `{ name, about, website, noWebsite, emails[], phones[], address, hours, languages[], pages,
  readAt }`. The panel's step keys map to these: business, meet→agent, teach→knowledge, skills, power, try→test,
  live→install.
- `library/functions/hadesSite.function.ts` `readBusinessSite(url)`: the home page through siteCheck `fetchPage`
  (redirects followed, the final address kept), JSON-LD Organization/LocalBusiness first, then og:site_name /
  application-name / the title (cut at separators; a headline falls back to the domain's own name); description;
  `mailto:` emails always, emails in the text only at the site's own domain (testimonials carry made-up ones);
  `tel:` + JSON-LD phones; openingHours(Specification); address; `lang` + hreflang; the contact (else about) page
  when emails or phones are missing; the sitemap (index: first 5) for the page count, capped at the chatbot's 80.
  A site that can't be reached says why in words (`unreachable()` in siteCheck: no such address, refused, certificate,
  too slow).
- `routes-tenant/hadesProject.router.ts` at `/p/:id/hades` (not on panel logins): `GET /` (state with defaults,
  readable while locked), `PUT /setup`, `POST /site-read` (12 a minute, saves nothing, 422 `site_unreadable`),
  `PUT /business` (name required; the website goes first in `websites[]`; marks business done). Saves need the
  chatbot unlocked (403 `chatbot_locked`); a project without settings gets `hadesDefaults()` first.
- `hades/me` projects carry `setup: { step, done, of: 7, complete }`.
- Private addresses are refused in production only (`fetchable`, as for the chatbot's websites).
- mint-hades: step 1 is the website reader + fields; done steps and the step to come back to come from the server
  (falls back to localStorage against a server without HD-04); Meet and Teach start from step 1's answers; sign-up
  and new projects open `/setup?step=1`. Also: the phone layout no longer stretches to the step rail, and the footer
  says Hades.
- Smoke `scripts/tenancy-smoke/hades-setup.mjs` (29 checks; reads hades.tcrypt.site, so it needs the internet).

### Facade routes (HD-04 onward)

Mounted at `/tenant/api/p/:projectId/hades`, for the owner and project members:

| Route | WO |
|---|---|
| `GET /` → setup state, business, persona, skills, live | HD-04 |
| `PUT /setup` `{ step, done }` | HD-04 |
| `POST /site-read` `{ url }` | HD-04 |
| `PUT /business`, `PUT /agent` | HD-04, HD-05 |
| `POST /suggest` → suggested Q&As | HD-06 |
| `PUT /skills` | HD-07 |
| `POST /check-install` `{ url }` | HD-10 |
| `POST /go-live`, `POST /pause` | HD-10 |
| `GET /overview` | HD-17 |
| `GET /unanswered` | HD-20 |
| `GET /billing?tz=` → `credits`, `testCredits`, `use` | HD-23 (instead of `GET /wallet` and `GET /ledger`) |

### HD-23: replies and website analyses take credits (done 2026-12-26, as built)

- **Rules:** [CREDITS.md](CREDITS.md), "When credits stop Hades".
- **Tokens** (`chatbot/providers.ts`): every AI call reports its tokens by kind; a reply with tool rounds has several.
  `priceCalls` (`hadesPricing.function.ts`) prices each call alone, as the long-prompt price is per request, and rounds
  only the sum up.
- **Charging** (`hadesPay/metering.ts`): `powerOf(project)` says before the call whether it may run; `charge()` takes the
  credits after it worked, and never throws. Callers: `chatbot/reply.ts` (`reply`, `tryChat`) and
  `hadesSiteAnalysis.function.ts`. Not charged: own key, RunPod, the super admin's Test button.
- **Ledger** (`hades-ledger`): kinds `reply` and `analysis` keep the project, conversation, provider, model, calls, tokens
  by kind, `apiCostUsd`, `price` (before the free part at zero), and `pricingVersion`. Keys: `reply:<message>`,
  `try:<id>`, `analysis:<project>:<started>`.
- **`spend()`, not `move()`**, for these: `move` remembers the last 500 keys on the wallet to count a payment once, and
  a busy agent would push the payments' keys out.
- **Warnings:** people with `manage-projects` get a notification and an email at a fifth of the last credits added, and at
  zero, once each until credits are added; only while credits can be bought.
- **Super admin:** Hades AI can't be saved on a model without a price, and Token pricing can't drop the answering model's.
- Smoke `hades-credits.mjs`. Not here: plan limits (HD-25).

### HD-24: Polar and Paddle (done 2026-12-26, as built)

- **Super admin** `/hades-payments` (`routes-admin/hadesPayments.router.ts`, permissions `view-/edit-hades-payments`),
  guide `/docs/hades-payments`. One `hades-payments` document: `gateway` (`none` until chosen), and for each gateway a
  `mode` (`sandbox` | `live`) and two separate accounts. Keys are sealed; only the last four characters come back.
- **Connect** (`hadesPay/polar.ts`, `paddle.ts`): the owner pastes one API key. The backend checks it, makes the webhook
  (or picks up its own) and, for Paddle, makes the browser token and sets the default payment link. What went wrong is
  said in words. A webhook secret and token can be typed by hand if the key may not make them. A key of another account
  clears the old webhook, token and products. An account is `ready` with a key and a webhook secret (Paddle: and a token).
- **Buying** (`routes-tenant/hadesBilling.router.ts`, `/tenant/api/p/:id/hades/billing`): `GET /`, `POST /checkout`,
  `GET /purchases/:ref`, `POST /portal`. For people with `manage-projects` or `manage-organization`; 20 checkouts in 10
  minutes. The server's price goes with each checkout, in USD. Polar opens its own page; Paddle opens on the panel's
  `/pay/<mode>`, which is public because Paddle's emails link to it.
- **Settling** (`hadesPay/billing.ts`): by the signed webhook `POST /public/payments/hades/:gateway/:mode`, and by asking
  the gateway when the buyer comes back, whichever is first. Each ledger row has a unique `key`, so a payment counts once.
  A Paddle transaction whose items cost something else than the purchase gives nothing (`mismatch`).
- **Wallet** (`hades-wallets`, `hades-ledger`, milli-credits): one per organization and mode. Sandbox purchases never touch the
  live balance. A monthly plan gives its credits with each payment; yearly and lifetime plans give them month by month
  when the wallet is read (`giveIncluded`). A plan runs 3 days past its paid time while a renewal is late. Refunds take
  back their share; a lifetime plan ends when refunded in full.
- **Not here:** plan limits aren't enforced (HD-25).
- Stand-ins for tests: `HADES_POLAR_API`, `HADES_PADDLE_API`; `HADES_FRONTEND_URL` is where buyers come back to
  (default https://hades.mintapp.dev).

### HD-30: countries and sign-ups (done 2026-12-16, as built)

- Its own collection `hades-countries` (model `HadesCountry`), apart from `countries`, which stays the list of where
  Mint sells and decides currency and payment providers. Built-in: ISO 3166-1 plus XK (250), added at boot when
  missing; edits are kept; switch a country off (`active`) rather than delete it. Flag pictures are flagcdn.com links.
- `GET /public/hades-countries` → `{ doc }`, Bangladesh first, then by name. The panel falls back to
  `/public/countries` when the backend doesn't have it.
- `checkCountry(code, { hades })`: a Hades sign-up, a Hades account, or a request from the panel's origin may use any
  of them. Other accounts keep the short list. An organization outside it is offered Stripe only and priced in USD.
- Super admin: `/admin/api/hades-countries` and `/admin/api/hades-signups` (accounts marked `product: 'hades'` plus
  owners of an organization with a Hades), shown by the admin's generic table page. Seed permissions and sidebar
  once: `npm run build && node scripts/seedHadesAdmin.js`.
- Smoke `scripts/tenancy-smoke/hades-countries.mjs`.

### HD-35: learning from files and websites (done 2026-12-27, as built)

- **API** `/tenant/api/p/:id/hades/knowledge` (`routes-tenant/hadesKnowledge.router.ts`): `GET /` (credits, package, limits,
  counts), `/files/*` and `/websites/*`. Those two are the super admin's own routers, given an owner
  (`library/functions/extract/owner.ts`): what it may see, who pays, how things are worded. The website chat, the audit
  wording and dollars stay with the super admin. Limits per project: 50 files, 10 websites, 1,000 pages a website; 60
  readings and 60 writings an hour. robots.txt is always followed.
- **Reading is free, writing takes credits**, always on Hades AI's Anthropic key, also when the owner chats on their own
  key (`hadesPay/knowledgeCredits.ts`). Three ways to write: Standard (Haiku 5.5), Better writing (Sonnet 5.6), Most
  careful (Opus 5.6). A way without a row under Hades → Token pricing isn't offered.
- **Credits:** the low end of the estimate is held while it's written, and refused with 402 `out_of_credits` when it isn't
  there, also before a payment gateway is live (chat still answers free at zero until then). It takes what was really
  used, one ledger row per build (`knowledge:<build>`). Failed: nothing. Stopped: what was written.
- **Answers:** entries go in the prompt (`chatbot/generated.ts`); when they don't fit, the question's words find the right
  ones. Entries with a number that isn't in the source are left out until someone presses "It's correct". A page with
  entries isn't also sent word for word. "Hades answers from this" switches a source off.
- **Panel:** `mint-hades/src/app/chatbot/_components/learn/`, calls in `store/services/hadesKnowledgeApi.ts`. An open file or
  website is in the address (`?tab=knowledge&file=` / `&website=`).
- Deleting a project deletes its files, websites and entries (`extract/project.ts`).
- Smoke `hades-knowledge.mjs` (36 checks); the panel was walked through in Chrome against a scratch server with a stand-in
  AI. **Not run yet: a real build on the real AI.**
