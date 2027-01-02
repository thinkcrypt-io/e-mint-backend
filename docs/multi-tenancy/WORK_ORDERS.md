# Multi-tenancy — work orders

Read `README.md` first (decisions D1–D21 and the architecture).
Each item: **files → change → done when**. `BLOCKER` gates later items.
Sizes: **S** ≤ 1h, **M** ≤ half a day, **L** ≤ 2 days.
Paths are from the monorepo root `/Users/asifistiaque/Desktop/proj/e-mint`.
Update the **Status** column and `CHANGELOG.md` as each item lands.

## Handoff — read this first (kept current; last updated 2027-01-02)

**2027-01-02 — WO-65 ED-01…ED-05, the email designer, second time (built, NOT deployed; backend v3, mint-tenant and mint-docs committed locally).**
Ready and saved sections, an outline, "+" and "/" on the email, resizing by hand, dropped and pasted pictures with a crop tool, a live phone with dark mode, checks while you
work, ten looks, earlier versions, and "Write it with your AI" (copy and paste, no AI calls). Saved emails work as they are. Deploy the backend first, then mint-tenant, then
mint-docs; mint-webpage's text after that. No migration, no new package or env. `docs/marketing/EMAIL_SMS.md` §23. Next: ES-17.

**2027-01-02 — WO-65 ES-16, any other SMS company (deployed 2027-01-02: backend v362, mint-tenant, mint-docs).**
An owner connects a local gateway by pasting the example on its API page, sends a test, and picks the part of the answer that shows it worked. No migration, no new
package or env. mint-webpage's text and changelog say so too. Never tried with a real company. `docs/marketing/EMAIL_SMS.md` §22.
Next: ES-17.

**2027-01-01 — WO-65 ES-15, Twilio and SMS to more than one country (deployed 2027-01-01: backend v361, mint-tenant, mint-docs).**
Each country goes through its own gateway: Twilio, or BulkSMSBD for Bangladesh. Country rules (hours, links, how people stop), delivery reports, STOP answers, costs by currency. No migration,
no new package. mint-webpage's text and changelog say so too.
Never tried with a real Twilio account. `docs/marketing/EMAIL_SMS.md` §21. Next: ES-16.

**2027-01-01 — WO-65 ES-14, a sign-up form for websites and the contacts API (deployed 2027-01-01: backend v360, mint-tenant, mint-docs).** Widgets → Sign-up form: a card, a line or a button on
any website; people become Marketing contacts, by email after pressing a button in it. Contacts API with a server key under
`/public/api/marketing/`. No migration, no new package. `marketing` is now reserved as the
start of a custom endpoint's address (no live project had one). mint-webpage's text and changelog say so too. `docs/marketing/EMAIL_SMS.md` §20. Next: ES-15.

**2027-01-01 — WO-65 ES-13, email campaigns (deployed 2027-01-01 with ES-10…ES-12: backend v359, mint-tenant, mint-docs).** Who, Email, When, Check and send; one-click unsubscribe, opens,
clicks, the report, and email on the Dashboard, Calendar, Contacts and Groups. The `MARKETING_EMAIL` switch is gone, so every
project can choose email. No migration, no new package. Emails link to `www.mintapp.site/l/`, because the bare domain forwards and one-click
unsubscribe mustn't. mint-webpage's text says so too. Before a first real campaign: try one with a real Gmail and Outlook
address. `docs/marketing/EMAIL_SMS.md` §19.

**2026-12-31 — WO-65 ES-12, the email designer (deployed 2027-01-01).** Marketing → Templates: saved emails, SMS and Brand; a new email
from a quick form, 12 ready designs (English, Bangla), a copy or blank; a designer you type in, with undo, autosave, preview, checks
and a test. Hidden with `MARKETING_EMAIL` (then it's Saved messages, as today). `types.ts` and `draw.ts` in
`functions/marketing/email/` and mint-tenant `src/app/marketing/_email/` are copies: change both. New collection `marketingemails`, no
migration, no new package. Not seen in real Outlook or Gmail yet. `docs/marketing/EMAIL_SMS.md` §18. Next: ES-13, email campaigns.
Deploy: backend, mint-tenant, mint-docs (with ES-10 and ES-11).

**2026-12-31 — WO-65 ES-11, designs into emails (deployed 2027-01-01; backend only).** `functions/marketing/email/`: the design format, its
validator, the HTML and plain text, one person's copy, and what's in the way of sending. No MJML: it holds about 100 MB, too much for
the web dyno. `POST /marketing/email/preview` is the only route, off with `MARKETING_EMAIL`. Not seen in real Outlook or Gmail yet.
No migration, no new package. `docs/marketing/EMAIL_SMS.md` §17.

**2026-12-31 — WO-65 ES-10, the email step of Marketing (deployed 2027-01-01).** Set-up and Settings can take email: which of the
project's email accounts, a test, limits per hour and day, and a check of the domain (SPF, DKIM, DMARC). Hidden behind
`MARKETING_EMAIL=on`, set nowhere, until email campaigns exist (ES-13). Visible without it, on Project → Email: a separate
username, presets for Amazon SES, Brevo, SendGrid, Mailgun and Resend, and "Will it reach the inbox?" in a row's menu.
Deploy the backend before mint-tenant (new fields and `GET mail-accounts/:id/domain`), then mint-docs. No migration.
`docs/marketing/EMAIL_SMS.md` §16.

**2026-12-30 — WO-65 SMS marketing (docs/marketing/EMAIL_SMS.md ES-02…ES-09; deployed 2026-12-31: website, backend v355, mint-tenant and mint-docs.
The links use `SHORT_LINK_BASE=mintapp.site/l` on Heroku, because mintapp.shop expired 2026-11-27; v356 also moved `ADMIN_FRONTEND_URL`,
`TENANT_FRONTEND_URL` and `TENANT_WEBAUTHN_ORIGIN` to admin./app.mintapp.dev (`SITES_*` still on mintapp.shop, left as asked);
the site builder is on builder.mintapp.dev with its canvas on sites.mintapp.dev (Vercel domains + envs of mint-builder, mint-sites, mint-admin); not yet tried with a real BulkSMSBD account. v354 also carries MB-11 and HD-36's backend).** A **Marketing** widget for the
team: Widgets → Add a widget → Marketing → connect BulkSMSBD (the project's own account), test, business, turn on. Then a
Marketing sidebar section: dashboard, campaigns, calendar, contacts, groups, saved messages, settings. Three permissions:
`marketing:view|write|send`. Sending is a locked tick in the web server (`functions/marketing/engine.ts`, started in
`server.ts`); a batch with no answer is "not sure" and never sent again. Stop and click links are `mintapp.shop/l/<code>`: a
rewrite in mint-webpage to `/public/l/:code`, so the website goes live first. Needs `SECRET_ENCRYPTION_KEY`. No migration.
Email shows as "Coming" (ES-10…13). BulkSMSBD's real answers are unverified: only the stub was used.

**2026-12-27 — WO-64 The super admin's MCP + Settings → Connect AI (deployed 2026-12-27, v351; sidebar link seeded on prod).** The admins' `/mcp` also has the platform's tools
(`mcp/platform.tools.ts`, `only: 'admin'`): overview, organizations, tenant projects and users, waitlist, support tickets.
Reads need the key's `data` scope, changes the new `manage` scope (never on a project's key), and each tool checks the page's
own permission. Admin page `/connect-ai` (`/model-builder/connect` still shows it), guide `/docs/connect-ai`, sidebar link by
`scripts/seedConnectAi.js`. Smoke `platform-mcp.mjs`. Existing connectors need a new key with the new switches.

**2026-12-27 — WO-63 A page's filters over MCP (deployed 2026-12-27, v351).** `update_page { filters }` sets the filter row
(`mcp/pageFilters.ts`), with `has-value` filters ("Has email" → `email_exists`); `get_model` lists `page.filters`. Project
pages never read their saved filters (`filterRouteKey` knew only `/admin/api`); they do now, but only with `ownFilters: true`
on the config, set by update_page or by a page-builder publish that changes the filters. Smoke `page-filters.mjs`.

**2026-12-26 — WO-62 Previous / Next on record pages.** Prev / Next beside a record's breadcrumb (mint-tenant), through
the table's filtered, searched and sorted records. `GET /<route>/get/stack/:id?<the list's parameters>` → `{prev, next}`
(`getStack.controller.ts`, every `defineRoutes` router). The filters travel in the record's own address
(`functions/recordStack.ts`). Lists sorted by anything but createdAt now also sort by `_id` (`listOrder.function.ts`).
Smoke `stack.mjs` (41 checks). mint-commerce / mint-hades / mint-panel / mint-seo / mint-accounting / admin don't have it yet.

**2026-12-15 — WO-61 Bots in analytics.** Analytics → **Bots** tab (mint-tenant). Each tracked hit gets `bot:{name,kind,
verified,by,via,status}` (`library/functions/botDetect.function.ts`: UA list, `navigator.webdriver`, cloud ASNs with VPN
hosts excluded, reverse-DNS check for search engines); every other report filters `bot.kind` out. `/track` no longer
drops bot UAs. Crawlers that never run JS: the mint-edge Worker **1.0.3** posts bot page hits to `POST
/public/api/track/crawl` (needs `x-mint-edge`), and robots.txt / sitemap.xml / `site/head?format=page` log bot UAs.
`GET /tenant/api/p/:id/analytics/bots` + `/bots/hits`; `/summary` returns `bots`. Smoke `bots.mjs` (31 checks).
**Deployed 2026-12-15**; `markBots.js --apply` run on prod the same day (492 old cloud-network events, 444 visitors
marked; last 30 days: 2,518 page views → 290 bots, 2,228 people). Installed Workers show "update available" (1.0.3).
Gaps: mint-sites (site-builder sites) doesn't pass the UA so its server crawls aren't logged; mint-seo has the Bots tab too
(2026-12-15); mint-commerce / mint-panel copies don't yet.

**2026-12-09 — WhatsApp on the Social bot (docs/social-connect/WHATSAPP.md WA-01…07).** mint-tenant AI → Social bot now
has two tabs: **Facebook & Instagram** and **WhatsApp** (`?tab=whatsapp`). WhatsApp connects through Mint's own app with
Embedded Signup (FB JS SDK popup → `POST /chatbot/whatsapp/signup` → pick a number + 6-digit PIN → register, subscribe
the WABA) or through the tenant's own app (`PUT /chatbot/whatsapp`, webhook `/public/whatsapp/<project id>`). Mint's app
webhook stays `/public/meta` (object `whatsapp_business_account`, routed by phone_number_id). `WhatsAppConnection`
(unique phone number id, sealed token, `token_invalid` → notify once). Guide: mint-docs `/chatbot#social-bot-whatsapp`.
Smoke `scripts/smoke/social-whatsapp.mjs` (42 checks). **Backend not deployed**; Heroku needs `META_WA_CONFIG_ID`
(an Embedded Signup login configuration) plus the META_* vars; WA-00 Meta-side steps are the user's; WA-08 real
end-to-end after that.

**2026-12-06 — Connect Vercel (site-connect SC-18).** Sites on Vercel: the owner pastes a Vercel token in Mint SEO and
Mint writes its routing rules first in their project (theirs kept exactly): mark header `x-mint-edge: vercel-1`,
`/_mint/track.js` + `/_mint/api/*`, redirects, robots/sitemap when on, link previews for preview bots only
(`/public/api/site/head?format=page`). The snippet is still needed for visits and Google (Vercel can't change HTML).
`library/functions/vercel.function.ts`, `/tenant/api/p/:id/seo-setup/vercel/*`, token sealed in
`WebsiteSettings.connection.vercel`; synced on redirect/switch saves, MCP saveSite and the daily watch. Smoke
`site-connect-vercel.mjs`; tried end to end on a real Vercel project. **Backend not deployed** (previews answer JSON
on prod until it is). Details: `../site-connect/WORK_ORDERS.md` Handoff.

**2026-12-06 — Connect Cloudflare for the chat Worker too (docs/chatbot CB-13).** `/public/edge/mint-chat.js` is gone;
Chatbot → Install → Or through Cloudflare takes the owner's token and Mint uploads mint-chat (1.0.1, minified) into their
account — `library/functions/chatCloudflare.function.ts` (reuses `cf`/`findZone`/`giveBack` from cloudflare.function.ts),
`GET /tenant/api/p/:id/chatbot/cloudflare` + `POST …/{preview,connect,update,check,remove}`, token sealed in
`ChatbotSettings.cloudflare` (select: false). The install check reads `x-mint-chat` from `https://site/_mint-chat/ping`.
mint-edge's routes are never taken (409); another Worker's only with `replace`, handed back on remove. Fixed on the way:
Cloudflare 404s on remove were wrapped as 502 (`CloudflareError.upstream`). Smoke `chatbot-cloudflare.mjs`. Panel:
mint-tenant `chatbot/_components/ChatCloudflare.tsx`. Guide: mint-docs `/chatbot#chatbot-cloudflare`. **Backend not deployed.**

**2026-12-06 — Connect Cloudflare (site-connect SC-11 = seo-panel SP-12).** The mint-edge Worker's code is no longer
public (`/public/edge/mint-edge.js` removed, user: "our code can not go in public"). The owner pastes a Cloudflare token
(Workers Scripts: Edit, Workers Routes: Edit, Zone: Read) in Mint SEO and Mint uploads the minified Worker into their
account, adds fail-open routes, checks the site through it (rolls back if it breaks), and later updates / checks /
removes it — `library/functions/cloudflare.function.ts`, `/tenant/api/p/:id/seo-setup/cloudflare/*`, token sealed in
`WebsiteSettings.connection.cloudflare`. Smoke `site-connect-cloudflare.mjs`. Details: `../site-connect/WORK_ORDERS.md`
Handoff. Backend not deployed; not yet tried on a real Cloudflare zone. Left: the customer guide PDF
(`../site-connect/guide/cloudflare-seo-analytics.*`) still shows the by-hand paste; mint-tenant Website setup has no
Connect Cloudflare yet; updates to every account in waves (D10).

**2026-12-06 — Chatbot on any website: chat.js over socket.io + the mint-chat Worker (docs/chatbot CB-07…11).**
`<script src=".../public/chat.js" data-key="mint_pk_…" defer>` draws the project's chat button (`routes-public/chat.ts`,
a String.raw string: no backticks or `${` in it). The chat runs on socket.io namespace `/chat` (`socket.ts`
`attachWebsiteChat`): `chat:hello` / `chat:send` call the public HTTP routes over loopback, so the key, the domain check
and the 20-in-10-minutes limit stay theirs; a team reply saved on the conversation page is pushed live as
`chat:message` (recordHistory → `pushStaffReply`). New `GET /public/api/chatbot/thread`; `GET /chatbot` returns `look`
(ChatbotSettings `bubble`). The Worker is its own repo `mint-chat` (aiasifistiaque/mint-chat, private): it injects chat.js
and proxies `/_mint-chat/{chat.js,api/*,socket.io/}`; requests with `x-mint-chat` + `x-mint-visitor-ip` are rate-limited per
visitor. `npm run bundle` there rewrites `library/edge/chatWorker.code.ts` (no longer served: CB-13 below). Smoke
`scripts/tenancy-smoke/chatbot-socket.mjs`; `mint-chat` `npm test`. **Backend not deployed.**

**2026-12-01 — Spaces: every project at its own subdomain (docs/spaces SP-01…05).** The project's `publicSlug` is its
address: `<publicSlug>.mintapp.dev` runs mint-panel (Vercel wildcard `*.mintapp.dev` on the mint-panel project). Backend
`library/functions/spaces.function.ts` (`checkAddress`, `spaceUrl`, `RESERVED_SPACES`), `GET /tenant/api/projects/address?value=`,
`POST /projects` takes `address` (409 `address_taken` + `suggestion`), `publicProject.spaceUrl`; `GET /panel/auth/space/:space`
(public) and `space` on `/panel/auth/login` + `/demo` (another project's login → 400 `wrong_space`). mint-panel reads the
space from the host (`<space>.mintapp.dev`, `<space>.localhost:<port>`), suffixes every storage key with `:<space>`, and its
login page shows the project. mint-tenant's New project is now a page `/projects/new` (ProjectWizard.tsx: Kind → Name &
address → Options → Review). Smoke `scripts/tenancy-smoke/spaces.mjs`. **Backend not deployed** — until it is, the
wizard's address check fails on prod. SP-06 (same day): stores, Mint SEO and Mint Accounting
projects are on `<space>.mintapp.dev` too — mint-panel's `proxy.ts` passes their address on to their own app. SP-07 (2026-12-06):
change the address in Project settings once every 30 days; old addresses stay the project's and lead to it.

**2026-11-29 — Chatbot: run-ai over socket.io + Social bot.** run-ai chat goes over socket.io
(`library/functions/chatbot/socket.ts`, websocket-only, attached in server.ts) because Heroku drops HTTP at 30 s; the
backend keeps history in `ChatbotConversation` (30-day TTL). The Social bot (tenant AI → Social bot) is a hosted Meta
webhook per project: `https://api.mintapp.cloud/public/meta/<project _id>` (`routes-public/meta.ts`,
`library/functions/chatbot/meta.ts`). It is signed with the project's App secret (rawBody kept for `/public/meta/`),
keys live on ChatbotSettings `meta*` (sealed), and `PUT /tenant/api/p/<project>/chatbot/meta` checks them with Graph and
subscribes the Page. **Backend not deployed.**

**2026-11-25 — Buyer order items carry their picture and variant.** `publicOrder` items now include `product` and
`variant` ids, and `withItemPictures()` (commerce/orders.ts) adds `image` (variant's own, else the product's), `slug`,
`options` ({name, value}) and `variantTitle` on `/store/my/orders`, `/store/my/orders/:id` and `/store/orders/:id`
(Track Order) — two reads for any number of orders. Storefront use: elarose-site My Orders cards + order page
(`lib/orderItems.ts`, which falls back to matching items by name on the old server). **Backend not deployed.**

**2026-11-24 — Report rules (RP-06, docs/panel-users).** A Summary report can now have `thenBy` (one row per
pair, e.g. employee × leave type), `lookups` (values of the linked record a row is per, e.g. `leaveType.daysPerYear`),
`allRows` (a row for every active linked record even with nothing counted; labels by the model def's displayField —
note the def is looked up by `displayModelName(ref)`, since refs are scoped `T<project>_Name`) and `calcs` (up to 10
calculated columns in the formula language; run on each row and on the Total). Engine `getReport.controller.ts`
(calcsOf/runCalcs), `report.model.ts`, `reports.router.ts` checks, MCP `reports.tools.ts`, ReportBuilder in
mint-tenant/mint-commerce/mint-panel, guide mint-docs /reports#report-calcs. Mint HRM has a saved **Leave balance**
report (category Leave). **Backend not deployed** — until it is, the old server runs it as a plain per-employee summary.

**2026-11-24 — Site palette and two fonts (Site setup → General → Theme).** The old Primary/Secondary colour + one Font
card is now `SiteTheme.tsx` (site-setup/_components, same file in mint-tenant, mint-commerce, mint-panel, mint-seo and
admin): 10 preset palettes, nine colour roles (`identity.palette`: primary, onPrimary, secondary, accent, background,
surface, border, text, mutedText), `paletteName`, `headingFont` + `bodyFont` (Google Fonts list incl. Bangla, or typed),
a live preview and WCAG contrast checks. Backend: `websiteSettings.model.ts` fields; `siteConfig.function.ts` Joi +
FLAT + `saveSite` keeps the old `primaryColor`/`secondaryColor`/`fontFamily` in step both ways, and `identityOf()` fills
the palette/bodyFont from the old fields for existing sites (panelView + publicSettings). MCP `update_site_settings`
and blueprints carry the new fields. Docs: mint-docs /websites#site-theme. **Backend not deployed** — until the Heroku
deploy the old server strips the new keys (stripUnknown), so palette and font changes don't save.

**2026-11-24 — Panel themes per project, three full looks, full-screen button.** A project's managers pick the
panel apps' theme on the tenant Panel users page (`PanelThemeCard.tsx`). It's stored on `TenantProject.panelTheme`
(a `palettes.ts` id) with `panelThemeLocked`, through `GET/PUT /panel-admins/theme`; the PUT is tenant managers only.
`panelSelfPayload` sends `projectTheme` and `themeLocked`. `effectiveThemeId` in `palettes.ts`: a locked project theme
wins, otherwise the user's own pick, then the project theme, then the default. ThemeSync and useAdminTheme use it, and
ThemeModal shows only the locked theme with a note. New optional `Theme.look`: font, text size, weight, headings,
labels, corners and table (density, lines, striped, header). `applyTheme.lookCss` turns it into `--panel-*` variables,
Chakra font and radius tokens, and `.chakra-table__*` rules. Chakra style props are unlayered classes, so the table
text rules use `!important`. `theme/index.ts` globalCss and config `radius` now read `var(--panel-*, <old value>)`,
so the old themes look the same. Three new themes: **classic**, **console** and **cosy**; the existing ids are
untouched. A **full-screen button** (`menu/FullScreenButton.tsx`) sits in the navbar of every panel app, on desktop
only. All of this is in mint-tenant, mint-commerce, mint-panel and mint-seo. Checked in headless Chrome on a scratch
page (dark mode) in mint-commerce; the real panel wasn't clicked through. Backend **not deployed** (Heroku, the user);
until then the theme card says it arrives with the next update and the panels keep each user's own theme.
Also fixed that day: the 2026-11-24 reports push broke `next build` in all four apps (`ReportDates.filters` clashed
with `ReportInput.filters` in `previewSavedReport`). The apps had no node_modules here, so it was never typechecked;
mint-commerce now has node_modules.

**2026-11-24 — Report builder: linked-record conditions, reader filters, when reports are made.** In the report
builder (`src/app/reports`, identical in mint-tenant, mint-commerce, mint-panel and mint-seo), an "Only records where"
value now fits its field (`ConditionValue.tsx`). A linked field lists the linked model's records and saves their ids,
choice fields offer their choices, and yes/no fields Yes or No. The operators are narrowed to what fits the field.
New **Filters for the reader** (`readerFilters`, up to 6 field keys on `Report`): the report page shows one box per field
beside the dates (`ReaderFilter.tsx`). `GET /saved-reports/:id` sends `readerFilterFields` (label, kind, choices, a linked
field's route and display field). `/run` and `/export` take `filters: { key: value }`, keeping only the report's reader
fields, and the report's own filters win. MCP `save_report` takes `readerFilters` and `run_report` takes `filters`.
`/saved-reports/models` now sends each model's own `model` name and each field's `options`. Until that's deployed, the
builder guesses a linked model's route from `ref`. The builder and the reports page now say a report is worked out
from the current records each time it opens; nothing runs on a schedule. Guide updated in mint-docs. Typechecked in
all four apps; not clicked through in a browser. Pushed, backend **not deployed** (Heroku, the user).

**2026-11-22 — Bug: a store product added over MCP with options got no variants.** `commerce-mcp.mjs` failed
“variants from its options”: Sonali (`options: [{ name: 'Size', values: 'Large, Small' }]`, no type) kept only its
default variant (the “Small” seen beside it was the script's own later `create_records` on variants). Cause: the
Product type field (`productType`, commit `6b90af81`) is required with default `simple`, and `syncVariants` treats a
Simple product as one item whatever options it carries — no race, and the values split fine. Fix
(`library/functions/commerce/locks.ts` `typeFromOptions`): a new product (or one with no type yet) sent with options and
no `productType`, while variations are on, is given `variation` — the rule `upgrade.ts` uses for older products — in
`commerceWriter` (MCP `create_records`) and on a single-record POST in `commerceGuard` (the panel form always sends its
type, so it's unchanged; a Simple product keeps its type). MCP store notes and `sync_variants` now say what the type does.
`commerce-mcp.mjs` 28/28 and `commerce-stock.mjs` 37/37 passed on a private backend. Pushed, **not deployed** (Heroku,
the user).

**2026-11-22 — Bug: MCP `create_records` skipped the project's automations.** Seen on prod: a Discount added over MCP
left `reached` at 0 and D1 “Discount saved → its products” at 0 runs. Now each record `create_records` saves goes through
`recordHistory` like a panel save (`library/controllers/mcp/website.tools.ts`): History (“— through the AI assistant”),
the store's upkeep (`fireCommerce`), webhooks and `fireAutomations`. An update counts only the fields that really changed
(`diffFields` of before/after over the fields sent + the formulas), so “When these fields change” holds and an unchanged
re-send starts nothing. A template's sample data (`applyTemplate` → `createRecords(…, { events: false })`) stays quiet as
before. Scratch test (`mcp-automations.mjs`, outside the repo) passed 25/25: 20% on category Polo over MCP → its product
`discountPercent` 20 / Sale price 800, reached 1, D1 once; same values again → no run; a products automation “When Price
changes” skipped a name change and an unchanged price, ran once for 500 → 550; percent 20 → 30 and status inactive
followed. Pushed, **not deployed** (Heroku, the user). Unrelated, found while checking: `commerce-mcp.mjs` fails
“variants from its options” (Sonali gets its default + Small, no Large), the same on the code before this change.

**2026-11-22 — Demo logins (docs/panel-users/DEMO_LOGINS.md DL-01…06):** one demo login per project (`PanelAdmin`
`demo` + secret `demoKey`), made on the tenant panel's Panel users page; its link `<app>/demo/<key>` signs out whoever is
in, signs in for **1 hour** (JWT `expiresIn`, `POST /panel/auth/demo`), and opens the panel. Expired tokens answer 401
`SESSION_EXPIRED` (any token); the apps go to `/demo` "Your demo has ended". Demos never get manage-panel-users,
password change or AI keys. Backend **deployed** by the user 2026-11-22; mint-tenant/commerce/panel, mint-docs and both
websites pushed. Demo logins made on prod for the 7 demo stores (`scripts/makeDemoLogins.js`), `demoUrl` added and
filled on `ec-demos` (Thinkcrypt) and `demo-stores` (Commerce OS); both sites open them signed in. Smoke `demo-logins.mjs` passed.

**2026-11-22 — PU-08 (docs/panel-users):** panel logins sign in with a username (an email still works); email is optional. Deployed and `scripts/migratePanelUsernames.js --apply` run on prod 2026-11-22 (9 logins; sets username = email for old logins, swaps the `email_1` index for partial `username_unique` / `email_unique`). Bug fixed in mint-commerce/mint-panel authApi: the login body dropped `app`, so panel.tcrypt.site sent no app and the backend treated it as the commerce panel ("This login is for the panel app").

**2026-11-22 — PU-07 (docs/panel-users):** the role dialog (shared by project roles and panel roles, in mint-tenant/mint-commerce/mint-panel) has Select all, an All box per model and checkbox column headings; panel roles in website/store projects get an Analytics row (`view-analytics`, `panelRoleTargets(projectType)`). Backend pushed, not deployed.

**2026-11-21 — Panel users, panel roles, reports (docs/panel-users), backend done, not deployed.** Later the same day: mint-tenant + mint-commerce pages pushed; mint-panel live at https://panel.tcrypt.site (repo aiasifistiaque/mint-panel, Vercel mint-panel; push main = deploy); 22 Khamar reports written to prod by `scripts/seedKhamarReports.js`; the list filter (`middleware/filter.middleware.ts`) now takes `field_exists` and `field_nin`. Every project
gets panel logins (`PanelAdmin` + `role` / `superAdmin`) and `PanelRole`s (per-model keys + `reports:view/export`);
non-store logins sign in with `app:'panel'` (panel.tcrypt.site, mint-panel — not made yet). Reports: `Report` model,
`/p/:id/saved-reports`, engine `POST /<route>/get/report` (list / summary / timeline, csv/xlsx/pdf). MCP: report and
panel-access tools; `/tenant/panel-mcp`. Smoke `panel-users.mjs` + `commerce-panel.mjs` all passed. Next: mint-tenant
pages (PU-03, RP-03), mint-panel (PU-04), Khamar reports (RP-05). Backend deploy manual (Heroku).

**2026-11-16 — Commerce panel CP-06/07 (docs/commerce-panel D7/D8), not deployed.** Store logins get every **Store
settings** page and **Site settings** (Site setup minus domains) through two more panel keys, `manage-store` and
`manage-site`; /store/setup stays the managers'. Their own MCP: **/tenant/commerce-mcp** with keys from the commerce
panel's **Connect AI** (`/tenant/api/panel/auth/mcp-keys`; ApiKey `panelAdmin`), offering only `PANEL_TOOLS` (records,
stock, deliveries, buyer checks, search insights, media — nothing that builds). Smoke `commerce-panel.mjs` all passed.
Needs a backend deploy (Heroku, the user); mint-commerce pushed.

**2026-11-16 — Commerce panel (docs/commerce-panel CP-01…05), deployed.** E-commerce projects get **store
logins** (`PanelAdmin`, `paneladmins`: one email = one store) made in mint-tenant **Project → Panel admins**. They sign in
at the new app **mint-commerce** (repo aiasifistiaque/mint-commerce, private; Vercel `mint-commerce`;
commerce.mintapp.site) — a copy of mint-tenant with `IS_COMMERCE_PANEL`: `auth/…` → `panel/auth/…`, one project, no
building/settings/automations/org. Backend: panel token kind `panel` in tenantProtect (path guard, fixed keys
`PANEL_PERMISSIONS` incl. `manage-couriers` / `manage-email`), `/tenant/api/panel/auth`, `/p/:project/panel-admins`,
`PUT commerce/couriers/:id/use`, panel sidebar. Smoke `scripts/tenancy-smoke/commerce-panel.mjs`. Backend deployed by the user
2026-11-16; live sign-in answers (checked).

**2026-11-16 — Think Tech specs (docs/key-values → Think Tech).** On prod, Think Tech's Specifications model now has 93
groups made from its products' descriptions and every category lists its own (`Category.specifications`). **After the
backend deploy:** add Product `specs` (keyvalue, from category, via specifications), then run
`node scripts/fillThinkTechSpecs.js --apply`. thinktech-site (b20c277) already reads `specs` when present.

**2026-11-16 — WO-59 Key values (docs/key-values), not deployed.** Every **new** project gets a generic **Key values**
model (`key-values`: name, description, keys) via `projectHooks.onCreated` (`keyValueKit.function.ts`); existing
projects/stores untouched, no upgrade (user's call). New field kind `keyvalue` ("Key-value pairs"): groups always shown
and/or by another field (`from` link + `via`, or rules per choice/yes-no/text value); `GET /<route>/get/keyvalue/:field`
answers the groups; value `[{group,title,description,items:[{key,value}]}]`. mint-tenant `VKeyValue` input,
`KeyValueSections` view, model-builder pickers. Smoke `scripts/tenancy-smoke/key-values.mjs` (22/22). Backend deploy manual.

**2026-11-02 — Autofill reworked into a field setting (docs/autofill AF-09…15), not deployed.** No autofill types any
more: `schema.fillFrom { from, formula, readonly?, when?, match? }` on any plain field (conditions on this record, or
`@.field` of the picked one; read-only cleared and still locked while they fail). Backend engine + builders' checks +
MCP/AI schema; `scripts/migrateAutofill.js` moves old kinds (prod dry run: none). Panels: one Autofill block in the page
builder's Advanced and each model-builder field; form `LinkedFiller` checks conditions live. Deploy backend (manual), then
the migration. Details below are the older AF-01…08 build.

**2026-11-02 — Autofill fields built (docs/autofill AF-01…08).** Two field types, `autofill` (filled when its link is
picked, typed over for the record) and `autofillreadonly` (server-owned, follows the source record), on top of
`schema.fillFrom`; value kind in `schema.fills`; rows of a Section *list* can link and autofill (`dataModel[].fillFrom`).
Engine `library/functions/linkedFill.function.ts` (create / update `autofill()`, bulk + import `syncReadonly`, source
changes `followReadonly` from `recalculateDependents`). Panels: form fill + muted read-only input, page builder and
model builder editors (admin + mint-tenant, copies kept identical). Smoke `scripts/tenancy-smoke/autofill.mjs`.
**Not deployed** — backend needs the manual Heroku deploy (until then production refuses the new kinds).

**2026-10-31 — Store marketing planned (docs/marketing MK-01).** Segments + campaigns (email / SMS / WhatsApp), SMS and
WhatsApp order messages + rate your order, store pixel events + server-side purchase (Meta / GA4 / TikTok), product
feeds, wishlist + back-in-stock / price-drop alerts. Plan only: MK-02…MK-21 open. The user answered its questions (README §8:
BulkSMSBD first, consent chosen per store, purchase counted when placed by default, links on mintapp.shop/l). Builds the store side of docs/messaging M-07 / M-08 / M-10.

**2026-10-28 — Store over MCP + storefront basics (docs/ecommerce EC-13a, EC-16a).** MCP `store_stock` / `sync_variants` /
`set_stock` in e-commerce projects; `create_records` keeps to the store's guard (`commerceWriter`) and makes products'
variants; Store → Guest checkout on your website; `GET /public/api/store`; a variant's image. Smoke `commerce-mcp.mjs`.
Not deployed. Details in docs/ecommerce/WORK_ORDERS.md.

**2026-10-28 — WO-57 Pinned projects.** Each member pins projects to the top of the organization's projects board
(card menu **Pin to top** / **Unpin**); a **Pinned** group leads, latest pin first. Pins are personal —
`OrganizationMember.pinnedProjects [{project, pinnedAt}]`; `GET /tenant/api/projects` adds `pinnedAt`;
`PUT|DELETE /projects/:id/pin` (anyone who can open it). mint-tenant `ProjectsBoard.tsx`, mint-docs `projects#pinning`. Not deployed.

**2026-10-27 — SEO engine and editor plan (`docs/seo`, SEO-01…19).** Nineteen work orders that don't depend on each
other (the user's rule); the user picks which to start. **SEO-01 done** (tenant panel only, not deployed): a 0–100
score with checks in the SEO editor (`VSeo/seoScore.ts`); the page's words from `GET /site-config/seo-page`
(`seoPage.function.ts`); smoke `seo-score-page.mjs`. **SEO-03 done** (not deployed): Website → SEO's health card
(`app/t/_seo/SeoHealth.tsx`) on `GET /site-config/seo-health` and the shared `seoIssues.function.ts`; smoke `seo-health.mjs` (22). **SEO-20 done** (the user's request): an SEO record's own page `/<project>/seo/<id>` (`app/t/_seo/SeoRecordPage.tsx`) with every part, the score, previews and the page's health problems; editor parts in `VSeo/parts.tsx`. **SEO-08 done** (not deployed): the sitemap lists every record a template page shows, with dates and images, Site setup's extra addresses, and `?part=N` past 5,000 (`sitemap.function.ts`; mint-sites and mint-edge 1.0.1 pass `part` on); smoke `seo-sitemap.mjs`. **SEO-09 done** (not deployed): robots.txt built for you with a switch per crawler (10, AI ones included) or written in full (`robots.function.ts`, `POST /site-config/robots-preview`, Site setup → SEO → robots.txt); smoke `seo-robots.mjs`. **SEO-04 done** (not deployed): a structured data form per schema type saved as `schemaData` (`library/siteBuilder/schema.ts` → render `seo.schemaProps`, merged by mint-sites `JsonLd.tsx` and `/site/head`), `{{record.…}}` on template pages, JSON under Advanced (`VSeo/SchemaForm.tsx`); smoke `seo-schema.mjs`. **SEO-14 done** (not deployed): Site setup → Link previews — any address's card on Facebook, LinkedIn, WhatsApp, X and Slack from its server HTML, the image measured, problems incl. tags only added in the browser, Edit SEO (`linkPreview.function.ts`, `POST /site-config/link-preview`); smoke `seo-link-preview.mjs`. Found while planning: VSeo's focus keyword is saved but unused, and the Worker's sitemap switch would replace a connected site's own sitemap.

**2026-10-27 — Site connect: existing websites by snippet (SC-02, SC-03, SC-08, `docs/site-connect`).** A site built
anywhere pastes `<script src=…/public/track.js data-key=… data-seo>`: Analytics, plus the SEO of the pages added on
Website → Pages + SEO — every other page keeps its own (the user's rule, D4). `GET /public/api/site/head?path=`
(JSON with `set`/`fill` tags, or `&format=html` for the site's server; empty when the page isn't added) —
`library/functions/siteHead.function.ts`. mint-tenant Website setup → **Existing website** tab (default) with PHP /
Node / Next.js server print; mint-docs `websites#connect-a-website`; MCP `site_snippets` has `connect` + `head`.
**Test connection** button on that tab (SC-08b: domain, snippet, visits, the page's SEO;
`POST /site-config/connection`). Analytics header **Add domain** (sites visits came from — events keep `host`, `GET /analytics/hosts` — one click,
or typed). Smoke `site-connect-head.mjs` (54). The live backend serves `track.js data-seo` and `/site/head` (checked
2026-10-27, sinammengineering.com connected); Add domain is not deployed. The snippet can't change link previews
(crawlers don't run JS), so the Cloudflare Worker was built:

- **SC-10 done:** the `mint-edge` Worker, in `e-mint/mint-edge` (private repo aiasifistiaque/mint-edge, main). It runs in the
  customer's own Cloudflare account and rewrites `<head>` for pages added to SEO, serves `/_mint/track.js` and
  `/_mint/api`, and fails open.
- **Backend:** `GET /public/api/site/edge`; `WebsiteSettings.edge` holds bypass, robots and sitemap.
- **Tests:** 31 Worker checks under `wrangler dev`, plus the `site-connect-edge.mjs` smoke (20 checks). Not deployed.
- **Next:** SC-09 on a real Cloudflare zone (needs the user's test domain and token), then SC-11 Connect Cloudflare in
  the panel. No CNAME proxy (user: "we dont need our own proxy").

**2026-10-27 — Email designs over MCP (AU-07, `docs/automations`).** `list_email_designs`, `save_email_design`
(Manage projects; first = default; `makeDefault`), `send_test_email_design` — `library/controllers/mcp/emailDesigns.tools.ts`;
`list_automations` data carries `mailFrom`. Smoke: `automations-mcp.mjs`. Deployed 2026-10-27 (AU-06 too); the Thinkcrypt
Website project's default design "Thinkcrypt" (dark header, teal button) was saved over it and a test sent;
the Thinkcrypt Website project has the "Welcome new subscribers" automation (made over MCP) — its email goes out in the
project's default design once one exists. A claude.ai connector keeps the tool list it first loaded: after a deploy that
adds tools, connect it again (the user added a new connector) to see them.

**2026-10-27 — Automations over MCP (AU-06, `docs/automations`).** A project's AI can now `list_automations`,
`save_automation` (same checks as the panel; `{ id, enabled: false }` switches one off), `test_automation` (dry run),
`get_automation_runs` and `delete_automation` — `library/controllers/mcp/automations.tools.ts`. Email messages take
`[words](https://…)` links (address may hold `{{field}}`), previewed underlined in both panels. Smoke
`automations-mcp.mjs` (SMTP sink :2587). First use: Thinkcrypt's newsletter welcome email with its unsubscribe link —
needs the backend deploy before the Thinkcrypt MCP shows the tools.

**2026-10-26 — WO-56 Visitor analytics.** A website's Analytics has **Overview · Visitors · Live** tabs and a page per
visitor (`/analytics/visitors/<visitorId>`): IP (Site setup → Tracking → Visitor IP addresses: whole / masked / off),
ISP + ASN + region + timezone (ipwho.is via `locate()`), screen, language, device model (ua-parser-js), ad click ids
and the visit's channel/source (GA4-style, on the visit's `entry` page view), time on page + scroll, and who they are
(mint.js customer token, checked; or `MintAnalytics.identify`). New `WebsiteVisitor` model (per-visitor summary,
upserted per batch), `visitorAnalytics.function.ts` (track work moved out of public.router), analytics router
`/visitors`, `/visitors/:id`, `/live`, ten new `/top` dims. Smoke `visitor-analytics.mjs` (41 checks, needs the
internet). Pushed backend `6ad90815`, mint-tenant `0940add`, mint-docs `b47f353` (analytics#visitors…), website `50f46c2`.
Needs the backend deploy (track.js + endpoints); older events have none of the new fields.

**2026-10-26 — WO-55 Website setup page.** Website projects have **Site → Website setup** (`/website-setup`, mint-tenant
only; Build permission): the site API address + project key, then per framework (Plain HTML / React (Vite) / Next.js,
`?fw=`) the settings file, the site-API helper, a page by slug, track.js and SEO (page SEO, robots.txt + sitemap.xml
via rewrites or route handlers), filled in with the project's address/key/domain; a "where each setting goes" table.
Snippets in `src/app/website-setup/_components/snippets.ts` — env names match `website.tools.ts` (MINT_API, MINT_API_KEY,
NEXT_PUBLIC_…, + VITE_…). Menu entry is in `tenantNav.function.ts`, so it shows after the backend deploy (the page works
by URL before). Pushed mint-tenant `fade8ff`, mint-docs `80ebef7` (websites#website-setup), website `f1b5497`; not deployed.

**2026-10-20 — SSLCommerz and bKash on Payments (widgets W-07b part 1, `docs/widgets`).** A project in Bangladesh
can switch on its own SSLCommerz store and bKash merchant account (sandbox or live) on API → Payments, beside
Stripe; Checkout offers them by the shop's currency (bKash BDT only). Buyers come back through
`/public/payments/{sslcommerz|bkash}/<slug>/return/<ref>…`; the server validates with SSLCommerz / executes with
bKash before `markPaid`. Smoke `payments-bd.mjs` + `payments-bd-pay.mjs` against the real public sandboxes.
Backend, mint-tenant, admin, mint-docs, website; not deployed. Live merchant credentials never tried — ask the user.

**2026-10-20 — New sidebar section from the model builder.** The section pickers (model wizard Finish, model page
Basics → Sidebar, feature wizard) end with **+ New section…**: the sidebar builder's `SectionDialog`, saved straight
away through the `sidebarcategories` CRUD (`priority: 0`, last), then picked — `SectionSelect.tsx` in both apps.
MCP planning unchanged (it already takes a name or `"new"`). Pushed mint-tenant `bc38f8b`, admin `24cde37`,
mint-docs `21d9401`. Not deployed.

**2026-10-20 — Project dashboard suggestions restyled.** `ProjectSuggestions` (admin + mint-tenant, same file) shows
large cards in one sideways-scrolling row with back / forward arrows (`CardRow`); the dashboard puts them first only
while it has nothing else to show, and after the widgets / a website's or API's overview otherwise (`at='bottom'`).
Pushed mint-tenant `6ff6bda`, admin `a1908f8`. Follow-up: the row runs to the window's right edge; website projects also
get the model + records steps; model/sidebar/dashboard steps need the Build right (mint-tenant `2a3e5fa`, admin `345ac01`). Not deployed.

**2026-10-19 — Customer sign-in on API → Endpoints (API builder AB-12, D15).** The built-in `/auth/*` endpoints
are listed on Endpoints (always on, not `ApiEndpoint` rows) with where customers are kept, **Set up sign-in**
(`/widgets?add=login`) and how a customer's token reaches their data; Generate for signed-in customers has
“Only their own records” (`own`, the owner condition; owners filled in for the sign-in model's earlier sign-ups).
Smoke `customer-api.mjs`. Not deployed.

**2026-10-19 — Project keys (API builder AB-08…11, D14, `docs/api-builder`).** The public API no longer names a project
in the address: `/public/api/<route>?apiKey=<mint_pk_…>` (or `X-Api-Key`); no key → 401 `api_key_missing`, a wrong
one → 401 `api_key_invalid`; `/public/api/<slug>/…` stops answering. Every project has `TenantProject.apiKey`
(made with the project, lazily for older ones); API → Keys shows it with Regenerate (the old key stops at once).
`mint.js` / `widget.js` / `track.js` take `data-key`; hosted sites get it from the render answer (the renderer
alone still names a project by slug, with its secret header); templates `{{apiKey}}`; MCP gives keyed addresses.
**Deploy order (live sites break in between):** backend, then at once `node scripts/migrateProjectKeys.js --apply`
(after `npm run build`) — **ran on production 2026-10-19 after the deploy: 24 projects got keys, 0 left, unique `apiKey_1` index built; live API answers 401 `api_key_missing`/`api_key_invalid` and accepts the keys** — then mint-sites, admin (live tenant panel), mint-tenant, mint-docs, website. Anything a
tenant pasted by hand (widget/tracker snippets with `data-project`, their own code calling `/public/api/<slug>/…`)
must be re-pasted with the key. Pushed: backend `95b2fa42`, mint-tenant `60a96e8`, mint-sites `4d0333a`, admin
`5b943cc`, mint-docs `542b7ff`, website `94070f5`; not deployed. Smoke `project-keys.mjs`; `lib.mjs` rewrites the
other scripts' old addresses to the key form.

**2026-10-19 — Widgets: sign-in switch + forgot password (W-25, `docs/widgets`).** A model's Advanced tab →
Sign-in (`ModelDefinition.signIn.enabled`) decides which models Login & account can keep customers in. Customers
can reset a forgotten password: `POST /public/api/auth/forgot` + `/auth/reset`, emailed from the project's own
account, back to the asking page on the project's domains or MINT's `GET /public/reset-password`
(`customerReset.function.ts`, WD13). Smoke `customer-reset.mjs`. Not deployed. W-26 (signed-in endpoints by role)
is done too: one sign-in model per project with an optional Customer role field (Options), read live from the
customer's own record; signed-in endpoints may admit only some customer roles (`ApiEndpoint.access.customerRoles`, 403
`customer_role_required`), rules can use `customer.role`; smoke `customer-roles.mjs`. Renamed to **Customer role**
(apart from the team's roles). **W-27:** a login per customer role — the project picks which roles people may sign up
as; `/auth/register` and `/auth/login` take `customerRole`; the login widget's `customerRole` / `data-customer-role`.

**2026-10-19 — Widgets: Add a widget wizard + Login's customer model (W-24, `docs/widgets`).** The Widgets screen
starts empty; "Add a widget" walks through a wizard (widget → customer model or Shop → options → texts → review);
added widgets switch on/off, edit, remove (`added` per widget in `SiteWidgets`). Login & account: MINT's Customers
by default; a project's own model can get a linked copy of each account or hold the accounts itself
(`SiteWidgets.auth.accounts` 'mint' | 'model', `authMapping.function.ts`, decision WD12) — passwords and sessions
always in `ProjectCustomer` (`record`, `holder`). Smoke `widgets-setup.mjs`. Backend, mint-tenant, admin, mint-docs,
website; not deployed.

**2026-10-19 — Linked details in automation texts (AU-03d).** `{{member.email}}` — a field of the record a reference
picks (one level) — in every automation text; Insert a field lists them as "Member › Email" under the link. Backend
`placeholderRx`/`loadRefNames`/`checkText` in automations.function.ts; panels `placeholdersOf(page, pages)`. Not deployed.

**2026-10-19 — Automation emails: write in place, see, resend (AU-03c, `docs/automations`).** Insert a field goes in at
the cursor; the email message (`MessageEditor`) opens a menu where you click — field, bold, italic, list — with ⌘B/⌘I
and Preview (`**`/`*`/"- " marks, rendered by `emailBody`). Automation emails keep their body on `MailMessage`
(`kept`; files while failed): the eye shows one as sent, Resend sends a failed one again (`/automations/emails/:id`,
`/mail-accounts/messages/:id`), in Runs and Project → Email. Smoke `automation-email-resend.mjs`. Backend, mint-tenant,
admin, mint-docs, website; not deployed.

**2026-10-19 — Date formulas (DF-01…05, `docs/date-formulas`).** The formula engine does dates (today, addDays /
Weeks / Months / Years, add(date, n, unit), latest, earliest, daysBetween — JS and MongoDB alike); a new field kind
`dateformula` (settings: a formula with `schema.returns: 'date'`, `calc: 'once'` keeps it once worked out);
Linked Relationships rules copy and work out through this record's links (`plan.price`) and set dates; the
panels build both by clicking (Dates row), forms show the date live. Membership renewal checked end to end
(`scripts/tenancy-smoke/date-formulas.mjs` 32/32). Backend, mint-tenant, admin, mint-docs, website; not deployed.

**2026-10-18 — Print + Show more (rich text RT-16).** The full-page editor has Print (button and ⌘P / Ctrl+P):
just the words, on the page size chosen (`utils/printRichText.ts`, an off-screen frame with `@page`). Record pages
fold a long rich-text field at about 20 lines with Show more / Show less (`RichTextValue.tsx`). mint-tenant +
admin; not deployed. Log in `docs/rich-text/CHANGELOG.md`.

**2026-10-18 — document editor + tables (rich text RT-15).** The full-page editor is a document: full-width toolbar
under the header, white paper on a grey desk in both themes, page size Infinite / A4 / Letter / Legal / A5 with page
breaks, right-click menu and a bar over selected words (marks, case, alignment…), tables. Tables are kept by every
sanitizer copy, shown on sites and record pages, and exported to Word / PDF / Markdown / text; Word and PDF follow
the page size (`pageSize`). `inputs/editor/DocumentEditor.tsx`. Not deployed (mint-sites too).

**2026-10-18 — full-page editor + four download formats (rich text RT-14).** Row menu "Open in editor" (pick the
field) and "Open editor" on rich-text panels open `/write/<route>/<id>/<field>`: a document page with no sidebar,
Save writes only that field. Export / row menu "Download document" / the panel's Download menu give Word, PDF,
Markdown or text → `POST /<route>/export/richtext {format}` (`functions/richText/{pdf,text,tree}.ts`). Not deployed.

**2026-10-18 — Download DOCX (rich text RT-13).** A rich-text field as a Word file: row menu item
`download-docx` (pick the field) and a button on each rich-text panel of a record page → `POST /<route>/export/docx`
(`functions/richText/docx.ts`, `docx@9.8.1`). Smoke `tenancy-smoke/docx.mjs`. Not deployed.

**2026-10-18 — rich text RT-00.** The panel's Quill editor (admin + mint-tenant `utils/inputs/VEditorr.tsx`,
`FullEditor`, new `editor/quill.ts` + `editor/editor.css`) saves clean HTML (`getSemanticHTML`), offers only what
sites show, and follows dark mode and colour themes through Chakra tokens. mint-sites' sanitizer reads Quill's old
markup (bullets, nesting, code blocks), keeps headings, images and alignment; the panel's record view sanitizes
(stored-XSS fix) and table cells show the words. `utils/richText.ts` (both panels) is a copy of mint-sites'
`render/sanitize.ts`: keep them the same until RT-02. Plan RT-00…12 in `docs/rich-text`. Not deployed.

**2026-10-17 — page settings fields.** Fields and their rules (SettingsEditor, admin + mint-tenant) got the same
open-field highlight, Done / Esc and a ⋯ menu (move, put back, copy API name, remove; duplicate for fields from
linked records). See CHANGELOG "Page settings fields".

**2026-10-17 — model fields list.** One line per field, click a row to open it (blue edge, Done / Esc), ⋯ menu
(duplicate, insert below, move, remove), form preview marks and opens fields — FieldsEditor / FormPreview in admin +
mint-tenant. See CHANGELOG "Model fields list".

**2026-10-17 — formula editor.** The formula dialog is one screen: buttons and a field dropdown fill a locked
formula bar on the engine's own tree (FormulaEditor.tsx, admin + mint-tenant; FormulaBlocks.tsx is gone); Type it
yourself unlocks it. See CHANGELOG "Formula editor: one screen, built by clicking".

**2026-10-17 — formula conditions.** `if(cond, then, otherwise)`, `= != < <= > >=`, `and` / `or` / `not()`,
quoted text and `true` / `false` in formulas, in the backend engine (JS and MongoDB) and both panels' copies — keep
the three `formula` files in step. See CHANGELOG 2026-10-17 "Formula conditions". Not deployed.

**2026-10-05 — production database moved.** Production now runs on its own
Atlas cluster in AWS N. Virginia (us-east-1), next to the Heroku app (US). The
old shared cluster (Mumbai) had hit its 500-collection cap, which counts every
database on the cluster (each tenant model is a collection), and the distance to
Heroku made heavy builds 30–50× slower (template previews: 100–200 s → 3–5 s).
Copied with mongodump/mongorestore; all 262 collections matched on documents
and indexes. The old `e-mint` database is kept untouched as a rollback — delete
it only on the user's yes. Free and Flex Atlas tiers cap collections at 500:
count before anything that creates many models.

**2026-10-13 — business details on organizations and projects** (docs/pdf-templates
D14, D15, D18, PT-13). Organization `business` {name, address, phone, email,
website, taxId} (+ its `logo`), edited only on Organization → Settings; project
`business` (same + logo) copied from it on create (`createProject`), then the
project's own (PUT /projects/:id `business`; new /project-settings page). Older
projects have none and show the organization's until saved
(`business.function.ts` projectBusiness). Inside a project the sidebar has
Project → Settings and hides Organization → Settings. New org-level
/tenant/api/upload and /media (manage-organization, shared library). Smoke:
scripts/tenancy-smoke/business.mjs. Not deployed.

**2026-10-16 — a required Yes/No saves as No.** A Yes/No (`boolean`) is never
required: left out, `''` or `null` saves as false (model compile, Joi validators,
`yesNoBlanks` in the common router, form config, panel checkbox). Don't add a
required check that treats false as blank. Smoke: `yes-no.mjs`. Not deployed
(CHANGELOG).

**2026-10-16 — formulas read linked records.** `tax.amount` (a single link at the
top level) is looked up on save (`applyFormulasLinked`) and on recalculation
(`recalculateFormulas`, record by record when a formula reads a link). New code
that sets formula values must use those, not `applyFormulas`/`formulaPipeline`
alone. A change to the linked record recalculates its users: a new path that
updates or deletes records calls `recalculateDependents(req.app, Model, ids,
fields?)` after the write (`formulaDependents.function.ts`; fields left out =
anything changed, as on a delete). Smoke: `formula-links.mjs` (CHANGELOG).

**2026-10-17 — an empty search box hides nothing.** Both filter middlewares add the
search `$or` only for non-blank text (`$regex: ''` never matches a missing field,
so records without a Name vanished from lists). Keep that guard in any new list
path. Smoke: `empty-search.mjs` (CHANGELOG).

**This file is the to-do list and the hand-over.** An agent picking this up:
read this section, then `README.md` (decisions D1–D21), then the open WO
below. When an item lands, set its Status here, add a `CHANGELOG.md` entry
(what, files, how verified), and update this section if anything in it
changed. Never leave work done but untracked here.

**Repos and branches** (monorepo `/Users/asifistiaque/Desktop/proj/e-mint`):
- `admin/` — Next 16 + Chakra v3. Super-admin panel *and* tenant panel (same
  app, `NEXT_PUBLIC_PANEL=tenant`). Remote `origin`
  (aiasifistiaque/mint-admin). **Branch `main`** — the deploy branch for both
  panels (Vercel). `v3` is frozen.
- `mint-tenant/` — **the tenant panel on its own** (since 2026-10-07, WO-45/46): the tenant pages
  from admin, `IS_TENANT_PANEL` always on, styled like the marketing website. Remote `origin`
  (aiasifistiaque/mint-tenant), branch `main`, dev :3500. Not deployed yet — until it is, the live
  tenant panel still builds from `admin/`, and a shared component change goes into both repos.
- `backend/` — Express + Mongoose. Remote **`mint`**
  (thinkcrypt-io/e-mint-backend), **branch `v3`**. Never push to `origin` or
  `boilerplate`.
- Commit/push only when the user asks. Commit messages end with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Where it stands:** WO-01…33 done; WO-01…32 pushed (backend `v3` `942ba57e`,
admin `main` `007fa59`). **Open:** nothing numbered. WO-01…37 pushed (backend `v3` `9d7e6915`, admin
`main` `a3327d4`; sticky footer `ba88b4b`). **WO-38 and WO-39 pushed** (backend `v3` `27a9d495`, admin `main` `835b64b`). **WO-40 pushed** (public API list filters + docs, 2026-10-04: backend `v3` `65c397dc`, admin `main` `3b902d8`). **WO-42 pushed** (public API read-only fields, 2026-10-05: backend `v3` `a4e012bf`, admin `main` `136e33f`; not deployed). **WO-43 done 2026-10-06** (one collection per project, D21; admin `main` `e847dcb`): code, `scripts/migrateProjectCollections.js`, `collections.mjs` + `migration.mjs` suites; rehearsed on the scratch DB. **Production migration not run** — only on the user's yes, after the backend is deployed (DEPLOY.md §1.5). Anything new that calls a model's collection directly must add `ownRecordsOf(Model)` (`projectIndexes.function.ts`); never `syncIndexes()` a project model. **Widgets W-06 payments core done 2026-10-06** (docs/widgets CHANGELOG; shared `sitepayments`, `sitepaymentsettings`). **Messaging M-02 done 2026-10-06** (docs/messaging CHANGELOG): Organization → Email, each organization's own SMTP via nodemailer; shared `mailsettings` / `mailmessages`. **Messaging M-14 done 2026-10-16**: email accounts per project (Project → Email, shared `mailaccounts`, default account first, organization server as fallback; removed with the project). **Site widgets W-05 (shop + cart) done 2026-10-05** (docs/widgets CHANGELOG): adds one shared scoped collection `sitecarts`; `functions/shop.function.ts` reads and writes tenant models only through their compiled Mongoose models (safe under WO-43's discriminators). **Project delete fixed 2026-10-06** (CHANGELOG): `SCOPED` in `projectLifecycle.function.ts` must list every tenantScoped model — add any new one there (or in a `projectHooks.onRemoved`). Next candidates: Known gaps, Follow-ups — ask the user. See the Status table.

**Picker layout + name field pushed 2026-10-10** (CHANGELOG): details under picker records show values only; `pickerDetailsLayout` inline/stacked; the builder picks the name field (`menuKey` + `labelKey`). Also the empty-table "No records found" fix. Touches tenant + admin (identical files), backend `convertToFormFields`, mint-docs `pages` guide.

**Not deployed yet** (DEPLOY.md): the backend `v3` on Heroku (its first boot
swaps the old global unique indexes, `ensureTenantIndexes`) with
`TENANT_FRONTEND_URL`, `TENANT_WEBAUTHN_ORIGIN`, `TENANT_WEBAUTHN_RP_NAME`; and
the tenant panel's own Vercel project from `main` with `NEXT_PUBLIC_PANEL=tenant`,
`NEXT_PUBLIC_BACKEND=https://<api>/tenant/api`, `NEXT_PUBLIC_SIDEBAR_TYPE=server`.
`seedTenancyAdmin.js` is **done** on the Atlas `e-mint` DB (2026-10-02).

**Run it locally** (launch configs in `.claude/launch.json`):
- scratch Mongo: `mongod --dbpath <scratch>/mongo --port 27999` (foreground —
  `--fork` fails on macOS)
  (DB `emint_tenancy_dev`; `node backend/scripts/seedTenancyDev.js` seeds it);
- `backend-test` → :5001 (`node dist/server.js`, so **`npm run build` after
  every backend change**, then restart); `tenant` → :3001; `admin-test` → :3002.
- Tests: `bash backend/scripts/tenancy-smoke/run-all.sh` (all suites must
  pass). Repeated runs hit the sign-up rate limit (429) — restart the backend.
  To leave a running :5001 alone, use the `backend-scratch` launch config
  (:5011, Mongo :27998) and `SMOKE_ROOT=http://localhost:5011
  SMOKE_MONGO=mongodb://127.0.0.1:27998/emint_tenancy_dev sh run-all.sh`
  (`tenant-scratch` → :3011 is the tenant panel against it). `public.mjs`
  expects a fresh project — re-run the whole suite, not it alone.
- `npx tsc --noEmit -p .` in each repo. In `admin/` the only expected error is
  a stale `.next/dev/types/validator.ts` (deleted `docs/tenancy` page) —
  local dev artefact, not in a clean build.
- The desktop browser pane may be hidden (React stalls); the headless
  `agent-browser` CLI works for UI checks. First compiles after a restart
  take 30–60s per page.

**Site builder** (planned 2026-10-06, `docs/site-builder/`): a visual website builder like Builder.io for website projects — shared Next.js renderer in a new repo `mint-sites`, editor in the tenant panel at `/<project>/site-builder`, `SitePage`/`SiteDesign`/`SiteRelease`, data binding through the public API, AI edits as ops. SB-01 plan done; SB-02 (renderer) and SB-03 (backend) can start in parallel. Its own README, WORK_ORDERS (Handoff + Status) and CHANGELOG.

**Marketing website** (`mint-webpage/`, WO-41): its own repo (aiasifistiaque/mint-website, branch `main`), launch config `mint-webpage` (:3100). When a product change ships, update the site in the same piece of work — `src/content/*` (features, changelog, workflow, personas) and the drawings in `src/components/mock/mocks.tsx`; see its README.

**User docs site** (`mint-docs/`, WO-44, 2026-10-06): the 19 user guides as their own static site for **docs.mintapp.shop** (Next 16 + Tailwind, the marketing site's look), launch config `mint-docs` (:3200). Repo `aiasifistiaque/mint-docs`, branch `main` (`55cc671`, pushed) — no Vercel project or DNS yet. Paths and `#anchors` match the app's `/user-docs/*` without the prefix. Since 2026-10-06 the app redirects `/user-docs/*` there (admin `next.config.mjs`, `NEXT_PUBLIC_DOCS_URL`) and `docsPath()` links straight to it, so **guides are edited in `mint-docs` only**; admin `src/app/user-docs/*` is no longer served (kept for now; delete once nothing edits it). A new guide needs its entry in `mint-docs/src/content/guides.ts`. See its README and DEPLOY.md §2b.

**View tabs through another route** (2026-10-08): `viewTabs[].via = { route, foreignField | localField }` lets a record page list records two links away (a client's documents through its projects); add button muted. See CHANGELOG 2026-10-08. Remember a tenant Project model's address is `projects2` (`/projects` is reserved).

**Field rules & user guidelines** (2026-10-08): settings `lockWhen`/`lockMatch` (conditional read-only, `fieldLocks.function.ts` + panel copy), `rollup` fields from linked records (`rollups.function.ts`, worked out on read), muted inputs (`VMuted`, `mutedForUpdate` in CreateModal), and per-page user guidelines in config `route.guidelines` (Fields & rules tab; table ⋯ menu, add/edit forms; MCP `update_page.guidelines`), and display extras `schema.affix` / `schema.subtitle` (words or another field around a value; a field under it in the table). See CHANGELOG 2026-10-08.

**Conventions that bite:**
- Tenant code runs inside a scope (AsyncLocalStorage, `tenantScoped`
  plugin). Never `mongoose.models[name]` in code a project reaches — use
  `scopedModel(name)`; a plain `Client` there is the *platform's* model.
- Tenant panel addresses are `/<publicSlug>/<page>` (D18, `src/proxy.ts`);
  build links with `projectHref()` / `pagePath()`; the project comes from the
  URL (`getProjectSlug()`), and the RTK cache key includes it.
- Home is `HOME` (panel.ts), never `'/'`. Tenant docs live in `/user-docs`
  (update the guide with the feature; link with `GuideLink` / `docsPath`).
- Admin UI rules: Chakra tokens not hex; cl `Dropdown` (no NativeSelect);
  `PromptDialog` for confirms; `ModalFooter`; no backdrop blur; no bare
  prettier (tabs, single quotes).

## Status

| WO | Title | Repo | Size | Status |
|---|---|---|---|---|
| 01 | Plan & docs | backend | S | done |
| 02 | Identity & organization models | backend | M | done |
| 03 | Scope context + `tenantScoped` plugin + index migration — BLOCKER | backend | L | done (migration `--apply` pending, WO-08) |
| 04 | Session and two-factor services made model-agnostic | backend | M | done |
| 05 | Tenant auth API (register + onboarding, login, 2FA, sessions, passwords) | backend | M | done |
| 06 | Organizations: members, roles, invitations, switch | backend | M | done |
| 07 | Projects API | backend | S | done |
| 08 | Tenant model registry (compile/mount per project) — BLOCKER | backend | L | done |
| 09 | Project router `/tenant/api/p/:projectId` (builder, sidebar, dashboard, media) | backend | L | done (notifications: follow-up, D12) |
| 10 | Tenant MCP `/tenant/mcp` + project API keys | backend | M | done |
| 11 | Public API per model + project customers + login widget | backend | L | done (tenant-panel controls: WO-15) |
| 12 | Panel mode, per-request API base, token, route guard — BLOCKER | admin | M | done |
| 13 | Tenant auth pages (register questionnaire, login, 2FA, invite accept) | admin | M | done |
| 14 | Organization console (switcher, projects, members, roles, account) | admin | L | done (click-through pending a visible browser) |
| 15 | Project workspace (sidebar, builders, dashboard, MCP, public API) | admin | L | done (click-through pending a visible browser) |
| 16 | Super-admin oversight pages (organizations, tenant users, projects) | both | M | done (seed pending on the shared DB) |
| 17 | Isolation tests, parity check, guide | both | M | done |
| 18 | Website projects: website kit (settings, pages, SEO, contents) + site API | backend | L | done |
| 19 | Website analytics (tracker, events, reports) + website workspace UI | both | L | done |
| 20 | User guides `/user-docs` — the tenants' documentation | both | M | done |
| 21 | Standard role permissions (records view/add/edit/delete + specific), no per-model keys | both | M | done |
| 22 | Project access per member and per invitation | both | M | done |
| 23 | Media library per project or shared by the organization | both | S | done |
| 24 | Several organizations: invitations in the app, every workspace listed | both | M | done |
| 25 | Tenant landing page at `/`, dashboard at `/dashboard`, own token key | admin | M | done |
| 26 | Files → Media library in the sidebar for record users; tenant forms always in a drawer | both | S | done |
| 27 | Model names are the project's own (scoped indexes at boot, scoped model lookups, MCP told) | both | M | done |
| 28 | Project addresses `/<project>/<page>` (D18) | both | L | done |
| 29 | Project-aware API cache (no project items outside a project) | admin | S | done |
| 30 | MCP: dashboard builder tools | backend | S | done |
| 31 | Per-record access on tenant models (D19) | both | M | done |
| 32 | Public API page: API reference + request tester | admin | M | done |
| 33 | **A website built by an AI through the MCP, managed from the panel** | both | L | done |
| 34 | **Website workspace: site setup page (tags, pixels, head code, headers, redirects, robots/sitemap, domains), website overview on the home dashboard** + bugs (kit `page` field vs paging, Home → another project's dashboard) | both | L | done |
| 35 | **New-project wizard: app → build your first model; website → name, logo, favicon** | both | M | done |
| 36 | **History in every project** (who changed what, per project) | both | M | done |
| 37 | **Notifications for every tenant user** (bell, per project and organization) | both | M | done |
| 38 | **Website settings: one `WebsiteSettings` record per project (no Site settings table), AGS-style cards, server-side tracking, check the site** | both | L | done |
| 39 | **Model builder: Password field kind (encrypted, revealed with your own password), searchable dropdowns, code prefix filled in** | both | M | done |
| — | **Bug: inviting someone to a project doesn't work** (user report 2026-10-02) | admin | S | done (accept form sent an empty name) |
| 40 | **Public API lists: the admin lists' filters (`field_op=value`), search, multi-sort, `fields`; documented in the API reference, user guide and MCP** | both | M | done |
| 41 | **Marketing website (`mint-webpage/`, repo aiasifistiaque/mint-website `main`) + waitlist: `POST /public/waitlist`, `Waitlist` model, super-admin `/waitlist` table, `scripts/seedWaitlist.js`** | backend + website | M | done (both pushed; seed + deploy pending) |
| 42 | **Public API read-only fields (`publicApi.readOnlyFields`, template `endpoints[].readOnly`): a customer can't create an order as `paid`** | both | M | done (pushed: backend `a4e012bf`, admin `136e33f`) |
| 43 | **One collection per project (D21): a project's models share `t_<projectId>` with a `_model` field; per-model index manager; migration of existing projects** | both | L | done (scratch-verified; production migration pending the user's yes — DEPLOY.md §1.5) |
| — | **Bug: deleting a project left its site widgets, carts, payments, payment settings (sealed Stripe keys) and undo copies behind** (`SCOPED` in `projectLifecycle.function.ts`) | backend | S | done (2026-10-06) |
| 45 | **Tenant panel in its own repo `mint-tenant`** (aiasifistiaque/mint-tenant `main` `6d07f7f`): the tenant pages only, `IS_TENANT_PANEL` always on | tenant | M | done (2026-10-07; not deployed — the live tenant panel still builds from mint-admin) |
| 46 | **Tenant panel in the marketing website's look** — same components, the website's palette, Outfit/JetBrains Mono, uppercase light headlines, pill buttons, colour tones | tenant | M | done (2026-10-07) |
| 47 | **Project invitations** — invite someone into one project as Member or Developer (Project → People); new Developer role and Invite to projects permission; project guests; every organization's projects on the dashboard and in the project menu | all | M | done (2026-10-14; pushed: backend `c83254ee`, mint-tenant `806003c`, admin `041b439`, mint-docs `392bad4`, website `2079c7b`; not deployed) |
| 49 | **Waitlist approvals** — super-admin `/waitlist` page (admin `app/waitlist`): Approve (row, bulk, or status edit) emails a “Your spot is ready” sign-up link (`TENANT_FRONTEND_URL/auth/register?email=`); Resend signup link; signing up marks the entry Joined | all | S | done (2026-10-14; pushed: backend `f93a09cc`, admin `8677b75`, mint-tenant `662dc39`; not deployed) |
| 50 | **Project roles + invite fix** — Full access / Member / Developer and each project's own per-model roles (Project → Members → Roles); the “Developer” name clash behind “Something went wrong” on invites; Project → Settings/Members only for managers; `/invitations` page from the notification; comments and mentions switched per page on Fields & rules | all | M | done (2026-10-14; not deployed) |
| 51 | **The tenant panel as an installable app (PWA)** — manifest, icons, service worker with an offline page, **Install app** in the account menu (browser prompt, or the browser's own steps; a QR code for the phone on a computer) | tenant | S | done (2026-10-14; pushed: mint-tenant `1b330bf`, mint-docs `95cf525`, website `0b9b89c`; live once mint-tenant is deployed) |
| 52 | **API builder** — the public API as endpoints (generate from a model or create one), who + conditions, fields, list settings, server keys, an own API section of pages. Plan + WOs in `docs/api-builder` (AB-01…05) | all | L | done (2026-10-14; AB-01…05 pushed — backend, mint-tenant, mint-docs, website, admin redirect; not deployed) |
| 58 | **Project keys** — the public API names a project by `?apiKey=<project key>` instead of its name in the address; key on API → Keys with Regenerate; widgets/tracker `data-key`; old addresses 401. Plan in `docs/api-builder` (AB-08…11, D14) | all | M | done (2026-10-19; pushed backend `95b2fa42`, mint-tenant `60a96e8`, mint-sites `4d0333a`, admin `5b943cc`, mint-docs `542b7ff`, website `94070f5`; deployed 2026-10-19; `migrateProjectKeys.js --apply` ran on production the same day — 24 projects got keys) |
| 53 | **Replies in comments** — Facebook-style threads (one level; a reply to a reply joins the thread and starts with @their name), reply notifications to the thread, deleting a comment takes its replies, links in comments open in a new tab, notifications open at the comment | all | S | done (2026-10-14; not deployed) |
| 54 | **API request logs** — every call to a project's API logged 7 days (endpoint, who, error, masked query, origin, client; never bodies/tokens/IPs); API → Logs, an endpoint's Logs tab, Overview chart, `get_api_logs` over MCP. Plan + log in `docs/api-builder` (AB-06, D13) | all | M | done (2026-10-14; not deployed) |
| 55 | **CMS** — single types, slug fields, components, content blocks, drafts and publishing with its own Publish right, then typed website contents (CMS-06…). Plan + WOs + log in `docs/cms`. `scripts/migratePublishRight.js --apply` **ran on production 2026-10-15** (37 roles got Publish). `scripts/migrateSiteContents.js --apply` **ran on production 2026-10-16** after the deploy (10 websites: Contents typed + drafts on all; 66 typed records for Web Demo 58 and Demo Business Website 8; 4 sites that never opened the builder have no design to mark — guarded since) | all | L | CMS-02…07 + 03b done 2026-10-15 (deployed 2026-10-16); CMS-09 content API (status=draft, populate, publish webhooks, site refresh) and CMS-13 media details (alt/caption/focal, image fields with details; mint-sites uses them — redeploy it too) done 2026-10-16, not deployed; CMS-14 MCP content tools (drafts first; publish_entry with the key's publish scope, now settable on Connect AI) done 2026-10-16, not deployed; CMS-11 scheduling (publish at / take off at, a minute tick, Schedule on the record page, Coming up on All content; also fixed: Publish now writes History) done 2026-10-16, not deployed; CMS-16 Contents follow-ups (Text plain but in Rich text, Hero carousel, more blocks in one record, slugs shown/chosen/copied, `/web-contents/by-slug/:slug`, removed records off the public API) done 2026-10-21, not deployed; CMS-16b (no editor but Rich text, projects' own types too; Hero carousel slides = heading, subheading, two buttons, background picture; search + suggested types when adding a piece or a block) done 2026-10-21, not deployed; left CMS-08 preview, 10, 12, 15 — ask the user |
| 57 | **Date formulas** — a Date formula field (due dates, expiries, renewals; every save or once), date functions in every formula, Linked Relationships reading through links (Copy from Plan › Price, Work out with dates). Plan + WOs + log in `docs/date-formulas` | all | M | DF-01…05 done 2026-10-19, not deployed |
| 56 | **Rich text** — editor fields that show properly on websites: RT-00 quick fix (clean HTML from the Quill editor, sites-only toolbar, dark mode via tokens; mint-sites reads old Quill markup, keeps headings/images/alignment; panel view sanitized — XSS fix). Plan + WOs + log in `docs/rich-text` | admin + mint-tenant + mint-sites | S+S+S | RT-00, RT-13 (Download DOCX), RT-14 (full-page editor, Word/PDF/Markdown/text downloads) RT-15 (document editor, page sizes, tables) and RT-16 (Print, Show more on record pages) done 2026-10-18, not deployed; RT-02…12 wait on the user's decisions D1–D10 |
| — | **Bug: records saved over MCP `create_records` didn't start automations** (a Discount's products never got it) — saves now go through `recordHistory` like a panel save, with real before/after changes | backend | S | done (2026-11-22; pushed, not deployed) |
| — | **Bug: a store product added over MCP with options got no variants** (Product type defaulted to Simple) — a product sent with options and no type is now With variations | backend | S | done (2026-11-22; pushed, not deployed) |
| 59 | **Key values** — a generic Key values model in every new project (name, description, keys) and a Key-value pairs field kind whose sections come from it: always, by a linked record (a category's specifications) or by a choice's value. Plan + decisions in `docs/key-values` | backend + mint-tenant | M | done (2026-11-16; not deployed; new projects only) |
| 60 | **Spaces** — each project at `<address>.mintapp.dev` (mint-panel), only its own panel logins, its own token keys; address picked + checked in the new stepped New project page. Plan + WOs in `docs/spaces` | backend + mint-panel + mint-tenant | L | SP-01…07 done (SP-07 change address, 2026-12-06; backend pushed, not deployed) |
| 61 | **Bots in analytics** — bots told apart (browser name, navigator.webdriver, cloud networks, search engines checked by reverse DNS) and kept out of every analytics number; crawls seen by the mint-edge Worker 1.0.3 and robots.txt / sitemap / link-preview heads logged; a **Bots** tab (kinds, bots, indexing, every hit); `scripts/markBots.js` backfill | backend + mint-tenant + mint-edge | M+M+S | done + deployed 2026-12-15; prod backfill applied (492 events) |

Execution order: 01 → 02 → 03 → 04 → 05 → 06 → 07 → 08 → 09 → 12 → 13 → 14 →
15 → 10 → 11 → 18 → 19 → 16 → 17 → 20 → 21 → 22 → 23 → 24 → 25 … 32 → 33. (12–15 need 05–09; 18–19 need 08 and 11.)

---

## WO-01 — Plan & docs (S) — done
`backend/docs/multi-tenancy/{README,WORK_ORDERS,CHANGELOG}.md`, pointer in
`admin/docs/MULTI_TENANCY.md`. Done when an agent can start from README alone.

## WO-02 — Identity & organization models (M)
**Files** `backend/library/models/tenancy/` (new):
- `tenantUser.model.ts` — `TenantUser` (`tenantusers`): name, email (unique,
  lowercase), password (`select:false`, bcrypt), phone, image, isActive,
  emailVerified, `twoFactorEnabled`, `twoFactorEmail`, `twoFactorBackupCodes`
  (`select:false`), `twoFactorUpdatedAt`, `lastOrganization`, `onboarding`
  (answers, see below), timestamps. Same 2FA fields as `Admin` so the shared
  2FA service (WO-04) works on either.
- `organization.model.ts` — `Organization` (`organizations`): name, slug
  (unique), owner (TenantUser), logo, isActive, `onboarding` { businessName,
  industry, teamSize, role, website, country, heardFrom, heardFromOther, goals[] },
  plan (default `'free'`), timestamps.
- `organizationRole.model.ts` — `OrganizationRole`: organization, name,
  permissions [String] (`'*'` = everything), `system` (owner/admin/member
  seeded per org, not deletable).
- `organizationMember.model.ts` — `OrganizationMember`: organization, user,
  role, status (`active`|`removed`), invitedBy, joinedAt. Unique (organization, user).
- `organizationInvitation.model.ts` — `OrganizationInvitation`: organization,
  email, role, tokenHash (unique), invitedBy, expiresAt, acceptedAt,
  cancelledAt.
- `tenantProject.model.ts` — `TenantProject` (`tenantprojects`): organization,
  name, slug (unique per org; also globally unique `publicSlug` for the public
  API), description, icon, color, isActive, createdBy, timestamps.
- `_index.ts` exports.
**Done when** `npx tsc` is clean and the models load (`node -e` import).

## WO-03 — Scope context + plugin + index migration (L) — BLOCKER
**Files**
- `backend/library/functions/tenantScope.function.ts` (new): `runInScope`,
  `currentScope`, `runUnscoped`, `scopeFilter()`, the `tenantScoped` plugin.
  Fields added by the plugin: `organization` (ObjectId, index), `project`
  (ObjectId, index), default unset.
- Apply the plugin to: `ModelDefinition`, `RouteSettings`, `RouteConfig`,
  `RouteVersion`, `SidebarCategory`, `SidebarItem`, `DashboardConfig`,
  `ApiKey`, `BuiltFeature` (feature.model.ts), `Permission`? (**no** — tenant
  permissions are derived, see WO-06).
- Unique indexes become compound with `project`:
  `ModelDefinition {project, name}`, `{project, route}` (collectionName stays
  globally unique); `RouteSettings/RouteConfig {project, route}`;
  `DashboardConfig {project, key}`.
- `backend/scripts/migrateTenantIndexes.js` — drops the old single-field
  unique indexes and creates the compound ones. Idempotent; prints before/after.
- `dynamicModels.function.ts` `syncDynamicModels` runs **unscoped** for the
  super-admin registry and filters `project: null` explicitly (tenant defs are
  compiled by WO-08's registry, never by this one).
**Done when**
- `scripts/checkRouteParity.js` passes as before (super admin unchanged).
- A unit test: inside `runInScope(A)` a `find({})` returns only A's docs;
  outside any scope it returns only docs with no project; inserts get stamped.
- Migration run against the dev DB; `getIndexes()` shows the compound indexes.

## WO-04 — Model-agnostic sessions & 2FA (M)
**Files** `library/functions/sessions.function.ts`,
`library/controllers/twoFactor/{twoFactor.service,twoFactor.router}.ts`,
`library/models/sessions/*`, `library/models/twoFactor/*`.
**Change** factories `makeSessions({ Session, Blacklist, kind })` and
`makeTwoFactor({ User, Passkey, Challenge, kind, appName })`; the existing
exports become the admin instances (same names, same behaviour). New tenant
collections: `TenantSession`, `TenantBlacklistedToken`, `TenantPasskey`,
`TenantTwoFactorChallenge` (same schemas, `ref: 'TenantUser'`). Tickets carry
`kind` so an admin ticket can't finish a tenant login and vice versa.
**Done when** admin login / 2FA / sessions behave exactly as before (manual
smoke via the API) and the tenant instances exist.

## WO-05 — Tenant auth API (M)
**Files** `backend/routes-tenant/auth/*` (new), `backend/routes-tenant/tenant.router.ts`,
`backend/middleware/tenant/{protect.tenant,permissions.tenant}.middleware.ts`,
`server.ts` (`app.use('/tenant/api', tenantRouter)`).
**Endpoints** `POST /auth/register` (name, email, password, organization name +
onboarding answers → user + organization + owner role + membership + session),
`POST /auth/login` (2FA ticket when on), `POST /auth/2fa/login/*`,
`GET /auth/self` (user + active organization + role + permissions + projects),
`PUT /auth/update/self`, `PUT /auth/change-password`,
`POST /auth/forgot-password`, `POST /auth/reset-password/:token`,
`GET/DELETE /auth/sessions…`, `POST /auth/logout`, 2FA settings routes.
**tenantProtect** verifies the JWT, requires `kind === 'tenant'`, checks the
session, loads the user, the active membership for `org` (401 when removed),
sets `req.user`, `req.organization`, `req.member`, `req.permissions`.
**adminProtect** refuses any token with a `kind` claim (defence in depth).
**Done when** register → login → self works by curl; an admin token gets 401
on `/tenant/api/auth/self`; a tenant token gets 401 on `/admin/api/auth/self`.

## WO-06 — Organizations (M)
**Files** `backend/routes-tenant/org/*`.
**Endpoints** `GET/PUT /org` (current organization), `GET /org/list` (mine),
`POST /org` (create another, become owner), `POST /org/switch/:id` (new
session for that org), `GET /org/members`, `PUT /org/members/:id` (role),
`DELETE /org/members/:id`, `GET/POST/DELETE /org/roles…`,
`GET/POST /org/invitations`, `POST /org/invitations/:id/resend`,
`DELETE /org/invitations/:id`, public `GET /invitations/:token`,
`POST /invitations/:token/accept` (existing user → membership; new user →
creates the account). Email through the existing `sendMail`.
**Permissions** owner `*`; admin `*` minus org deletion/ownership; member:
project read/create; per-model permissions use the admin key style
(`view-<route>` …) and apply in every project of the org.
**Done when** invite → accept → the invitee sees the org; a removed member's
token gets 401 on its next request.

## WO-07 — Projects API (S)
`GET/POST /tenant/api/projects`, `GET/PUT/DELETE /tenant/api/projects/:id`.
Create seeds the project's default sidebar category ("Pages") and an empty
dashboard. Delete is refused while the project has models (or `?force=1` by
the owner — drops its collections, defs, copies, keys). **Done when** CRUD
works and another org's project id answers 404.

## WO-08 — Tenant model registry (L) — BLOCKER
**Files** `library/functions/tenantModels.function.ts` (new), small exports
from `dynamicModels.function.ts` (buildSchema/generateSettings/generateConfig
already pure).
**Change** a registry keyed by project: compile each def under
`T<projectId>_<Name>` on `t_<projectId>_<route>`; refs rewritten to internal
names within the project; `makeTargetLookup` limited to the project's defs;
mount `defineRoutes` with `auth: { protect: tenantProtect-chain,
hasPermission: tenantPermissions }` (defineRoutes gains an optional `auth`);
`checkAvailability` gets a tenant mode (names/routes only within the project,
reserved tenant routes, collection global). `models.controller` /
`features.service` call the right registry by `currentScope()`.
**Done when** two projects can each have an `Invoice` model at `/invoices`
with separate data, and the super-admin `Invoice`/`/invoices` are untouched.

## WO-09 — Project router (L)
**Files** `backend/routes-tenant/project.router.ts`.
`/tenant/api/p/:projectId` → `tenantProtect` → project belongs to `req.organization`
→ `runInScope` → mounts: `/builder` (models, routes, versions, features — AI
endpoints refused, D10), `/sidebarcategories`, `/sidebaritems`,
`/sidebar/:platform/:type`, `/dashboard`, `/upload`, `/media`,
`/notifications` (tenant user), `/permissionlist` (project routes), and last
the tenant registry dispatcher. Builder protections (`PROTECTED_ROUTES`,
sensitive fields) still apply. Media files get `organization` (+ project).
**Done when** the model wizard flow (preview → create) works through
`/tenant/api/p/:id/builder/models` and the new route serves CRUD.

## WO-10 — Tenant MCP (M)
**Files** `library/controllers/mcp/mcp.router.ts` (factor the tool set),
`routes-tenant/mcp.router.ts`, ApiKey fields `organization`, `project`,
`tenantUser`.
`/tenant/mcp` and `/tenant/mcp/<key>`: key → its project scope →
`runInScope` → same tools. Keys are made in the project workspace
(`/tenant/api/p/:id/builder/api-keys`). **Done when** a project key lists only
that project's models and `build_feature` creates them there.

## WO-11 — Public API, customers, login widget (L)
**Files** `routes-public/*` (new), `ProjectCustomer` model, ModelDefinition
`publicApi: { enabled, actions: ['list','get','create','update','delete'],
auth: 'none'|'customer', ownerOnly }`.
- `GET /public/api/:slug/:route` (+ `/:id`, POST, PUT, DELETE) per enabled
  action; `auth:'customer'` requires a customer token of that project;
  `ownerOnly` stamps/filters `customer` on records.
- `POST /public/api/:slug/auth/{register,login,logout}`, `GET /auth/me`.
- `GET /public/widget.js` — `<script src=…/public/widget.js data-project=slug>`
  renders sign-in / sign-up into `[data-mint-login]`, stores the token,
  exposes `window.MintAuth { user, token, fetch, signOut, onChange }`.
- CORS open on `/public/*`; rate-limited auth.
- Builder UI: a "Public API" panel per model (WO-15).
**Done when** curl can register a customer, read a public route, and is
refused on a `customer` route without a token.

## WO-12 — Panel mode (M) — BLOCKER (admin)
`admin/src/components/library/config` → `PANEL` (`'admin'|'tenant'`),
token name per panel; `mainApi` baseQuery picks
`${BACKEND}/p/<projectId>` for project paths and `${BACKEND}` for
`auth/`, `org`, `projects`, `invitations`; current project in a small
`workspace` slice (persisted). Route guard: in tenant mode only tenant pages
and the generic page/view/builder routes render. `.claude/launch.json` gets
`tenant` (port 3001).

## WO-13 — Tenant auth pages (M)
Register = account step → business questions (business name, industry, team
size, role, website, country, how did you hear about us, goals) using the
library inputs; login with the same 2FA step; accept invitation;
forgot/reset. All on `LoginContainer`.

## WO-14 — Organization console (L)
Org switcher in the navbar; `/projects` (cards + create); `/org/members`
(invite by email, roles, remove, pending invitations); `/org/roles`;
`/org/settings` (name, logo, onboarding answers); account settings reuse
the 2FA card and sessions page.

## WO-15 — Project workspace (L)
Project switcher; sidebar = the project's sidebar items (+ fixed "Build"
section: Models, Pages, Sidebar, Dashboard, MCP, Public API); the
existing `/model-builder`, `/builder/[...route]`, `/sidebar-builder`,
`/dashboard-builder`, `/model-builder/connect`, `/[slug]`, `/view/...`
pages work as-is under the project base. Public API panel per model with
copyable endpoint examples and the widget snippet.

## WO-16 — Super-admin oversight (M)
Super-admin routes `organizations`, `tenantusers`, `tenantprojects`
(defineRoutes, read + deactivate), sidebar items in a "Tenants" category,
permission seed, Admin preferences keys.

## WO-17 — Isolation tests & guide (M)
Jest: scope plugin, registry naming, cross-tenant 404s, token kinds.
Script `scripts/checkTenantIsolation.js` against a running server.
Admin `/docs/tenancy` guide (DocsShell) for tenants.

## WO-18 — Website projects (L)
A project has `type: 'app' | 'website'` (chosen at creation; website projects
also get `domains[]`, `defaultLocale`). Creating a **website** project seeds
the **website kit** — ordinary tenant model definitions (so the builder can
change them like any other), modelled on the AGS backend
(`ab/akashbari-backend-2/models`):
- `SiteSettings` `/site-settings` — AGS `GlobalSettings`: siteName, logo,
  favicon, footerText, primary/secondary colour, fontFamily, email, phone,
  address, mapEmbedUrl, socials, default metaTitle/metaDescription/ogImage,
  feature switches. One record per website (the UI opens it as a form).
- `WebPage` `/pages` — name, path (unique), status, template, priority,
  `contents` (references → WebContent), parent page, showInMenu.
- `PageSeo` `/seo` — AGS `Seo`: page (reference → WebPage), slug, title,
  description, image, keywords[], tags[], canonical, noIndex. A tab on each
  page lists its SEO.
- `WebContent` `/web-contents` — the AGS Content model, as built in the
  super-admin panel on 2026-10-02 (same fields, form, table, filters).
- Sidebar category "Website" with the four pages; dashboard widgets
  (pages, published contents, views this week).
- **Site API** (public, read-only, published records only, cached 60s):
  `GET /public/api/:slug/site` (settings), `/pages`, `/pages/by-path?path=/about`
  (page + its SEO + its contents in order), `/contents?pageName=&section=`.
  Kit models get `publicApi` read actions on by default; writes stay private.
**Done when** creating a website project yields the four models with data
pages, and the site API returns a page with SEO and contents.

## WO-19 — Website analytics (L)
**Backend** `WebsiteEvent` collection (not a builder model; high volume,
TTL optional): project, organization, type (`pageview`|`click`|custom),
path, title, referrer, utm*, sessionId, visitorId, device/os/browser,
country/city (sessions.function `locate`), element (AGS `Click` fields),
isBot, createdAt. Indexes {project, createdAt}, {project, type, path}.
`POST /public/api/:slug/track` (batched, beacon-friendly, bot filter,
rate-limited, origin checked against `domains[]` when set) and
`GET /public/track.js` (auto pageviews incl. SPA navigation, `data-track`
clicks, `MintAnalytics.track(name, props)`).
Reports `GET /tenant/api/p/:id/analytics/{summary,timeseries,pages,referrers,devices,countries,events}?from&to`.
**Admin** website workspace: Overview (site, pages, SEO coverage, install
snippet), Analytics page (stat tiles, views over time, top pages, referrers,
devices, countries, clicks) — follow the dataviz rules; no new chart library
beyond what the dashboard builder already uses.
**Done when** the tracker records a pageview from a test page and the report
shows it.

## WO-20 — User guides (M)
**Why** `/docs` is the super admin's (its guides and the component library);
tenants need their own documentation, and everything they need should be
there. **Admin** `/user-docs`: a home page and 16 public guides (getting
started, account & security, organization, projects, models, pages, sidebar,
dashboard, media, connect AI, records, public API, customers & sign-in,
websites, analytics, FAQ), listed in `user-docs/_components/guides.ts`, framed
by `UserGuide` (DocsShell with the user-guides navbar). In the tenant panel
every guide link goes there: `panel.ts docsPath('/docs/<guide>#<anchor>')`
maps to the user guide with the same anchor, DocsShell sends any /docs page
to its user guide before the sign-in check, the footer links to /user-docs,
and `tenant/GuideLink` points at the right guide. `/docs/tenancy` is removed.
Examples carry the real API address (`NEXT_PUBLIC_BACKEND` without
`/tenant/api`). **Done when** every in-app guide link lands on an existing
section of a user guide in the tenant panel, and the super admin's /docs is
unchanged.

## WO-21 — Standard role permissions (M)
**Why** (user, 2026-10-02): "the specific item permission not necessary —
view, edit, delete and some specific permission first, which is the
standard." **Backend** `ORG_PERMISSIONS` led by four record keys —
`records:view`, `records:create`, `records:edit`, `records:delete` — that
apply to every model (and the project's media, customers and analytics) in
the projects a member can open; then `build`, `manage-api-keys`,
`create-projects`, `manage-projects`, `manage-members`, `manage-roles`,
`manage-organization`. `grants()` maps `view-|create-|edit-|delete-<route>`
onto them (and `build` onto media), and still reads the old `data:*` /
`data:view`. Roles accept only these keys (old per-model keys are dropped on
save); `/org/permissions` lists them grouped. Member = all four record keys
+ `create-projects`. Customers follow the record keys. **Admin** Roles page:
records as four switches, then the rest; no per-model list. **Done when** a
role with only `records:view` reads every model but can't add, and roles
can't be given per-model keys.

## WO-22 — Project access (M)
**Why** (user): "invite other users and give access to projects, with user
roles." **Backend** `OrganizationMember` and `OrganizationInvitation` get
`allProjects` (default true) and `projects[]`. Owner/Admin (`*`) always open
every project. A member limited to some projects only sees those —
projects list/get/put/delete, `/p/:projectId`, `auth/self`, the tenant MCP
(a key for a project its maker lost stops working). Creating a project adds
it to a limited creator's list; deleting one pulls it from every list.
`PUT /org/members/:id { role, allProjects, projects }`; invitations take the
same and accepting copies them. **Admin** invite dialog and member rows:
role + "All projects / Only these" with a project picker. **Done when** a
member limited to project A gets 404 for project B everywhere, and an
invitation for A only joins with A only.

## WO-23 — Media library per project or organization (S)
**Why** (user): "users can decide if media should be project specific or
organization specific." **Backend** `TenantProject.mediaScope`
(`project` default | `organization`), set on create and edit. The project
router runs `/upload`, `/media` and `/files` in the organization's scope
(`{organization, project: null}`) when it's `organization` — one library
shared by every project that chooses it; the super admin still only sees
`organization: null`. Switching moves nothing: each library keeps its files.
Deleting a project removes only its own library. **Admin** project dialog:
"Media library — this project only / shared with the organization"; the
Media page says which it shows. **Done when** two projects set to
`organization` see each other's folders, a third set to `project` doesn't,
and the super admin sees none of them.

## WO-24 — Several organizations (M)
**Why** (user): "if a user has access to multiple organizations — my own,
and invited to B's workspace — that would show up too." **Backend**
`GET /tenant/api/invitations/for-me` (pending invitations to the account's
email — only once the email is verified, so an account can't claim another
person's invitations), `POST …/for-me/:id/accept`, `DELETE …/for-me/:id`
(decline). `emailVerified` is set by accepting an emailed invitation link,
resetting the password by email, signing in with an email code, or the new
`POST /auth/verify-email/send` + `POST /auth/verify-email { code }`. The
emailed link accepts in one click for a signed-in account with that email.
**Admin** Projects home: "Invitations for you" (accept/decline, or verify
your email to see them) and "Your organizations" (every workspace, with its
role, one click to switch). **Done when** a user invited to B sees and
accepts it in the app, then has both organizations listed and switchable.

## WO-25 — Landing page, dashboard address, token key (M) — done
Tenant `/` is a public landing page (`admin/src/app/_landing`); the dashboard
moved to `/dashboard`; `HOME` in panel.ts for every home link/redirect. The
tenant build always keeps its token under `MINT_TENANT_TOKEN`
(constants.tsx) so both panels run side by side. Admin `a9c533a`.

## WO-26 — Files section, drawer forms (S) — done
`tenantNav`: *Files → Media library* for anyone granted `view-image`;
`useModalLayout` is always `drawer` in the tenant panel, Settings hides Form
layout. Admin `3e77f6f`, backend `212b69f9`.

## WO-27 — Project-specific model names (M) — done
`ensureTenantIndexes()` at boot; `scopedModel()` in import links, MCP
query_records, stats labels, record view; name and address numbered apart
(`Customer` stays Customer at `/customers2`); `describe_platform` tells a
project's AI names are its own. Backend `a90d18ac`, admin `cf8227f`.

## WO-28 — Project addresses (L) — done
D18. `src/proxy.ts` rewrites `/<publicSlug>/<page>`; project from the URL
per tab; `/p/:project` takes slug or id; `mint_project` cookie for links
without a project. Admin `7129e60`, backend `6e5a95be`.

## WO-29 — Project-aware API cache (S) — done
`mainApi.serializeQueryArgs` prefixes the tab's project, so a client-side
move between a project and the organization never shows the other's cached
data (the sidebar kept project sections on /projects).

## WO-30 — MCP dashboard tools (S) — done
`get_dashboard`, `update_dashboard` (mode replace|append; `normalizeWidget`
plus a check that every route and field exists) in
`library/controllers/mcp/mcp.router.ts`; smoke in `mcp.mjs`.

## WO-31 — Per-record access in projects (M) — done
D19. A model's *Restrict access to each record* now works in projects:
owner/privacy/access reference `TenantUser`; `recordAccessMiddleware` mounted
for tenant models; `/p/:project/access-users` and the Owner filter list the
members who can open the project (`projectPeople()`); no notifications in
projects; the public API only reaches `privacy: 'public'` records and what a
site creates is public. Smoke in `access.mjs`.

## WO-32 — Public API reference + tester (M) — done
`admin/src/app/public-api/_components/` — `api.ts` (endpoints, examples from
`GET /public/api/<slug>/`), `ApiReference.tsx` (every endpoint: query, body
fields, example response, Try), `ApiTester.tsx` (method, path, customer token
kept from a sign-in, JSON body, status/time/response, Copy as fetch).
Guide sections `reference`, `tester` in `/user-docs/public-api`.

## WO-33 — A website built by an AI through the MCP (L) — done
**Built:** `library/controllers/mcp/website.tools.ts` (describe_website,
get_site, update_site_settings, upsert_page, upload_media, create_records,
set_public_api, site_snippets), `mcp/records.helpers.ts`; `ToolDef.only`
hides website tools outside website projects (project-only for
set_public_api); build_feature steps take `publicApi`. Smoke:
`website-mcp.mjs` (30 checks). Guide: /user-docs/websites#ai-site, tools in
connect-ai. upload_media's real upload is opt-in in the smoke
(`SMOKE_UPLOAD=1`, writes to the S3 bucket). See CHANGELOG.

**The user's words:** "user creates website via Claude Code, deploys and
instantly gets an admin panel." With our MCP connected while an AI (Claude
Code or any other) builds a website, everything the site shows — contents,
SEO, favicon, images, analytics — must end up in the project and be managed
from the panel afterwards. Long separate lists the content model doesn't
cover (products, projects, clients…) become their own models, linked. "All in
one solution."

**Builds on** WO-18 (website kit: `SiteSettings`, `WebPage`, `PageSeo`,
`WebContent`; site API `/site`, `/pages`, `/pages/by-path`, `/contents`),
WO-19 (`track.js` analytics), WO-11 (public API per model), WO-10/30 (MCP).

**MCP work** (`library/controllers/mcp/mcp.router.ts`, tenant
`routes-tenant/mcp.router.ts`; website projects only, `build` scope, upserts so
a rebuild updates instead of duplicating):
- `describe_website` — the kit, the site API contract, and a code recipe for
  the site (fetch `/site` and `/pages/by-path` at build/request time, render
  `contents` in order, SEO into `<head>`, favicon/logo from settings,
  `track.js` on every page, lists from the model's public API) — so the AI
  writes a site that reads from us, not hard-coded text.
- `get_site` / `update_site_settings` — name, logo, favicon, colours, font,
  contact, socials, default SEO, domains (domains drive analytics).
- `upsert_page` — by path: name, status, menu, template, its SEO, and its
  content blocks in order (create/update `WebContent`, link them).
- `upload_media` — from a URL (or base64) into the project's media library,
  returning the hosted URL to use in settings/contents/records.
- Lists → models: reuse `plan_feature`/`build_feature` with `publicApi`
  (read actions on) settable per step; plus a write tool to add records
  (`create_records`, validated like the create form, `data`/`build` scope) —
  today the MCP's record tool is read-only (`query_records`).
- `site_snippets` — `track.js` / widget snippets and the API base for the
  site's env.

**Admin**: the website workspace shows what the AI seeded (pages with SEO and
contents, settings with favicon/logo) — check the existing kit pages cover it.
**User guide**: a "Build your site with AI" section (connect-ai + websites).
**Done when** an MCP client, in one session, turns a 2-page site into a
seeded website project: `/site` and `/pages/by-path` return everything the
site renders (settings, favicon, SEO, ordered contents, list models through
the public API), track.js is in place, and editing a content in the panel
changes the deployed site with no code change. Add a smoke suite
(`website-mcp.mjs`) to `run-all.sh`.

## WO-34 — Website workspace (L) — done
**The user's words:** "should have website analytics page, page to set up
google tags, pixel, headers — not tables, a full page like the analytics page
… website dashboard must have analytics, headers manipulation and every other
configuration a website must have."
- Bugs found with it (fixed, uncommitted): `middleware/filter.middleware.ts` —
  a bare `?page=1` was read as the kit's `page` reference field (Cast to
  ObjectId on /web-contents, /seo); admin `src/proxy.ts` — bare `/dashboard`
  followed the last-project cookie, so Home opened another project's
  dashboard; now always the organization home.
- Site configuration on `TenantProject.site` (code schema, not a kit model):
  tracking (GA4, GTM, Meta Pixel, TikTok, LinkedIn, Clarity, Hotjar, MINT
  analytics on/off), code (head, body start, body end), SEO (indexing,
  robots.txt, sitemap, Google/Bing verification), redirects, response headers.
  Tenant API GET/PUT `/site-config`; site API `/site` returns it, plus
  `/site/robots.txt`, `/site/sitemap.xml`; track.js injects the tags so they
  change from the panel without a deploy.
- Admin: `/site-setup` full page (General = the Site settings record, Tracking,
  Code, SEO & indexing, Redirects & headers, Domains); website overview on the
  project dashboard (analytics tiles, setup checklist, pages); sidebar "Site".
- MCP: update_site_settings takes `config`; describe_website covers it.
- Built as above: backend `library/functions/siteConfig.function.ts`,
  `routes-tenant/site.router.ts` (site-config, site-overview), public router
  (/site config, /site/tags, /site/robots.txt, /site/sitemap.xml), track.js
  tag injection (`data-no-tags` opts out), tenantNav "Site" section (Site
  setup, Analytics). Admin `app/site-setup`, `tenant/WebsiteOverview.tsx` on
  the website dashboard, guide sections in /user-docs/websites. Smoke: 13
  checks in website-mcp.mjs.

## WO-35 — New-project wizard (M) — done
After creating a project: an app gets "build your first model" (the model
wizard or Connect AI); a website gets name, logo, favicon (and colours) into
its Site settings, then its first page. Skippable; shown once.
**Built:** admin `app/get-started` (app: starter templates + model wizard +
Connect AI; website: brand → home page with hero block and SEO → domain and
GA4 → done); ProjectsBoard opens a new project there; empty dashboard links
it. Backend `library/functions/starterTemplates.function.ts` (4 starters,
AI-plan shape) + `GET/POST /builder/starters[/:key]`. Smoke in models.mjs.

## WO-36 — History in every project (M) — done
Who created, changed, archived or deleted what, in each project (the admin
panel's history, scoped); a History page per project and on each record.
**Built:** `routes-tenant/history.router.ts` at /p/:id/history (list with
model/action/user/date/search filters, /facets, /g/document/:id), view-history
(Records: View). recordHistory stores the plain model name (displayModelName);
older entries are cleaned when read. `recordProjectEvent` logs model
create/change/delete, feature/template builds (features.service), public API
switches, site setup saves. Admin `app/activity` (the super admin owns /history),
sidebar Activity → History. Smoke: activity.mjs.

## WO-37 — Notifications for tenant users (M) — done
A bell for every user: invitations, records shared with them (D19 access),
mentions/assignments, project events; per project and organization; read state.
**Built:** `TenantNotification` (one person's list across organizations, a
year's TTL), `tenantNotify.function.ts` (notifyTenant, projectAudience,
projectHrefFor, later), `/tenant/api/notifications` (same shape as the admin's:
list/count/read/read-all/delete). Sent for: invitation to an existing
account, invitee joined (to the inviter), role/projects changed, record shared
(the D19 access plugin now runs in projects), a record created through the
public API and a customer sign-up (to everyone who can see it). Admin: the
bell and /notifications in the tenant panel ('notifications' left
ADMIN_ONLY_PAGES; ACCOUNT_PATH has it). Not yet: mentions/assignments.

## WO-38 — Website settings record (L) — done
**The user's words:** "the site settings basic seo, gtag, etc are being saved
under a table, but the table should not be there. should be like the analytics
tab of ags admin … a model regarding websiteSettings … every tag saved, site
logo, name, settings … with the project id … google analytics id, gtag,
facebook twitter, etc tracking. server side tracking etc. head scripts."
- **Model** `library/models/tenancy/websiteSettings.model.ts`
  (`websitesettings`, `tenantScoped`, unique `{organization, project}`):
  identity, contact, social, seo, tracking (GA4, GTM, Google Ads, Meta,
  TikTok, LinkedIn, Pinterest, X, Snap, Clarity, Hotjar, MINT analytics),
  serverSide (Meta CAPI, GA4 Measurement Protocol), `secrets`
  (`select:false`; the panel only sees tokenSet/secretSet, never the site API
  or MCP), named `headTags` (head / body start / body end, on/off),
  redirects, headers, last `check`.
- **One read/write path** `siteConfig.function.ts`: `loadSite` (created on
  first read, copying the old kit "Site settings" record and
  `TenantProject.site` — both now legacy, left in place), `saveSite`,
  `publicSettings` (same flat shape `/site` served before, so sites keep
  working), `siteTags`, robots/sitemap, 60s cache cleared on save.
- **Server-side** `serverTracking.function.ts`: Meta CAPI PageView (deduped
  with the pixel by eventID from track.js), Lead (public creates),
  CompleteRegistration (customer sign-up); GA4 MP generate_lead / sign_up.
  Visitor matching: IP, UA, `x-mint-visitor`/`x-mint-fbp`/`x-mint-fbc`
  (`MintAnalytics.headers()`), hashed email/phone.
- **Check the site** `siteCheck.function.ts` (POST /site-config/check): fetches
  the live home page via the MCP's `fetchable` SSRF guard; per tag on/missing,
  IDs the page hard-codes, GTM+GA4 double counting, Meta token debug.
- Website kit is now 3 models (Pages, SEO, Contents). Existing projects keep
  their old table until removed: Site setup → General shows a notice with
  "Remove the table" (deletes the ModelDefinition; records stay in Mongo).
- Admin `/site-setup` rewritten as tabs of cards that save on their own
  (`_components/`: General, Contact & social, SEO, Tracking, Server-side,
  Code, Redirects & headers, Domains, Check the site); get-started and the
  website overview use it; guides in /user-docs/websites.
- Verified: all 14 smoke suites (website.mjs: kit 3 models, legacy import;
  website-mcp.mjs: WO-38 checks); headless UI — every tab, Code dialog saves a
  tag, legacy notice + Remove the table on a project with the old table.
- Not yet: TikTok Events API server-side; sites must add
  `MintAnalytics.headers()` to their form requests for lead matching.

## WO-39 — Password fields, searchable dropdowns, code prefix (M) — done
**The user's words:** "on the model builder a password type needs to be set
… the dropdown needs to be searchable. Also when i enable the code the
prefix is not being taken into consideration model codes are 0001 0002".
Then (2026-10-04): "do not need a secret encryption key, just hide the
key/credential on frontend for now, click to reveal."
- **Password kind** (backend `FIELD_KINDS`, admin `modelKinds.ts`): stored and
  returned as text (`{ type: String, secret: true }`); settings type /
  tableType / viewType `password`, so the form, table and detail page show
  dots with show and copy (existing `SecretValue`, `VPassword`). `secret`
  keeps the value out of history (`secretFields.function.ts` `secretPaths`
  → `diffFields`, passed by the live `controllers/common/updateDocument`).
  Secret-named keys (password, token, pin…) only with this kind; not
  unique, indexed, searchable, defaulted or inside sections. AI/feature
  prompts know it. **Hidden on screen only** — anyone who can read the
  record (panel, export, API, MCP) gets the value.
- First built with encryption (`SECRET_ENCRYPTION_KEY`) and a reveal endpoint
  that asked for the person's own password (`835b64b` / `27a9d495`); removed
  on the user's call — bring it back from git history if wanted later.
- **Dropdown** (`cl/Dropdown.tsx`): `searchable` (default on over 10 items) —
  search box at the top, arrows/Enter handled by the box, trigger label from
  the full list.
- **Code prefix:** the API always honoured it; the empty Prefix box showed a
  grey "INV" placeholder people read as set. Switching codes on now fills a
  prefix from the title (`suggestPrefix`), placeholder "None".
- Docs: /docs/builder#models-password, /user-docs/models#models-password.
- Verified: smoke `secrets.mjs` + all suites; headless UI — kind search and
  keyboard pick, table dots → Show → value.
- Seen, not from this: "uncontrolled to controlled input" console error on
  every tenant edit form (Tickets too).

## WO-40 — Public API lists: filters like the admin's, and their docs (M) — done
**The user's words (2026-10-04):** "on api reference filters needs to be
mentioned, so that users while using the public api can filter the items,
pagination etc every documentation should be top notch" — then "public
endpoints should have filters like the admin endpoints have", and "any
changes made should be listed" in these agent docs.
- **Backend** `routes-public/public.router.ts` ("lists: filters, search,
  sort"): `GET /:route` takes the admin lists' syntax
  (`middleware/filter.middleware.ts`): `<field>=<value>`, repeated name = any
  of, `<field>_<op>=<value>` with `ne in nin gt gte lt lte btwn` plus
  `contains` (text, any case, regex-escaped) and `all` (list fields); dates
  take a day (whole day, UTC), a moment, or `today|week|month|year|days_N|
  months_N`; `createdAt`/`updatedAt` filter on every model; `search=` over
  text/email/textarea/select/tags; `sort=-a,b` (≤3 keys, `_id` tie-break so
  pages never overlap); `fields=` picks keys (+`_id`). Operators allowed per
  kind (`OPS`); field keys may contain `_` (whole key tried first). Unknown
  names ignored; unreadable values / wrong operators / `a[b]=` objects → 400
  with the reason. Before: exact match only, a bad reference id silently
  dropped the filter.
- **Archived records** (`archivedAt`) never reach the public API — list, get,
  update, delete (`owned()`), as in the admin lists.
- `GET /` now sends, per model with List on, `filters` ({key, kind, ops}),
  `search` and `sort` keys (`listCapabilities`) — the reference reads them.
- **Admin** Public API page reference (`public-api/_components/ApiReference.tsx`,
  `api.ts`): a "Lists: paging, sorting and filters" block (parameters,
  operators, date values) above the models; each list endpoint shows its
  sortable/searchable fields, a Filters table (every `key_op` per field, with
  allowed values) and example requests built from its fields with **Try**.
- **User guide** `/user-docs/public-api`: new sections Listing and paging
  (`#list`), Sorting, Filters (`#filters`), Filters by kind of field, Filtering
  by date, Search, Choosing fields, Recipes; errors + troubleshooting rows;
  `guides.ts` topics; `GuideLink` anchors `filters|paging|sorting`.
- **MCP** (`mcp/website.tools.ts`): the site API part of `describe_website`
  and `set_public_api`'s answer give the AI the full query syntax.
- **Smoke:** new `tenancy-smoke/public-filters.mjs` (in `run-all.sh`); all
  scripts take `SMOKE_ROOT` / `SMOKE_MONGO`; launch configs
  `backend-scratch`, `tenant-scratch`.
- Keep in step when changing list behaviour: the router's `OPS`/`RESERVED`,
  admin `api.ts` (`LIST_PARAMS`, `FILTER_OPS`, `FALLBACK_OPS`), the user
  guide sections, the MCP text.

## WO-42 — Public API read-only fields (M) — done
**The user's words (2026-10-05):** the public API "lets a signed-in customer
create records on owner-only endpoints … a customer can set fields that only
the business should control — e.g. an order's `status: "paid"`,
`paymentReference`, `trackingUrl`, or a booking's `status: "confirmed"`. Add
field-level write control for the public API." Decision D20.
- **Backend:** `ModelDefinition.publicApi.readOnlyFields: [String]`;
  `PUBLIC_API` (models.controller) takes `readOnlyFields`;
  `readOnlyProblem(fields, keys, actions)` (unknown key; required with no
  default while create is on) and `mergedPublicApi(value, before)` (keeps
  note and read-only list when left out) — used by `updatePublicApi` and the
  MCP's `setPublicApi`. Router `bodyOf` drops read-only keys on create and
  update (dropped, not refused); `GET /` marks read-only and formula fields
  `readOnly: true`. MCP `set_public_api` and `build_feature`'s `publicApi`
  take `readOnlyFields`.
- **Templates:** blueprint `endpoints[].readOnly: [keys]` (normalizer
  de-duplicates), validate.ts errors via `readOnlyProblem` on the planned
  model's fields + a warning when the endpoint can't create/update,
  `applyTemplate` passes it to `setPublicApi`, `capture.ts` (save a project
  as a template) keeps it, Templates MCP format text and `set_endpoints`.
- **Admin:** shared `public-api/_components/ReadOnlyFields.tsx` (field
  checkboxes, shown when Create or Update is on; formulas not offered) on the
  tenant Public API page and the studio's Public API tab; a refused save snaps
  back to what's saved. API reference: body tables list only sendable fields
  and name the read-only ones; `api.ts` `sendable` skips them in example
  bodies. Guides: `/user-docs/public-api#read-only` (+ writing, address,
  troubleshooting, `guides.ts` topic), `/docs/templates#endpoints`.
- **Smoke:** `public.mjs` (unknown key / required-no-default refused, kept
  when left out, customer create with `status: "paid"` gets `pending`, update
  ignores it, the business sets it in the panel and the customer can't undo
  it, `GET /` marks it); `templates-preview.mjs` (template errors, a built
  preview's model has the list, a customer's `paid` order is `pending`).

## WO-43 — One collection per project (L) — done (2026-10-06; production migration pending the user's yes)
**The user's words (2026-10-05):** "if i need to have unlimited collection?
… atlas seem to have cap" → chose "One collection per project: all of a
project's models in one collection, with a `_model` field. Collections then
grow with projects only." Decision D21 (README) — why this and not shared
collections for every tenant is recorded there. Then: "only databases from
projects will be on one collection, anything built on the super admin panel
will be a single collection. and the previous data on superadmin models must
remain unchanged."

**Scope — projects only. The super admin is untouched:**
- Models built in the super-admin panel (no scope, `organization: null`)
  keep **one collection per model**, compiled exactly as today
  (`mongoose.model(name, schema, collectionName)`, `Model.syncIndexes()`),
  with no `_model` field.
- **No super-admin document, collection, index or ModelDefinition is
  changed** — not by the code change, not by the migration. Every new code
  path branches on the scope (`currentScope()?.project`); the platform branch
  is the existing code, unchanged.
- The migration script selects tenant ModelDefinitions only
  (`organization` and `project` set, `collectionName` matching
  `^t_<projectId>_`) and refuses to run on anything else.
- Code models (the platform's own `lib/`/`library/` models) are not touched
  either.

**Why.** Today each tenant model is its own collection
(`t_<projectId>_<route>`, D6) with 2–4 indexes, so the cluster's count is
projects × models. Atlas Free/Flex refuse more than 500 collections (the old
shared cluster hit it — see the Handoff); dedicated tiers recommend at most
5,000 (M10) / 10,000 (M20, M30) / 100,000 (M40+) collections **and indexes**
combined — past that, checkpoints slow, memory per open file grows and
failovers take longer. 100 projects × 10 models is already ~1,000 collections
and ~3,000 indexes. After this WO: ~1 collection and ~6–10 indexes per
project.

**Design**
1. **Storage.** A tenant project's built models all use collection
   `t_<projectId>`. Each record carries `_model` = the model's `name`
   (`Booking`; fixed at creation, unique in the project). Super-admin
   (platform) built models are unchanged: one collection each (Scope above).
2. **Mongoose discriminators** (`dynamicModels.function.ts`, `compile`): per
   project a base model `T<projectId>__Records` on `t_<projectId>` —
   empty schema, `{ discriminatorKey: '_model', timestamps: true,
   versionKey: false, autoIndex: false }`, made once per scope
   (`reg()`). Each model compiles as
   `Base.discriminator(internalModelName(name), buildSchema(def), { value: def.name, overwriteModels: true })`
   instead of `mongoose.model(name, schema, def.collectionName)`. Mongoose
   then sets `_model` on save/insertMany and adds `{ _model }` to every find,
   count, update, delete, `findById`, populate and **aggregate** (a `$match`
   is prepended) — so defineRoutes, filters, search, bulk actions, merge,
   dashboard stats, history and the public API work unchanged. Unloading a
   scope (`deleteModel` at ~1031/1163) removes the discriminators and the base.
   `_model` is reserved: no field key may be `_model` (add to the builder's
   reserved keys).
3. **Index manager** (new `library/functions/projectIndexes.function.ts`),
   replacing `Model.syncIndexes()` for tenant models only — super-admin
   models keep `syncIndexes()` on their own collection — **syncIndexes on a
   shared collection drops every other model's indexes**:
   - shared, one per collection: `p_model_createdAt` `{_model:1, createdAt:-1}`;
     `p_model_code` `{_model:1, code:1}` unique, partial `{code: {$exists: true}}`;
     `p_model_customer` `{_model:1, _customer:1}` partial on `_customer`;
     `p_model_addedBy` `{_model:1, addedBy:1}`; `p_model_access` `{_model:1, access:1}`
     (the last three partial on the field existing);
   - per model, named `m_<name>_<field>`: a unique field →
     `{_model:1, <field>:1}` unique, partial `{_model: <name>}` (+ `<field>:
     {$exists: true}` when not required — today's `sparse`); an indexed
     field → the same without unique.
   - `syncProjectIndexes(def)` lists the collection's indexes, creates the
     model's missing ones, drops only `m_<name>_*` it no longer wants, never
     touches other names. Duplicate-key failures come back as warnings, as
     `syncIndexes` does today (models.controller `syncIndexes`, ~552).
     Deleting a model drops its `m_<name>_*` indexes.
4. **Direct collection calls** — Mongoose's `_model` filter only applies
   through the model. In a project, each of these must add
   `{ _model: def.name }` (or go through the model); for a super-admin model
   they keep today's behaviour (whole collection, `dropCollection` on delete
   with data):
   - `models.controller.ts` ~925 (privacy backfill when access turns on) and
     ~941 (formula recalculation `updateMany({}, pipeline)`);
   - ~1006 delete-with-data: `dropCollection` → `Model.deleteMany({})`, then
     its indexes; drop the collection only if it's now empty and no other
     model of the project uses it;
   - ~597 `estimatedDocumentCount()` (ignores filters) → `countDocuments()`;
   - `bulkActions.controller.ts` ~97 undo restore `collection.insertMany` —
     the stored raw docs must keep `_model` (check DeletedRecord keeps it;
     set it if missing); ~316 merge reference counts `collection.countDocuments`
     → add `_model` of the counted model;
   - grep again for `.collection.`, `connection.collection(`,
     `dropCollection`, `estimatedDocumentCount`, `bulkWrite`, `syncIndexes`
     before closing — nothing new may bypass the model.
5. **Naming.** `checkAvailability` (tenant branch): `collectionOf(route)`
   returns `t_<projectId>` for every route and the "collection already holds
   data" check is skipped in a project (it would mark every route taken once
   the collection exists); it also stops listing all collections per call
   for tenants. The platform branch of `checkAvailability` stays as it is
   (its own collection per model, the "already holds data" check included).
   `ModelDefinition.collectionName` is `unique: true` today — every model of
   a project now shares one value: keep it unique for the platform
   (partial `{organization: null}`) via `ensureTenantIndexes`' PLAN (create
   the partial unique index first, then drop `collectionName_1`), so two
   super-admin models can still never share a collection.
6. **Project lifecycle.** `removeProjectContents` drops `t_<projectId>` and
   any leftover `t_<projectId>_*`; template previews (`templateSandbox`)
   go through it. The preview guard's `collectionsInUse` keeps working (fewer
   collections).

**Migration** — `scripts/migrateProjectCollections.js`, dry run by default:
- `--apply`, per project (or `--project <id>`): for each tenant
  ModelDefinition whose `collectionName` ≠ `t_<projectId>`, copy its
  collection into `t_<projectId>` in batches (`insertMany`, `ordered: false`,
  `_model` set, **`_id` kept**; a re-run skips ids already copied), compare
  counts per model, then set `collectionName` and bump `version` so every
  process recompiles; build the project's indexes; report per model.
- `--drop-old`: drop each old collection only when its count equals its
  `_model` count in the new one. Kept until then — a failed run leaves the
  project working on its old collections.
- Run in a quiet window (writes to an old collection after its copy would
  be missed; the script re-copies anything with `updatedAt` after the copy
  started, but stop the app for production). Production is on its own
  cluster since 2026-10-05 (262 collections, Handoff) — dry-run there first
  and record the counts in the CHANGELOG.
- Backup first (`mongodump` of the database), as for the cluster move.

**Tests** — new `tenancy-smoke/collections.mjs` (in `run-all.sh`):
- two models in one project with the same field key (`email`, unique on
  both): the same email in each model is allowed; twice in one model is
  refused; lists, counts, `GET /:id` across models 404, filters, search,
  sort, `fields` and dashboard stats never show the other model's records;
- bulk archive / delete / undo / merge and import touch one model only;
  formula recalculation and access turned on change only that model;
  deleting a model with its data leaves the other's records and indexes;
  adding/removing a unique field creates/drops only `m_<name>_<field>`;
- public API (owner-only, read-only fields) unchanged;
- the project has exactly one data collection; deleting the project or a
  template preview drops it;
- **super admin unchanged:** before and after the change and the migration,
  each super-admin built model still has its own collection with the same
  name, document count, document contents (hash of a sorted export) and
  indexes, and no `_model` field; a model built in the super-admin panel
  after the change gets its own collection; its unique fields, delete with
  data and formula recalculation behave as before; the migration's dry run
  lists no super-admin model; the `admin.mjs`/`models.mjs` platform checks
  pass;
- migration: build a project the old way (collections `t_<pid>_<route>`
  made directly in the scratch DB), run the script (dry run, `--apply`,
  re-run, `--drop-old`), then the checks above on it; links between records
  and history still resolve.
- All suites pass (`run-all.sh`) — models, public, public-filters, access,
  activity, templates-preview, webhooks cover the rest.

**Built (2026-10-06)** as designed above, with these differences — read them
before touching the code:
- **Both layouts work.** A project model is a discriminator on `t_<projectId>`
  only when its `collectionName` is `t_<projectId>` (`inProjectCollection`);
  one created before WO-43 keeps its own collection, indexes and
  `syncIndexes` until the script moves it. So the code ships first and the
  migration runs after — never the other way (the old code would read a
  shared collection unfiltered); the script refuses while
  `collectionName_1` still exists.
- **Names, not routes, are kept by kept records.** A model deleted without its
  data leaves records with its `_model`; `checkAvailability` counts those
  names as taken (`distinct('_model')` on `t_<projectId>`), so a new model
  never inherits them. Routes no longer meet collections in a project.
- **The migration upserts** (`replaceOne` by `_id` + `_model`, upsert) rather
  than `insertMany`, so a re-run also refreshes changed records and removes
  ones deleted from the old collection since. `--drop-old` drops an old
  collection when **every `_id` in it** is in the new one (not equal counts —
  records added after the move are fine).
- `projectIndexes.function.ts` also gives a section's unique/indexed
  sub-field its own `m_<Name>_<section>.<field>`; a unique field's index is
  partial on `_model` (+ `$exists` when not required).
- Other places touched: `routeRegistry.listModelFields` (no `_model` filter),
  MCP save errors (no `_model` in the duplicate message), the template
  preview room check (one collection per project), the admin panel's linked
  record card and merge compare (skip `_model`), `RESERVED_KEYS` (both repos).
- `_model` is in admin/tenant API responses (lists, records); the public API
  never returns it.

**Done when** new projects get one collection; super-admin models and their
data are byte-for-byte as before (checked as above); the migration has run on
the scratch DB and (on the user's yes) production; all smoke suites pass;
README D21 is marked done and this Handoff, CHANGELOG and DEPLOY.md
(migration step) are updated. Size L (~1–2 days).

## WO-45 — Tenant panel in its own repo (M) — done

The user (2026-10-07): "we'll separate the tenant panel from the superadmin. push the tenant pages to
https://github.com/aiasifistiaque/mint-tenant".

- New folder `mint-tenant/` (own git repo, remote `origin` = aiasifistiaque/mint-tenant, branch `main`),
  copied from admin `main` `266cbfd`. Removed every super-admin page folder (`ADMIN_ONLY_PAGES`), `/docs`,
  `/user-docs` (redirected to mint-docs), `[slug]`, `sidebaritems`, `sidebarcategories`, `layouts/test.jsx`.
- `panel.ts`: `PANEL = 'tenant'`, `IS_TENANT_PANEL = true` (no env switch). `NEXT_DIST_DIR` dropped; the
  Turbopack root is the repo's own folder. Dev port 3500 (`npm run dev`, launch config `mint-tenant`).
- `.env.example` lists the env; README has the production env.
- **Still open:** a Vercel project for mint-tenant (ask the user first), then point the tenant domain at it;
  only after that remove the tenant-only code from mint-admin (its `NEXT_PUBLIC_PANEL=tenant` deployment
  is still the live tenant panel). Until then a change to a shared component goes into both repos.

## WO-46 — Tenant panel in the website's look (M) — done

The user: "the tenant ui must be the ui of the marketing website. the ui features must be same. the
components remains same the styling must change". Done at the theme level so every screen follows:

- `src/theme/palettes.ts` — the built-in theme (id `default`, now named MINT) is the website palette;
  `colors.theme.ts` + `index.ts` paint it into the tokens through the role map now in `roles.ts`
  (shared with `applyTheme.ts`), so first paint is right. Other colour themes still work.
- Type: Outfit + JetBrains Mono via next/font (`app/layout.tsx`); h1–h3 uppercase extra-light; weight
  tokens 500→400, 600/700/800→500; field labels and table headers in mono caps.
- `recipes.ts` — pill buttons (ink solid with a violet hover glow; hairline outline), light uppercase
  dialog/drawer titles; radii l1/l2/l3 = 8/12/20px; `radius` constants 16px panels, pill buttons.
- `src/theme/tones.ts` — the website's six tones, `CAPS`, `MONO_CAPS`, `GLYPH`. Sidebar: MINT mark +
  organization name in caps (`SidebarBrand`), section headings in caps with the icon in a tone, the
  current page as a white pill with its section's dot. Project cards: glyph tiles by kind. Charts: tone series.
  Navbar title in caps; footer © MINT.

## WO-47 — Project invitations (M) — done

The user (2026-10-14): "user invitation should be on project basis too, currently in organization basis, but owners or
users with specific permission can invite other users to the project too as member/developer, that project will show up on
their dashboard too, under the new organization's name. and in dropdown of projects must be under the new organization's
section of the project."

- **Roles/permissions** (`tenantPermissions.function.ts`): new system role `developer` (records:* + build + manage-api-keys;
  seeded for new orgs, made on the fly for old ones by GET /org/roles and the People routes — `systemRole`); new key
  `invite-to-projects`. `grants()` no longer reads `create-projects` as "create on a model called projects" (old bug: anyone
  with records:create could create projects) — fixed in the panels' `can.ts` too.
- **Membership** (`organizationMember.model.ts`): `guest` (joined through a project invitation — `memberPermissions` cuts a
  guest to PROJECT_KEYS: records, build, AI keys; no Members page, no new projects) and `projectRoles[{project, role}]`.
  Inside a project (`project.router.ts`) a guest works with that project's role alone; a full member gets it on top of the
  org role (`projectPermissions`). MCP keys and notifications use `permissionsInProject`.
- **Invitations** (`organizationInvitation.model.ts` `project`; helpers moved to `tenantInvitations.function.ts`):
  `/tenant/api/p/:project/people` (`people.router.ts`) — list, invite {email, name, role: member|developer}, resend,
  cancel, PUT/DELETE a person's place in the project. Someone already in the org gets the project at once (no email);
  someone who opens every project is refused. Accepting answers `project` (its address) and the panel opens it. A guest
  removed from their last project leaves the org. Deleting a project cancels its invitations and pulls `projectRoles`.
  Promoting a guest on Members (a role, or all projects) makes them a full member.
- **auth/self**: every organization carries `guest` and `projects` (name, address, kind); the current org's projects carry
  `permissions` when a project role applies (`useWorkspace` uses them).
- **Panels** (mint-tenant and admin, same files): `/project-people` page (sidebar Project → People), dashboard
  `OtherOrgProjects` (other organizations' projects under their names), WorkspaceSwitcher grouped by organization,
  `useOpenAnyProject` (switch org, then open), PanelGuard switches org for a project address in another of your orgs,
  accept pages/Home invitations name the project, Members shows "Project guest" and project invitations.
- Docs: mint-docs organization guide `#project-people`; website changelog.
- Verified: `scripts/tenancy-smoke/project-invites.mjs` (new, in run-all), full run-all; tsc backend, mint-tenant, admin.

## WO-48 — Project details and members (S) — done

The user (2026-10-14): "add more information to project, project members should show up under the project tab in sidebar
settings then members."

- **Sidebar** (`tenantNav.function.ts`): inside a project, the Project section is **Settings**, then **Members**
  (`/project-people`, was "People") — for everyone in the project. Changing them still takes `manage-projects` /
  `invite-to-projects` (or `manage-members`); the pages turn read-only otherwise.
- **Members** (`people.router.ts`): `GET /p/:project/people` is open to anyone who opens the project and answers
  `canManage`; pending invitations and the invite roles only when they manage. Every write keeps the old permission check.
- **Project details** (`GET /tenant/api/projects/:id`): `people` (how many open it), `createdBy {name}`, `updatedAt`,
  `organizationName`, `fromTemplate {name, version, appliedAt}`.
- **Panels** (mint-tenant + admin, same files): Project settings gets an **About this project** panel — kind, address and
  public API address (copy buttons), domains (website), members (link to Members), models (link), media library,
  template, created on/by, last changed. Members page: titled Members, list for everyone, Invite / role / remove and
  pending invitations only with `canManage`. Inviting or removing refreshes the members count.
- Docs: mint-docs `projects#project-settings` (About), `organization#project-people` (Project → Members, read-only list).
- Verified: `project-invites.mjs` (+4 checks: guest sees the list read-only, can't invite, sidebar order, project
  details), `tenant-auth`, `org-1`, `projects`, `business` on a private server (:5031, Mongo :27996); tsc clean.
- Pushed: backend `d84a46a1` (mint v3), mint-tenant `7caf8a1`, admin `c2c6496`, mint-docs `0bc050a`, mint-webpage `e947c87`. Not deployed.

## WO-49 — Comments and @mentions on records (M) — done

The user (2026-10-14): comments and @mentions on a record; "from the settings mentions can be turned on or off. if mention
is on users can mention one another … only the people who has access if private can be mentioned, others can not be
mentioned, must show error. if only me no one can be mentioned".

- **Model** `RecordComment` (tenantScoped; route, record, author + name snapshot, body ≤5000, mentions [{user, name}],
  editedAt). Deleted with the project (`projectLifecycle` SCOPED).
- **API** `routes-tenant/comments.router.ts` at `/p/:project/comments`: GET thread (+ settings, canModerate), GET
  `/mentionable` (mode everyone|private|none, people, blocked), POST, PUT own, DELETE own (Manage projects: anyone's).
  Needs view-<route> and the record in sight (`accessRule` on restricted models; else 404). Built models only.
- **Who can be mentioned:** `projectAudience(view-<route>)` minus yourself; a private record narrows it to its owner +
  `access`; Only me → nobody. Anyone else → 400 naming them ("… this record is private and they don't have access to it");
  Only me → 400 "This record is Only me — …". Mentioned people get a `mention` notification linking to `?tab=comments`;
  an edit notifies only newly added people.
- **Switches** `TenantProject.collaboration {comments, mentions}` (both on unless off; `collaborationOf`), PUT
  /projects/:id `collaboration` (Manage projects). Comments off → 403 on post/edit (old ones stay readable, deletable);
  mentions off → 400 on any mention.
- **Panels** (mint-tenant + admin, same files): record page **Comments** tab with count (tenant panel; hidden when off and
  empty) — `tenant/RecordComments.tsx`: thread, edit/delete, composer with an @ list (allowed people; blocked ones greyed
  with why — picking one or typing their @Name shows the error; Only me / mentions off explained). Project settings
  **Comments and mentions** switches. Notifications page icon for `mention`.
- Docs: mint-docs `projects#project-comments`; website changelog.
- Verified: new smoke `comments.mjs` (32 checks, in run-all) + projects, project-invites, business, activity on a private
  server; screenshots (private record list with a blocked person and its error, Only me, settings); tsc clean both panels.
- Pushed: backend `edb28a62` (mint v3), mint-tenant `775cbc4`, admin `a8f344c`, mint-docs `4376ec8`, mint-webpage `bd5d69e`. Not deployed.

Also 2026-10-14: Project → Members showed no Invite with a backend older than WO-48 (no `canManage`) — the panel now falls
back to the role's keys and shows load errors (mint-tenant `7437f8d`, admin `141d12c`).

## WO-50 — Project roles, invite fix, invitations page, comments per page (M) — done

The user (2026-10-14): "On invite members inside project nothing works it says something went wrong"; Project Settings
and Members "should be hidden for members without management rights"; roles "should be Full Access, Member, Developer"
plus "customized roles … permissions customized for each model, either can create/edit/delete"; "when the notification is
clicked should go to a page to accept or decline the invite"; "Mentions and comment must be model specific … from rules page".

- **Invite bug:** `systemRole` upserts the Developer role (WO-47) for older organizations; an organization that had made
  its own role named "Developer" hit the unique {organization, name} index → E11000 → 500 "Something went wrong" (also on
  the managers' GET /people). Now a clash names it "Developer (standard)" (then "(standard 2)"); `seedOrgRoles` shares it.
- **Full access** — system role `full` (records, build, AI keys, manage-projects, invite-to-projects); PROJECT_INVITE_ROLES
  `full, member, developer`; a guest may now hold manage-projects/invite-to-projects (PROJECT_KEYS). PUT /projects/:id
  checks permissions *in that project* (`requestPermissionsIn`), so Full access there can change its settings.
- **A project's own roles** — `OrganizationRole.project` (index now {organization, project, name}; the old
  `organization_1_name_1` is dropped on connect). Per-model keys `view|create|edit|delete-<route>` (+ media `image`,
  `history` view), kept by `normalizePermissions(…, {models: true})` only for project roles — an org role's pre-WO-21
  per-model keys stay ignored; org role create/update strips them. `projectPermissions` adds them. API on
  `/p/:project/people`: GET returns roles (standard + own, with permissions) and `models`; POST/PUT/DELETE `/roles[/:id]`
  (unknown keys dropped; add/edit/delete adds view; nothing → 400 `on: permissions`; a standard or same-project name →
  400 `on: name`; delete refused while someone has it in a project or an invitation gives it; a guest's org-level `role`
  pointing at it moves to Member). Invites and role changes take a standard name or the project's role id. Org Roles,
  org role checks and template roles look at `project: null` only.
- **Hidden:** sidebar Project → Settings needs manage-projects; Members needs invite-to-projects/manage-members. The pages
  say "For people who manage this project" to anyone else. GET /people stays open (automations' people list).
- **Invitations page** — `/invitations` (tenant-only page): every invitation for your verified email, Accept / Decline;
  `?id=` puts that one first, marked. Invitation notifications (project and organization) link to `/invitations?id=<id>`.
- **Comments per page** — the switches moved from Project settings to each page's Fields & rules tab (`CommentsPanel`),
  kept in its RouteConfig as `route.comments` / `route.mentions` (on unless off; mentions need comments), effective once
  published. `comments.router` reads them per target (`switchesOf`); messages point at the page. `TenantProject.collaboration`
  is no longer read.
- **Panels** (mint-tenant + admin, same files): Members — role dropdowns from the server's list, a **Roles** panel
  (standard roles, own roles with what they allow, edit/delete), `RoleDialog` (models × View/Add/Edit/Delete, column
  toggles, errors under their input); Settings guard; `/invitations`; CommentsPanel on Fields & rules; GuideLink
  `project-roles`.
- Docs: mint-docs `organization#project-people`, `#project-roles`, `#invited`, `#roles`; `projects#project-settings`,
  `#project-comments`.
- Verified: smoke project-invites (+23 checks: Full access sidebar/settings, project roles, per-model access 403/200, delete
  rules, the "Developer" clash), comments (per-page switches via draft + publish), access, automations, org-1 on a private
  server; screenshots (Members + Roles, role dialog, Invitations page, a custom-role guest's sidebar, Fields & rules panel).
- Gap: table buttons (New / Edit / Delete) aren't hidden by per-model keys in the panel — the server refuses them.
- **Follow-up (same day): an invitation's own page**, like GitHub's — the user: clicking the notification "does not lead
  to the accept page, must have a separate accept/decline page". `/invitations/<id>` (panel) over GET
  `/tenant/api/invitations/for-me/:id` (`state` open|accepted|declined|cancelled|expired|joined, role + description,
  where it leads; another email's → 404; unverified → `verified: false`). Notifications link `/invitations/<id>`; older
  ones (href `/dashboard`) open `/invitations` (`notificationHref`); `/invitations?id=` redirects. Declining sets
  `declinedAt` and tells the inviter (link to the project's Members / org Members). Smoke project-invites +8 checks.

## WO-51 — The tenant panel as an installable app (S) — done

The user (2026-10-14): "we want the app/ tenant panel to be a pwa. so that users can install on their phone and have the
full experience"; "install button should be under the user dropdown".

- **mint-tenant only** (admin's `NEXT_PUBLIC_PANEL=tenant` build is not touched — port it there if the tenant panel must
  install before mint-tenant is deployed). The panel was already laid out for phones (menu drawer under 800px).
- `src/app/manifest.ts` → `/manifest.webmanifest`: MINT, `start_url` `/dashboard`, standalone, `#fbfbfd`, icons
  `public/icons/{icon,maskable}-{192,512}.png` (rendered from `app/icon.svg`; maskable = full-bleed gradient, M in the
  safe zone), shortcuts Projects / Notifications. `layout.tsx` metadata: `appleWebApp` (title MINT, status bar default),
  `applicationName`; `app/apple-icon.png` (180) was already there.
- `public/sw.js`: page loads only — network (navigation preload), `/offline.html` when the network fails. Caches nothing
  else on purpose (no stale deploys, no records in a cache). Bump `VERSION` when offline.html changes; keep offline.html
  self-contained (inline logo). `next.config.mjs` serves `/sw.js` with `Cache-Control: no-cache`.
- `tenant/pwaBoot.ts`: a beforeInteractive script — keeps `beforeinstallprompt` on `window.__mintInstall` (mini-bar held
  back), clears it on `appinstalled`, registers the worker in production builds only. `tenant/installApp.ts`:
  `useInstallApp()` (`installed` = display-mode standalone, `canPrompt`), `promptInstall()`, `installPlatform()`.
- Account menu (`SelfMenu`, tenant panel only, hidden once running installed): **Install app** — on a phone with a prompt,
  straight to it; otherwise `tenant/InstallAppDialog` — the prompt button or this browser's steps (iPhone/iPad Share →
  Add to Home Screen, Android menu, Safari on Mac File → Add to Dock, Chrome/Edge address-bar icon, Firefox desktop
  can't), and on a computer a QR code for `/dashboard` on the phone. GuideLink `install-app` → `account#install-app`.
- Docs: mint-docs `account#install-app` ("The MINT app"); website changelog + admin panel feature "The MINT app".
- Verified: `next build` + `next start`, headless Chrome 155 (390px, mobile): manifest no errors, **no installability
  errors**, worker active and controlling, `beforeinstallprompt` caught, offline navigation → offline page (light + dark).
  Browser pane, signed in as a made-up tenant user on a scratch backend: menu item + dialog at 1280px (steps + QR) and
  375px (Android steps, no QR). Not checked on a real iPhone.
- Not done (ask first): push notifications (Web Push needs VAPID keys, subscriptions on the backend, and on iPhone only
  works for installed apps).

## WO-53 — Replies in comments (S) — done

The user (2026-10-14): "on comments and mmentions, we need to be able to reply to comment, like in facebook. so that it
becomes a thread. Also any links posted in comments must be opened in a new tab when clicked."

- `RecordComment.parent` (ObjectId, null = top-level; partial index on it). One level, like Facebook: POST `/comments`
  takes `parent`; the parent must be on the same route + record (404 `parent_gone` otherwise), and a reply to a reply is
  stored under that reply's top-level comment. GET returns the flat list with `parent`; the panel groups it.
- Notifications: type `reply` — the top comment's writer ("replied to your comment on …") and everyone who replied before
  ("replied to a comment on …"), minus the writer and the people the reply @mentions (they get the `mention`), and only
  those who can still see the record (the `mentionable` audience). Every comment notification's href is now
  `…?tab=comments&comment=<id>`.
- DELETE of a top-level comment deletes its replies ("Comment and N replies deleted").
- Panel (`tenant/RecordComments.tsx`, same file in mint-tenant and admin): `Thread` = the comment + replies indented
  (a left rule on phones), the last 2 showing behind "View N earlier replies"; **Reply** under each comment opens a
  2-row composer at the thread's end ("Reply to <name>…"), pre-filled `@Name ` when answering someone else's reply who
  can be mentioned. `?comment=<id>` opens that thread, scrolls to the comment and lights it up. `Linked` turns
  `https?://…` / `www.…` into `<a target=_blank rel="noopener noreferrer nofollow">` (sentence punctuation trimmed off);
  its colour uses `&[href]` because the panel's global `a:not(.chakra-button) { color: inherit }` outranks a class.
  Notifications page: `reply` icon.
- Docs: mint-docs `projects#comment-replies` (in Comments and @mentions); website changelog "Replies in comments".
- Verified: `scripts/tenancy-smoke/comments.mjs` (47 checks, 13 new for replies) on a private backend; headless Chrome on
  mint-tenant (1280 + 390): threads, links, reply box, deep link to a hidden reply, a reply sent through the UI.

## WO-54 — Records in the navbar search (M) — done

The user (2026-10-16): "In model settings or model config, we can define if the items of the model should show on search.
If yes, then the fields which are searchable must show on search from the navbar search option. By default it will be what
it is. When searched it should show the names or primary key and which model it is from — of course only if the user
searching has access to it."

- Before: the navbar search (`menu/SearchMenu.tsx`, ⌘K / Alt+K) only filtered the sidebar's pages, in the browser — no
  backend call. That stays, first in the list.
- Setting: the page config, `route.search = { enabled, fields? }` — off unless `enabled: true`; `fields` narrows to some of
  the route's Searchable settings fields (none, or none still searchable → all). Panel **Navbar search** on the page
  builder's Fields & rules tab (`builder/_components/NavSearchPanel.tsx`: Show in search + Search by chips; disabled on a
  route with no table config), doc link `#navbar-search`. Published like the rest of the config; works for code routes too.
- Backend: `defineRoutes` hangs `searchRecords(req, {key, q, limit, display, title})` on every router
  (`routes-admin/common/router.ts`): resolves the route, then runs its own list middlewares on a sub-request
  (`navSearch.function.ts` `subRequest` + `runChain` with a stand-in response) — `filter` with the search fields (archived
  out), `hasPermission([view-…])`, `injectMiddleware.getAll` (per-record access) — then one find (25 newest candidates,
  `maxTimeMS` 3s) ranked best-first (exact name, whole-word start, start, word start, anywhere, other field), 5 kept. A
  replaced list controller opts the route out. Query: trimmed, ≤80 chars, ≥2, regex-escaped, case-insensitive.
- Endpoints (`library/controllers/search/navSearch.controller.ts`): `GET /tenant/api/p/:project/search?q=` (the project's
  built models; `search` added to the reserved route names) and `GET /admin/api/search?q=` (adminProtect; code routes +
  built models — `collectResourceRoutes` entries now carry `router`). Only routes whose published RouteConfig has
  `data.route.search.enabled` are asked. Answer `{ q, groups: [{ route, title, hits: [{ _id, name, match? }], more }] }`,
  30 hits in all; name = display field (built: `displayFieldOf`; code: name/title/code/email/label), else code, else id.
- Panel (mint-tenant + admin, same files): `store/services/navSearchApi.ts` (`getNavSearch`), SearchMenu lists records
  under "<project> › <page title>" after the pages, with "<field>: <value>" when another field matched, "More in …", and
  one arrow-key list; 250 ms debounce; in the tenant panel only inside a project. Records open `viewHrefOf(route, id)`.
- Docs: mint-docs `pages#navbar-search`; admin `/docs/builder#navbar-search`; website changelog.
- Verified: `scripts/tenancy-smoke/navsearch.mjs` (38 checks) on a private backend; comments, projects and collections
  smoke still pass; browser pane on mint-tenant at 1280 and 375: grouped results, email match line, Enter opens the
  record, the panel published from the UI changes the results.

## WO-55 — Website setup: connect your own code (S) — done

The user (2026-10-26): "Create a page called website setup on tenant … how to connect a website with this project, start
with different frameworks, i need for react and plain html website … how to set up the analytics on website, and the seo
… env key where to put what, on projects that are website."

- mint-tenant `src/app/website-setup/` (page + `_components/snippets.ts`): Your keys (address, project key, server-key
  note), Connect your site (tabs Plain HTML · React (Vite) · Next.js, 4–5 numbered steps each), Where each setting goes,
  Once it's live. Website projects + Build only (EmptyStates otherwise). `website-setup` in PROJECT_PAGES; GuideLink
  anchors `website-setup`, `website-setup-keys`; Site setup header has a "Connect your code" button.
- backend `tenantNav.function.ts`: Site section gets "Website setup" (icon code-xml) after Site setup.
- Docs: mint-docs `websites#website-setup` + `#website-setup-keys`; website changelog.
- Verified on a private backend (:5081) + mint-tenant (:3083): the menu entry, all three tabs, the table, 375px (no
  sideways scroll); the plain-HTML `site.js` snippet run cross-origin read /site, the menu, a published page's "hero"
  piece by slug and its SEO; robots.txt and sitemap.xml addresses answer 200.

## WO-56 — Visitor analytics: who, where, from where, page by page (L) — done

The user (2026-10-26): "on the tenant analytics we need to be able to track more info, like ip, and the roadmap of user
which user visited what page, their isp location meta google whatever info we can gather to make analytics advance".

- Tracker (`routes-public/track.ts`): batches carry screen, language, timezone, the mint.js customer token
  (`mint:<key>:token`) and `MintAnalytics.identify(id, {name, email})` / `reset()` (`mint:<key>:user`); a visit's first
  page view is `entry: true` with `utm_term`/`utm_content` and the first ad click id param (gclid, gbraid, wbraid,
  dclid, msclkid, fbclid, ttclid, li_fat_id, twclid, ScCid, epik); `engagement` events (eventId, visible ms, scroll %)
  when a page is left/hidden.
- backend `library/functions/visitorAnalytics.function.ts`: `recordBatch` (the track handler's work), `channelOf`
  (Paid search / Paid social / Organic search / Social / Email / Referral / Paid other / Direct + source; fbclid is
  Social unless the UTM medium is paid), `maskIp`, engagement `$max` onto the page view, customer id from the token
  (jwt only — no account lookups per batch), `WebsiteVisitor` upsert (+ `first` set once from an entry).
  `WebsiteEvent` gains ip, isp, org, asn, region, timezone, deviceModel, language, screen, utmTerm/Content, clickId,
  entry, channel, source, eventId (was dropped before), duration, scroll, customer; indexes visitorId, eventId.
  `locate()` asks ipwho.is for connection + timezone + lat/lng too (admin sessions ignore the extras).
  `WebsiteSettings.tracking.visitorIp` full|masked|off (Joi, trackingOf; render.ts ignores it when deciding the tracker).
- `routes-tenant/analytics.router.ts`: summary `avgDuration`; `/top` dims channels, sources, campaigns, entries (per
  visit), cities (with code), regions, isps, languages, screens, models; paths carry `avgDuration`;
  `/visitors?q&channel&country&known&sort&page&limit`, `/visitors/:visitorId` (visits newest first with steps; 2,000
  events max), `/live` (last 5 min).
- mint-tenant: `app/analytics/page.tsx` (tabs in `?tab=`, Today range), `_components/{Overview,Visitors,Live,format}`,
  `visitors/[visitorId]/page.tsx`; Site setup → Tracking "Visitor IP addresses" card; tenantApi types + 3 hooks;
  GuideLink anchors visitors, journey, live-visitors, traffic-sources.
- Docs: mint-docs `analytics` (#traffic-sources, #visitors, #journey, #live-visitors, #identify, privacy rewritten).
- Verified: `visitor-analytics.mjs` 41/41 on a private backend (:5073); headless Chrome on mint-tenant :3075 — Overview,
  Visitors, a visitor's journey (1280 and 390 wide, no sideways scroll), the IP card. Not deployed.
- Not done / follow-ups: no bot list beyond the UA regex; ipwho.is free tier has a rate limit — set `GEOIP_URL` to a
  paid service with the same answer shape if visits grow; no export; Live polls (no websockets).

## CMS (2026-10-15) — agreed, engine first

Planned in `docs/cms` (CMS-01…15), decisions agreed: Contents typed (type first) and shown per page from a
dropdown, a List type (model, count, order, conditions), single types, components, dynamic zones, draft & publish per entry,
versions, scheduling, locales, preview, content API, media alt text, MCP content tools.

## Rich text (2026-10-18)

Planned in `docs/rich-text` (RT-00…12): one clean HTML format for every editor field, cleaned on the server, a new
editor (TipTap), and rendering on every frontend. Decisions D1–D10 proposed, not agreed. RT-00 (quick fix of the
current Quill editor, dark mode, site renderer, panel view) done 2026-10-18, not deployed.

## Automations (2026-10-14)

Planned and tracked in `docs/automations` (AU-01…05; AU-01–03 done): Build → Automations in tenant projects — when a
record is created/changed/deleted and meets conditions, notify / email / webhook / update / create, after the save.
AU-03a (2026-10-16): an email can go to the address in a linked record's field (`to.fields: ['customer.email']`).
AU-03b (2026-10-16): an automation email attaches the page's PDFs printed for the record (a bill's invoice).
Messaging M-03a (2026-10-16): email designs — Project → Email → How your emails look; every project email uses the default (docs/messaging).

## Known gaps
- About 70 hard-coded links to project pages (e.g. `/dashboard-builder`)
  rely on the proxy's cookie redirect — correct, one extra hop; convert to
  `projectHref` when touching those files.
- A full click-through of the tenant panel in a visible browser after the
  backend deploy.

## Follow-ups (not in v1)
Password reset for project customers;
moving files between a project's library and the organization's;
billing/plans and limits per plan;
custom domains for the public API; OAuth for MCP; tenant data export;
deleting an organization.

## WO-57 — Pinned projects on the organization's board (S) — done

The user (2026-10-28): "on the organization dashboard there are projects … sometimes important projects are difficult
to find, we need to be able to pin them … should appear on the top as pinned projects, the latest pin on top."

- Decision: pins are per member (each person's own board), not organization-wide — pinning needs no Manage projects.
- backend: `OrganizationMember.pinnedProjects` (`{ project, pinnedAt }`, no `_id`); `routes-tenant/projects/projects.router.ts`
  list adds `pinnedAt` for this member's pins; `PUT /:id/pin` (pull + push with a fresh `pinnedAt`, so a re-pin moves it
  first) and `DELETE /:id/pin`, both through `loadProject` (404 for a project they can't open); deleting a project pulls it
  from everyone's pins.
- mint-tenant: `tenantApi.ts` `pinProject` mutation (`usePinProjectMutation`), `TenantProject.pinnedAt`;
  `ProjectsBoard.tsx` — Pinned group (sorted by `pinnedAt` desc) then All projects, both under the kind filter and search;
  a "Pinned" mark on the card; card menu shown to everyone for Pin to top / Unpin (not on archived), Edit/Archive/Delete
  still need manage-projects.
- Docs: mint-docs `projects#pinning`; website changelog entry.
- Verified: API run on a private backend (:5073) — pin, re-pin order, unpin, 404 for an unknown id; browser pane on
  mint-tenant :3075 — Pinned row on Home, Pin to top moves a card first, Unpin returns it. Not deployed.

## WO-61 — Bots in analytics (M) — done

The user (2026-12-15): "on tenant panel, analytics. can we detect bots. for example we are having views but some are
bots. indexes. how can we identify then and add a separate tab bots, there we can see all indexes and visits by bots."

- Found on prod (30 days, read only): one-page "Chrome" visitors from Google Cloud (AS396982, 58 of 58), Meta, Microsoft,
  AWS, HostRoyale — bots posing as browsers; agent-named bots were already dropped by the `/track` regex, so crawls were
  invisible.
- `library/functions/botDetect.function.ts`: `botFromAgent` (search, ai, seo, preview, monitor, automation, other —
  in-app browsers like Teams/LINE/Snapchat/Pinterest/Viber deliberately not matched), `botFromNetwork` (`CLOUD_ASNS`,
  hosting org names; `VPN_ASNS` and Cloudflare WARP excluded → kind `cloud`), `verifyCrawler` (reverse DNS + forward
  lookup per engine, 24 h cache), `detectBot`.
- `WebsiteEvent.bot` (+ partial index `project, bot.kind, createdAt`), `WebsiteVisitor.bot`. `recordBatch` skips the
  ipwho.is lookup for agent-named bots. `recordCrawl` (600/min per project cap, IP mode honoured, `visitorId
  bot-<name>`).
- `public.router.ts`: `/track` keeps bots (Meta CAPI not sent for them); `POST /track/crawl` (mint-edge only);
  `logCrawl` on robots.txt, sitemap.xml, `site/head?format=page`. `track.ts` sends `webdriver`.
- `routes-tenant/analytics.router.ts`: `HUMAN` filter on summary, timeseries, top, visitors, hosts, live; `/summary`
  `bots`; `/bots` (hits, bots, share %, kinds, list ≤100, indexed ≤200 — verified search crawls, pages, days);
  `/bots/hits?bot&kind&path&page&limit`.
- mint-edge 1.0.3 (`reportCrawl` via `ctx.waitUntil`, `BOT_UA`, `crawlWorthy`); `library/edge/edgeWorker.code.ts`
  regenerated.
- mint-tenant: `analytics/_components/Bots.tsx` (tiles, hits per day, by kind, pages bots ask for, bots table — a row
  filters Every hit, Indexing, Every hit with bot/kind filters and pages), `?tab=bots`, Overview line "N hits by bots
  aren't counted here"; tenantApi `getAnalyticsBots`, `getAnalyticsBotHits`; GuideLink bots, bot-kinds, bot-indexing,
  bot-hits.
- `scripts/markBots.js` (dry run by default, `--apply`): marks old events/visitors from cloud networks.
- Verified: `bots.mjs` 31/31 and `visitor-analytics.mjs` (test IPs moved off Google's 8.8.8.8) on a private backend
  (:5079); mint-edge `test/edge.test.mjs` (src and dist); headless Chrome on mint-tenant :3579 — Bots tab with seeded
  Googlebot (real + fake), Bingbot, GPTBot, AWS, webdriver, Facebook preview; Overview line. Not deployed.

## WO-62 — Previous / Next on record pages (S) — done

The user (2026-12-26): next and prev buttons just right of the breadcrumb on a record's page; if the table was filtered,
through the filtered records, else all; an endpoint for it, the filters in the route's query params; faded when there is
no next or previous.

- One endpoint for both: `GET /<route>/get/stack/:id`, taking the list's own `sort`, `search` and filters. Runs the
  route's getById checks (→ `req.recordQuery`, 404 when the person can't open the record), then its list middlewares, so
  permission, per-record access and archived rows follow the table. MongoDB finds the neighbours (`$setWindowFields`
  `$shift`), about 0.2 s on 20,000 records locally. The record is kept in its place even when it no longer matches the filters.
  Routes with their own list controller answer `{prev: null, next: null}`.
- `library/functions/listOrder.function.ts`: `listSort` (getAllDocuments) and `stackSort`. Before, sorting by a repeated
  value broke ties differently per page: 300 rows by status paged by 10 showed only 214 of them. `createdAt` alone keeps
  its index and its order; the stack follows that index's tie order both ways.
- mint-tenant: `functions/recordStack.ts` (address ↔ stack; `tab`, `comment`, `from`, `view`, `page`, `limit` aren't part of
  it), `RecordStackNav.tsx`, `PageHeader` `beside`, `getStack` in commonApi; row click, row menu, quick view's Open full
  page, the edit page and the full-page editor keep the filters.
- Not covered: the store's own order and return pages (`/store/orders/<id>`), which have their own lists.

## WO-63 — A page's filters over MCP (S) — done, not deployed

The user (2026-12-27): a "has email" filter on the Thinkcrypt Website project's Sales leads table, through the MCP.

- `update_page` takes `filters`: the whole row in order. An item is a key (a filter already there, or a field, which gets its
  usual filter) or `{ field, type: "has-value", label?, title? }`, a Yes / No filter on `<field>_exists`. One bad item refuses
  the whole change. `has-value` is refused on lists, yes/no fields, sections and passwords.
- A project page's saved filters were never used, so filters set in the page builder never showed. Using them everywhere
  would have changed the filter row on 23 of a store's 31 pages, so a project page uses them only with `ownFilters`; until
  then it shows every filter its model gives.
- A has-value filter survives a change to its field's label and goes when the field does (models.controller).
- Verified: `page-filters.mjs` 27, `form-steps.mjs --mcp` 26, `stack.mjs` 41, `panel-users.mjs` 74; a full store's 31 filter
  rows are the same on the old and new builds.

## WO-64 — The super admin's MCP and Connect AI page (M) — done

The user (2026-12-27): an MCP for the super admin, with a Connect AI item under Settings where keys are made as in the tenant panel.

- `/mcp` was the model builder only and its key page had no sidebar link. Same endpoint and `emk_` keys, so connectors made
  before keep working and see nothing new until they get a key with the new scopes.
- Tools (`library/controllers/mcp/platform.tools.ts`): `platform_overview`, `list_organizations`, `get_organization`,
  `list_tenant_projects`, `list_tenant_users`, `list_waitlist`, `list_support_tickets`, `get_support_ticket` (`data`);
  `update_organization`, `update_tenant_project`, `update_tenant_user`, `update_waitlist_entry`, `reply_support_ticket` (`manage`).
- Changes run the panel's own controllers (updateDocument with the oversight settings, sendSignupLink, the support thread's),
  so the editable fields, History, emails and notifications are the panel's. No deleting, no admins, roles or keys.
- `manage` is dropped from a project's new key, and `only: 'admin'` tools aren't there for a project caller even if it has it.
- Admin: the page moved to `/connect-ai`, on the shared Dialog shell; it still works for a project when built as the tenant panel.
- Verified: `platform-mcp.mjs` 44; `mcp`, `oversight`, `templates-mcp`, `commerce-mcp` pass; the page, a key made on it, in the browser.

## WO-65 — SMS marketing (L) — SMS deployed 2026-12-31, email (ES-10…ES-13) 2027-01-01, sign-up form (ES-14) too; Twilio (ES-15) too; any other SMS company (ES-16) 2027-01-02

The user (2026-12-30): marketing is a widget with its own set-up; a sidebar section with a dashboard, calendar and the rest
appears after it; SMS through BulkSMSBD first, email later. Plan, decisions and what differs: `docs/marketing/EMAIL_SMS.md`.

- Backend: `models/tenancy/marketing.model.ts`, `functions/marketing/*`, `routes-tenant/marketing.router.ts`,
  `routes-public/smsLinks.ts`; `tenantNav` (section only when on), `tenantPermissions`, `projectLifecycle` (deleted with the project).
- mint-tenant: `src/app/marketing/**`, `widgets/_components/MarketingCard.tsx`, `store/services/marketingApi.ts`.
- mint-docs `/marketing`; mint-webpage `/l/:code` rewrite, feature, changelog.
- Verified: `marketing.mjs` 103; widgets, widgets-setup, panel-users, commerce-panel, business, mail, demo-logins, navsearch,
  webhooks pass. `projects`, `project-invites` and `access` fail the same checks without this change (their expectations are
  older than the website kit and project deletion). Set-up, import (paste and Excel), compose, send, report, calendar drag, rule groups
  and turning off were clicked through in Chrome, desktop and phone; Undo, Settings, saved messages, contacts from a page, pause and
  carry on, and every page in dark mode the same day.
