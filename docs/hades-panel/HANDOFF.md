# Hades panel: handoff

Keep this current after every change (Handoff + Status).

## Where things are

- Plan and decisions: `README.md` (D3: mint-hades is a mint-tenant copy with the Hades theme).
- Work orders: `WORK_ORDERS.md` (HD-01…HD-29).
- App: `e-mint/mint-hades` → github `aiasifistiaque/mint-hades` (private), Vercel project `mint-hades`
  (prj_v43S1OIdAn7pP2L5G1p7Lib9567o), **https://hades.mintapp.dev**. Push to `main` = deploy. Port 3800 locally
  (`mint-hades` in e-mint/.claude/launch.json). No node_modules of its own yet: `npm install` before `npm run dev`
  (Turbopack refuses a symlinked node_modules; for a typecheck only, symlink mint-tenant's and remove it after).

## Status (2026-12-16)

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
- Next: HD-04 (setup state on the server: `GET/PUT /p/:id/hades`, `site-read`).
- HD-03: forgot-password email and link still say MINT and point to the tenant app (`tenantUrl()`); make them Hades
  and point to hades.mintapp.dev for `product: 'hades'` accounts.

## Gotchas

- Shared files (modal shell, library) are identical to mint-tenant; a fix in one goes to the others (CLAUDE.md).
- `setup` is a project page: bare `/setup` opens as it is when no project is remembered (that's step 1), otherwise
  `proxy.ts` sends it into the remembered project.
- The global heading CSS uses `!important` with variable defaults (`theme/index.ts`): change the defaults there, not
  per component.
