# Spaces: each project at its own subdomain

The user asked on 2026-12-01: every project ("app") gets its own subdomain, such as `thinkcrypt-website.mintapp.dev`. It runs
the panel app with the same features. Only that project's panel users can sign in there. Each subdomain keeps its own
sign-in, with its own localStorage token, on localhost too. The address is picked when the project is made and must be
free. The tenant panel's Create project becomes a multi-page wizard (Odoo-style), not a modal.

## Decisions

- **D1. The address is the project's `publicSlug`.** It is already global and unique, and it already names the project in the tenant
  panel (`/<publicSlug>/<page>`). There is no second name to keep in step. Existing projects get a subdomain for free,
  when their publicSlug is a valid DNS label (3–63 chars, a–z 0–9 and single hyphens). `spaceUrl` is null otherwise.
- **D2. One wildcard, one app.** `*.mintapp.dev` points at the Vercel project `mint-panel`. mintapp.dev is on Vercel DNS,
  so the wildcard needs no DNS record. Names that already exist (`app.`, `admin.`, `docs.mintapp.dev`) win over the
  wildcard and are reserved (`RESERVED_SPACES`).
- **D3. On a subdomain, only that project's logins sign in.** The login and demo bodies carry `space`. A login from
  another project gets the same answer as a wrong password (`wrong_space`), so the page doesn't reveal who has an
  account where. With no `space` (panel.tcrypt.site), sign-in works as before.
- **D4. Separate tokens.** Different subdomains are different origins, so localStorage and cookies are already apart.
  All panel storage keys also get `:<space>` added (`MINT_COMMERCE_TOKEN:acme`), so `acme.localhost:3710` and
  `beta.localhost:3710` stay apart during development, and so do two spaces opened from one origin.
- **D5. Stores, Mint SEO and Mint Accounting are on mintapp.dev too** (the user's choice, 2026-12-01). The wildcard
  still points at mint-panel only (Vercel allows one project per wildcard). The panel app's `proxy.ts` looks the space
  up (`GET /panel/auth/space/:space`, kept 5 minutes) and, for a store / SEO / accounting project, passes the whole
  request, `/_next` files included, on to that app (`NEXT_PUBLIC_COMMERCE_URL` / `_SEO_URL` / `_ACCOUNTING_URL`) and
  turns its redirects back to the address. The visitor stays at `<space>.mintapp.dev`, so the sign-in stays the
  address's own. mint-commerce, mint-seo and mint-accounting read the space from the host exactly like mint-panel.
  Cost: those apps' pages and files go through a mint-panel function on Vercel.

## Work orders

| WO | What | Status |
|---|---|---|
| SP-01 | Backend: `spaces.function.ts` (`checkAddress`, `spaceUrl`, reserved names); `GET /projects/address?value=`; `POST /projects` takes `address` (409 `address_taken` + `suggestion`); `publicProject.spaceUrl` | done 2026-12-01 |
| SP-02 | Backend: `GET /panel/auth/space/:space` (public: name, organization, logo, app, theme); `space` on `/panel/auth/login` + `/demo` (`wrong_space`) | done 2026-12-01 |
| SP-03 | mint-panel: space from the host (`<space>.mintapp.dev`, `<space>.localhost`), storage keys per space, login shows the project and sends `space` | done 2026-12-01 (mint-panel 604f4da) |
| SP-04 | mint-tenant: New project is a page `/projects/new`, a stepped wizard: Kind → Name & address (live check) → Options → Review | done 2026-12-01 (mint-tenant 23d5368) |
| SP-05 | Vercel: `*.mintapp.dev` on `mint-panel`; mint-tenant shows the project's own address (Panel users) | done 2026-12-01 (mint-tenant 23d5368; Vercel domain added) |
| SP-06 | Stores, Mint SEO, Mint Accounting at `<space>.mintapp.dev` too: mint-panel passes their address on to their app; space sign-in + keys in mint-commerce, mint-seo, mint-accounting; Panel users shows every project's address | done 2026-12-01 |
| SP-07 | Change a project's address later (Project settings → Addresses), once every 30 days. Old addresses go to `previousSlugs`: reserved for the project, and they still lead to it (payment webhooks, site hosts, `/p/<old>/`, panel sign-in; `/panel/auth/space/<old>` answers `movedTo`, mint-panel redirects 308, the tenant panel opens the same page at the new address). Chatbot conversations move along. Project settings also shows the panel address | done 2026-12-06 (backend d20a06c6 + d643c587, mint-tenant e465018, mint-panel 4d80315) |

Smoke tests: `scripts/tenancy-smoke/spaces.mjs`, `scripts/tenancy-smoke/spaces-address.mjs` (SP-07).

- **D6. Changing the address (SP-07, the user asked 2026-12-06: "at max it can be changed once a month").** One name makes both the
  panel address and the tenant panel addresses, so both move. 30 days between changes; creating the project doesn't count. Old
  addresses are kept forever (`previousSlugs`), so a link someone saved never opens another project's sign-in page.
