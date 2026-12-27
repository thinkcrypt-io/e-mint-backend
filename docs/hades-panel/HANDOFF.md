# Hades panel: handoff

Keep this current after every change (Handoff + Status).

## Where things are

- Plan and decisions: `README.md` (D3: mint-hades is a mint-tenant copy with the Hades theme).
- Work orders: `WORK_ORDERS.md` (HD-01…HD-37).
- App: `e-mint/mint-hades` → github `aiasifistiaque/mint-hades` (private), Vercel project `mint-hades`
  (prj_v43S1OIdAn7pP2L5G1p7Lib9567o), **https://hades.mintapp.dev**. Push to `main` = deploy. Port 3800 locally
  (`mint-hades` in e-mint/.claude/launch.json). No node_modules of its own yet: `npm install` before `npm run dev`
  (Turbopack refuses a symlinked node_modules; for a typecheck only, symlink mint-tenant's and remove it after).

## Status (2026-12-27)

- **HD-36 Usage and HD-37 pages instead of tabs: built, not deployed** (2026-12-27). Deploy the backend first (it also has
  MB-11, deleting a Page's chats on disconnect), then mint-hades, mint-tenant, mint-docs, mint-ai-website and mint-webpage:
  the guides and both privacy policies describe what the backend does. Without the backend, Usage says "isn't available yet".
- **HD-35 done and deployed** (2026-12-27): Knowledge tab learns from files and websites for credits; package credits on
  Knowledge and Billing. As built in `WORK_ORDERS.md`. Next: one real build on prod to compare the estimate with what it took.
- **Never point a smoke test or a crawl at a live storefront** (tech.tcrypt.site and the like): each page asks the prod API for
  menus and products, and 20 pages at once ran it out of memory on 2026-12-27.

- **HD-01 done** (mint-hades e3918ce, ea7c319): live at hades.mintapp.dev. Sign-in, register, forgot password,
  `/setup` wizard, Hades-only pages and sidebar, Hades theme.
- **HD-02 done, not deployed** (backend 5c75666b on `mint` v3; mint-hades a8bd310, a5074b4; mint-tenant 3f54aa6): sign-up with `product: 'hades'`
  makes the Hades project with the chatbot on and goes straight to setup step 2; `GET /tenant/api/hades/me`; New
  project accepts `edition: 'hades'`; mint-tenant shows Hades projects as "Hades" and opens them in this panel. Smoke
  `scripts/tenancy-smoke/hades-register.mjs` (19 checks) passes against a scratch server, as do `tenant-auth.mjs` and
  `chatbot.mjs`. **Until the Heroku deploy (manual, the user)** prod still refuses `product`/`edition: 'hades'`: the
  panel falls back and new projects stay locked. Projects made during that time can be unlocked by the super admin
  (chatbotEnabled) — they don't become Hades projects by themselves.
- Note: `projects.mjs` has 2 failures from before HD-02 (every project gets the Key values model since WO-59, so its
  model counts and "delete an empty project" are off).
- **HD-04 done, not deployed** (backend 8b56f623; mint-hades d15d8e7): setup progress kept on the server
  (`GET/PUT /p/:id/hades`), step 1 reads the business's website (`POST hades/site-read`) and saves it
  (`PUT hades/business`), or "I don't have a website". Smoke `hades-setup.mjs` (29) passes on a scratch server, and the
  panel was walked through locally against it (sign-up → step 1 → read circle.tcrypt.site → save → step 2; no-website
  save; phone width). Until the deploy the live panel keeps the old behaviour (progress in the browser, step 1 shows
  just the project name).
- **HD-30 done, backend not deployed** (user asked 2026-12-16): all 250 countries with flags and phone extensions in
  their own `hades-countries` collection, offered at Hades sign-up; super admin pages Hades → Countries and Sign-ups.
  After the Heroku deploy run `node scripts/seedHadesAdmin.js` once against prod for the permissions and sidebar.
  Until then the panel shows the old 11 countries.
- **HD-31 done, backend not deployed** (user asked 2026-12-16: "if user chooses hades ai, then hades will use the
  anthropic key, that we'll add from superadmin panel and what model to use"): provider `hades`
  (`library/functions/chatbot/hadesAi.ts`, `routes-admin/hadesAi.router.ts`, admin `/hades-ai` + `/docs/hades-ai`).
  In a Hades project a saved `runpod` means `hades`, so no migration. After the Heroku deploy: run
  `node scripts/seedHadesAdmin.js` (adds the sidebar item), then add the key and model on Hades → Hades AI; until
  then Hades AI answers on RunPod. The panel also works against the old backend. **Cost:** every Hades AI reply is
  billed to that key with no platform cap (each agent's daily limit is the owner's to raise, demo chats aren't
  counted) until HD-23.
- **HD-33 done, backend not deployed** (2026-12-16): the website is learnt word for word (free) or by an AI analysis
  priced up front as a range (`POST /tenant/api/p/:id/hades/site-estimate`, `PUT …/hades/site-mode`); the dialog is
  mint-hades `setup/_components/SiteLearnDialog.tsx` (step 1 after save + Teach step status line, which hides
  against a server without HD-33). HD-23 takes its credits.
- **HD-32 done, backend not deployed** (user asked 2026-12-16: "create 2/3 pages for hades configuration. in super
  admin. 1) pricing. 2) token pricing. 3) which ai to use for hades and to input the keys and model"): admin
  `/hades-ai` now chooses Anthropic / OpenAI / Gemini / RunPod (a chosen AI with no key answers on RunPod),
  `/hades-plans`, `/hades-token-pricing`, guide `/docs/hades-pricing`. HD-23 charges by these prices. After the Heroku deploy run `node scripts/seedHadesAdmin.js` again for the two
  new sidebar items and permissions. The admin copy of the formula is `admin/src/app/hades-token-pricing/_components/pricing.ts`:
  change both together.
- **Credits designed 2026-12-16** (user: basic fee for all; own key = no credits; Hades credits must cover 15 % VAT on
  the Anthropic bill and our overhead): [CREDITS.md](CREDITS.md). Meter by real tokens; 1 credit = $0.01; defaults
  VAT 0.15, overhead 0.20, gateway 0.03, markup 2.5 → $1 of Anthropic cost = 355.7 credits. Built in HD-23 and 24.
  Open: the basic fee's amount and period, VAT on our own sales, taking expired credits away.
- **HD-34 done, backend not deployed** (user asked 2026-12-17, after the cost note on HD-31): the super admin sets Replies
  a day on Hades → Hades AI (500 until set); an agent on Hades AI never answers more than that, whatever its owner sets
  (they can only go lower). Replaces the "no platform cap" warning in HD-31 above. Test chats aren't counted. Smoke
  `hades-ai-cap.mjs` (needs a stand-in Anthropic via ANTHROPIC_BASE_URL) passes on a scratch server.
- **HD-24 done, deployed 2026-12-26 (Heroku v349)** (user asked 2026-12-26): Polar and Paddle, chosen on super admin **Hades →
  Payments**, sandbox or live for each. Customers buy on the Hades panel's **Billing** page. Still to do:
  1. ~~run `node scripts/seedHadesAdmin.js` on prod~~ done 2026-12-26;
  2. the user pastes their own API keys on Hades → Payments, tries the sandbox with card 4242 4242 4242 4242, then goes live;
  3. for Paddle live, `hades.mintapp.dev` must be approved in Paddle (Checkout → Website approval).
  Tested against stand-ins only (`hades-payments.mjs`, 71 checks), never a real account. HD-25 enforces plan
  limits.
  Both gateways charge 5 % + 50¢ (December 2026): 10 % of a $10 pack, while Token pricing assumes 3 %. The user sets it.
- **HD-23 done, deployed 2026-12-26 (Heroku v349)** (user asked 2026-12-26: "Chat replies and website analysis take credits; plan
  limits stay unenforced"). As built: WORK_ORDERS.md → HD-23. Credits stop Hades AI **only once a gateway is live**;
  until then replies go on for free at zero. Switching to live therefore stops customers who have none left: tell them
  first. Set the 3 % gateway fee in Token pricing before going live. Tested with a stand-in Anthropic only
  (`hades-credits.mjs`, 39 checks). After the deploy, compare a month's `apiCostUsd` with Anthropic's usage and cost report.
- Next: HD-05 (step 2 Meet your Hades: presets → instructions, `PUT hades/agent`).
- Terms and Privacy pages (`src/app/terms`, `src/app/privacy-policy`) still say MINT: legal wording, the user's to change.
- HD-03: forgot-password email and link still say MINT and point to the tenant app (`tenantUrl()`); make them Hades
  and point to hades.mintapp.dev for `product: 'hades'` accounts.

## Gotchas

- Shared files (modal shell, library) are identical to mint-tenant; a fix in one goes to the others (CLAUDE.md).
- `setup` is a project page: bare `/setup` opens as it is when no project is remembered (that's step 1), otherwise
  `proxy.ts` sends it into the remembered project.
- The global heading CSS uses `!important` with variable defaults (`theme/index.ts`): change the defaults there, not
  per component.
