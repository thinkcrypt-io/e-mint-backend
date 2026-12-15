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
- **HD-02 next, and blocking**: until the backend accepts `product: 'hades'` and makes the project with
  `edition: 'hades'` + `chatbotEnabled`, a new account can sign up (the form retries without `product`) and create its
  project in step 1, but the project is **locked**: steps 2–7 show "Hades isn't switched on" and can't save. A super
  admin can unlock a project by hand (chatbotEnabled) meanwhile. Backend deploy to Heroku is manual (the user).
- HD-03: forgot-password email and link still say MINT and point to the tenant app (`tenantUrl()`); make them Hades
  and point to hades.mintapp.dev for `product: 'hades'` accounts.

## Gotchas

- Shared files (modal shell, library) are identical to mint-tenant; a fix in one goes to the others (CLAUDE.md).
- `setup` is a project page: bare `/setup` opens as it is when no project is remembered (that's step 1), otherwise
  `proxy.ts` sends it into the remembered project.
- The global heading CSS uses `!important` with variable defaults (`theme/index.ts`): change the defaults there, not
  per component.
