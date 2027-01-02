# Multi-tenancy — changelog

Newest last. One entry per work order (or per meaningful step inside one):
date, WO, what changed, files, how it was verified, and anything the next
agent must know. Keep entries factual; decisions live in README.md.

---

## 2026-10-02 — WO-01 Plan & docs
- Wrote `README.md` (goals, decisions D1–D13, architecture, naming, glossary)
  and `WORK_ORDERS.md` (WO-01…WO-19, execution order).
- Inputs: the user's requests in the session of 2026-10-02 — registration with
  business questions, organizations with email invitations and 2FA, projects
  holding models, per-tenant sidebar/dashboard/builders, tenant MCP keys,
  public APIs with optional customer auth and a login widget, website projects
  (configuration, pages, SEO, contents, analytics — like the AGS backend), and
  the tenant panel using the same `components/library` UI components.
- Prior state: backend `fca8140` (mint v3), admin `68878b2` (origin v3).
  The super-admin `WebContent` model (`/web-contents`, ModelDefinition
  `6abeb61bc9633b0e4f72c98f`) was built the same day and is the template for
  the website kit's `WebContent` (WO-18).

## 2026-10-02 — WO-02 Identity & organization models
- New `library/models/tenancy/`: `TenantUser` (`tenantusers`; 2FA fields
  mirror Admin's; `generateAuthToken(sid, org)` signs `{_id, kind:'tenant',
  org, sid}`), `Organization` (onboarding answers: businessName, industry,
  teamSize, role, website, country, heardFrom(+Other), goals[] — option lists
  exported), `OrganizationRole` (system owner/admin/member, unique name per
  org), `OrganizationMember` (unique org+user, status active/removed),
  `OrganizationInvitation` (sha256 token hash), `TenantProject` (type
  app|website, slug unique per org, `publicSlug` global, `domains[]`).
- Verified: `npx tsc --noEmit` clean; no model-name collisions in the repo.

## 2026-10-02 — WO-03 Scope context, plugin, index migration
- `library/functions/tenantScope.function.ts`: AsyncLocalStorage scope —
  `runInScope`, `runUnscoped`, `withoutScope`, `scopeMiddleware`,
  `currentScope`, `scopeKey`, `scopeFilter`, and the `tenantScoped` plugin
  (adds `organization`/`project`; filters find*/count/distinct/update*/
  replace/delete*; prepends `$match` to aggregates; stamps save/insertMany;
  an existing doc can only be saved by its own scope). The runners execute a
  returned Query/Aggregate inside the scope (a bare Query would otherwise run
  outside it when awaited).
- Plugin applied to ModelDefinition, RouteSettings, RouteConfig (draftable.ts),
  RouteVersion, SidebarCategory, SidebarItem, DashboardConfig, ApiKey,
  BuiltFeature. Unique indexes are now per scope:
  ModelDefinition {organization, project, name} and {…, route}
  (collectionName stays global); draftable {…, route}; DashboardConfig {…, key}.
- `resolveRoute.function.ts`: caches keyed by `scopeKey()`; `resourceRouteKey`
  understands `/tenant/api/p/:projectId/<route>`.
- `dynamicModels.function.ts`: the super-admin registry sync runs inside
  `withoutScope` (a sync triggered from a tenant request must not see only
  that tenant's definitions and unmount the super admin's routes).
- `scripts/migrateTenantIndexes.js` (dry run by default, `--apply` to change):
  creates the compound unique indexes, then drops `name_1`/`route_1`
  (modeldefinitions), `route_1` (routesettings, routeconfigs), `key_1`
  (dashboardconfigs); adds organization_1/project_1 lookups. **Dry run done,
  not applied yet** — the shared DB is also production's; apply together with
  WO-08 (nothing needs it until a tenant model exists). The new compound
  indexes are created by Mongoose autoIndex on boot (additive).
- `jest.config.ts`: ts-jest `isolatedModules: true` (type-checking suites that
  import mongoose ran jest out of memory; `npx tsc --noEmit` is the type check).
- Tests: `library/functions/test/tenantScope.test.ts` — 8 pass against a
  scratch mongod (`TEST_MONGO_URI=mongodb://127.0.0.1:27999/emint_tenancy_test`;
  skipped without it). Whole suite: 84 pass; `middleware/admin/test/
  adminDeactivation.test.ts` fails 5/5 **before and after** these changes
  (5 s timeouts — pre-existing, not tenancy).
- Super admin unchanged: `node scripts/checkRouteParity.js` → 70 routes, 289
  responses, 26 expected differences, **0 problems**.

## 2026-10-02 — WO-04 Sessions and two-factor for either kind of account
- Schemas became factories: `makeSessionSchema(userRef)` (adminSession.model),
  `makeBlacklistSchema(userRef, sessionRef)`, `makePasskeySchema(userRef)`,
  `makeChallengeSchema(userRef, passkeyRef)`. New tenant collections:
  `TenantSession` (`tenantsessions`), `TenantBlacklistedToken`
  (`tenantblacklistedtokens`) — models/sessions/tenantSession.model.ts;
  `TenantPasskey` (`tenantpasskeys`), `TenantTwoFactorChallenge`
  (`tenanttwofactorchallenges`) — models/twoFactor/tenant.models.ts. In tenant
  collections the `admin` field holds the TenantUser id (kept so one service
  serves both).
- `sessions.function.ts`: `makeSessions({ Session, Blacklist })` →
  `{ Session, issueSession(user, req, method, org?), isRevoked, touchSession,
  revokeSessions, withPlaces }`; `adminSessions` (the old named exports are its
  members) and `tenantSessions`. `issueSession` passes `org` to
  `user.generateAuthToken(sid, org)`.
- `sessions.router.ts`: `addOwnSessionRoutes(router, service)` (list, current,
  others, one) — the admin router uses it with `adminSessions`; the tenant API
  will with `tenantSessions`. Everyone's-sessions routes stay admin-only.
- `twoFactor.service.ts`: `makeTwoFactor({ User, Passkey, Challenge,
  ticketSalt, issue, origins, rpName })`; `adminTwoFactor` (ticket salt
  unchanged, so admin tickets behave exactly as before) and the old named
  exports. Pure helpers (`TwoFactorError`, `notify`, `maskEmail`,
  `makeBackupCodes`, `publicPasskey`) stay module-level.
- `twoFactor.router.ts`: `makeTwoFactorRouter(service, protect)`; default
  export = the admins' router (unchanged paths).
- Dev tooling: `scripts/seedTenancyDev.js` (LOCAL ONLY — refuses a non-local
  URI; test super admin `admin@example.com` / `tenancy-dev-pass-1`), launch
  config `backend-test` (backend on :5001 against
  `mongodb://127.0.0.1:27999/emint_tenancy_dev`; start a scratch
  `mongod --port 27999` first).
- Verified on :5001 (scratch DB) — admin login, self, sessions list, 2FA
  enable → backup codes, login → ticket, wrong code refused, backup code →
  token, 9 codes left, 2FA disable, logout, revoked token → 401
  SESSION_REVOKED, other session still valid: **12/12 pass**.

## 2026-10-02 — WO-05 Tenant auth API
- `server.ts`: `app.use('/tenant/api', logger, tenantRouter)`;
  `routes-tenant/tenant.router.ts` mounts `/auth`.
- `routes-tenant/auth/auth.router.ts`: register (Joi; account + organization
  + onboarding answers in one call; rolls back the user if the organization
  fails), login (one message for unknown email / wrong password; 2FA ticket),
  `/2fa` (= `makeTwoFactorRouter(tenantTwoFactor, tenantProtectAccount)`),
  `/sessions` (`addOwnSessionRoutes` over `tenantSessions`), self,
  update/self (+ `PUT /`), update/preferences (dots in keys → `_`),
  change-password (signs out other devices), forgot-password (same answer
  for unknown emails; link to `TENANT_FRONTEND_URL`/auth/reset-password/…),
  reset-password (single use; signs out every device), logout.
  `tenantTwoFactor` = `makeTwoFactor` over TenantUser / TenantPasskey /
  TenantTwoFactorChallenge with ticket salt `tenant-two-factor-ticket`, origins
  `TENANT_WEBAUTHN_ORIGIN` or `TENANT_FRONTEND_URL` (default
  http://localhost:3001); a finished 2FA sign-in opens `pickOrganization`.
- `middleware/tenant/protect.tenant.middleware.ts`: `tenantProtect` (needs
  the token's organization and an active membership — else 401
  `ORG_ACCESS_REVOKED` / 403 `NO_ORGANIZATION`) and `tenantProtectAccount`
  (no organization needed). Sets req.user/organization/member/role/permissions.
- `middleware/admin/protect.admin.middleware.ts`: refuses any token with a
  `kind` claim (tenant/customer tokens share the signing key).
- `library/functions/tenantPermissions.function.ts`: ORG_PERMISSIONS
  (manage-organization, manage-members, manage-roles, create-projects,
  manage-projects, build, manage-api-keys, data:*, data:view), system role
  defaults (owner `*`, admin `*`, member `data:*` + `create-projects`),
  `seedOrgRoles`, `grants`, `tenantPermissions([...])`, `ownerOnly`.
- `library/functions/tenancy.function.ts`: `TenancyError`, `handle`,
  `slugify`/`uniqueSlug`, `createOrganization` (roles + owner membership;
  cleans up on failure), `pickOrganization`, `publicUser`,
  `publicOrganization`, `publicProject`, `selfPayload`.
- `library/functions/rateLimit.function.ts`: in-process limiter (tenant auth:
  30 per 15 min per IP).
- `TenantUser`: bcrypt pre-save hook, `checkPassword`.
- `twoFactor.service.ts` now exports its mail helpers `deliver`, `shell`, `p`.
- Verified on :5001 (scratch DB): 27/27 checks — register, duplicate email,
  invalid onboarding answer, self (org, owner role, onboarding kept, no
  secrets), tenant token → 401 on the admin API and admin token → 401 on the
  tenant API, wrong password, login token claims (kind/org/sid), 2FA enable →
  ticket → a tenant ticket is 410 on the admin 2FA → backup code → token in
  the same org, disable, sessions list/sign out others/revoked → 401, update
  self ignores unknown fields, change password (needs current), forgot
  password same answer, bad reset token, logout. Plus: reset link from the dev
  mail log → password changed → link refused the second time → login OK.

## 2026-10-02 — WO-06 Organizations
- `routes-tenant/org/org.router.ts` at `/tenant/api/org`: list mine, create
  (you own it; ≤ 20 owned), switch (new session in that org; the session it
  came from is signed out; `lastOrganization` updated), overview + counts,
  update (name, logo, onboarding — manage-organization), members (list,
  change role — manage-members; owner's role fixed; the owner role can't be
  given, only transferred), remove (manage-members) / leave (`me`; the owner
  can't), transfer-ownership (owner; the old owner becomes Admin), roles
  (list with member counts, create, update — owner/admin keep `*`, delete —
  not system roles, not in use, not on a pending invitation), permissions
  list, invitations (list pending, create/re-send — one open invitation per
  email, 7-day link, rate-limited; resend ≥ 1 min apart; cancel).
- `invitationsRouter` at `/tenant/api/invitations`: `GET /:token` (email,
  organization, role, whether the account exists) and `POST /:token/accept`
  (existing account: its password; new: name, phone, password) → token in
  that organization. Links are single use; only the sha256 is stored.
- A removed member's token gets 401 `ORG_ACCESS_REVOKED` on every route
  (the tenant panel signs out; signing in again opens another organization
  or none).
- Dev mail log label is now `[mail → …]` (was `[2FA mail → …]`).
- Verified on :5001: 12/12 (part 1: overview, update, system roles, custom
  role, unknown permission refused, invitations incl. role checks and
  listing without token hashes) + 28/28 (part 2: invitation info, accept
  new/existing, single use, membership role, two orgs + switch + old token
  signed out, no switching into foreign orgs, Member can't invite or edit the
  org, role change, owner role fixed, role in use not deletable, remove →
  ORG_ACCESS_REVOKED, leave, owner can't leave, transfer ownership, only the
  owner transfers).

## 2026-10-02 — WO-07 Projects API
- `routes-tenant/projects/projects.router.ts` at `/tenant/api/projects`
  (tenantProtect): list (active; `?archived=1` for all; each with its model
  count), create (create-projects; type app|website; slug unique per org,
  `publicSlug` = `<org slug>-<project slug>` globally unique; domains
  validated; ≤ 100 active per org), get, update (manage-projects; incl.
  archive via `isActive:false`), delete (empty projects; with models only
  `?force=1` by the owner). Every lookup is confined to `req.organization`.
- Create seeds, inside the project's scope, a sidebar section ("Pages", or
  "Website" for websites) and an empty dashboard; then runs
  `projectHooks.created` (a throw removes the whole project).
- Delete removes the project's documents from every scoped collection
  (`runInScope` + deleteMany), drops its `t_<projectId>_*` collections, then
  runs `projectHooks.removed`.
- `library/functions/projectHooks.function.ts`: `onCreated` / `onRemoved`
  registry (WO-08 registry cleanup and WO-18 website kit register there).
- Verified on :5001: 15/15 — create app/website, duplicate names → `crm-2`,
  bad domain/type refused, list + counts, self lists projects, another org
  gets 404 on get/edit and sees none, archive hides, `?archived=1` shows,
  delete. DB: the two live projects each have their section and dashboard,
  the deleted one left nothing, and the super-admin
  `GET /admin/api/sidebarcategories` sees 0 of them.

## 2026-10-02 — WO-08 Tenant model registry, WO-09 project router (core)
**Registry — one per scope, same code** (`library/functions/dynamicModels.function.ts`):
- State (compiled models, failures, mounts, last check, running sync) lives
  in a `Registry` per `scopeKey()` — `admin`, or `p:<projectId>`. Every
  existing caller (`syncDynamicModels`, `compiledModel`, `compileError`,
  `isBuiltModel`, the dispatcher) gets the current scope's.
- `internalModelName(name)` → `T<projectId>_<Name>` in a project scope. A
  tenant def compiles under it, with its references remapped to internal
  names; Counter slugs use it too (`counterSlugFor`) so codes number per
  project (INV-0001 in two projects).
- `checkAvailability` in a project: names/routes only against the project's
  definitions + `TENANT_RESERVED_ROUTES`; collection `t_<projectId>_<route>`.
- `makeTargetLookup`/`linkTargets` in a project: only its own models (no code
  models — D6).
- `mount` passes `auth: { protect: pass-through, hasPermission:
  tenantPermissions }` for tenant routes; per-record access is off for them.
- `forgetProjectModels(projectId)` (registered on `projectHooks.onRemoved`)
  deletes the project's compiled Mongoose models and its route map.
- The super admin's sync still runs `withoutScope`.

**Route registry** (`routeRegistry.function.ts`): `dynamicMounts` is a
per-scope facade (has/get/keys/entries/size/iterate) and
`getDynamicVersion`/`setDynamicMount` are per scope; `forgetScopeMounts`.
`collectRoutes`/`collectResourceRoutes` don't walk the app's code routes in a
tenant scope. New `scopedModel(name)` / `scopedModelNames()` (a project sees
only `T<itsId>_*` models), `displayModelName` (drops the prefix), and
`resolveFilterModel` uses `scopedModel` (a published filter can't name
`Admin`).

**Shared code made tenant-safe**
- `routes-admin/common/router.ts` `defineRoutes`: optional `auth` ({ protect,
  hasPermission }); default adminProtect/adminPermissions unchanged.
- `builder.controller.ts`: model lists/lookups via `scopedModelNames`/
  `scopedModel` (no inspecting platform or other projects' models).
- `models.controller.ts`: in a project no global `Permission` docs are
  created/renamed/deleted (permissions are role keys); per-record access
  refused (D12); counter slug via `counterSlugFor`; preview model list scoped.
- `viewDocument.controller.ts`: resource-registry and code-config caches per
  scope.
- `library/controllers/builder/_index.ts` → `makeBuilderRouter({ view, edit,
  keys, tenant })`; for tenants `/models/ai`, `/features/ai`, `/state`,
  `/source` answer 403 (D10). `dashboard/_index.ts` →
  `makeDashboardRouter({ read, edit })`. Default exports = the admin's.
- `getAdminSidebar(can?)`: the permission rule is injectable (tenants pass
  `grants`).
- `History` and `DeletedRecord` now use `tenantScoped` (tenant record
  history and undo snapshots stay out of the super admin's lists).
- `createDocument` message uses `displayModelName`.

**Project router** `routes-tenant/project.router.ts` at
`/tenant/api/p/:projectId`: tenantProtect → project in the token's org
(archived: read-only) → `runInScope` → `/builder` (build; MCP keys:
manage-api-keys), `/dashboard` (read; build to change),
`/sidebar/:platform/server` (role-filtered; other types 404),
`/sidebarcategories` + `/sidebaritems` (defineRoutes, build), then the
project's built models via `dynamicModelsDispatcher`.

**Verified** (scratch server :5001; scripts now in `scripts/tenancy-smoke/`):
models.mjs 30/30 — two organizations each create `Client` + `Invoice` at the
same routes (collections `t_<id>_invoices`), a second `Client` → `Client2`,
records with codes per project and populated references, no cross-org or
cross-project reads, config served, builder lists only the project's models,
platform/other-project models 404 on inspection, route builder lists only
project routes, AI and global switch 403, admin code routes 404, sidebar
lists the model, admin built-in nav 404, super admin sees no tenant models or
records, model delete, project delete needs force then removes routes. Tenant
history entries carry the org (3) and the super admin's list has 0.
projects.mjs 15/15. Unit tests 8/8. Route parity: 0 problems.

## 2026-10-02 — WO-09 Project media, permission list (+ an admin security fix)
- **Security fix (separate commit `0ba84c5`)**: `DELETE /admin/api/upload/:key`
  deleted any S3 object and its File record with no sign-in, and
  `/upload/get/sum/s3` and `/get/sum/awsbill` were open too. All now require
  adminProtect. Found while reading the upload router for tenancy.
- `middleware/tenant/dual.middleware.ts`: `adminOrTenantProtect`,
  `adminOrTenantPermissions`, `adminOnlyRoute` — outside a tenant scope
  exactly the admin guards; inside one (set server-side by the project
  router) the already-signed-in member and the org role's permissions.
- `upload.admin.route.ts` and `media.admin.route.ts` use the dual guards;
  signature upload, S3 delete-by-key and the AWS sums are `adminOnlyRoute`
  (404 in projects). The media trash purge job runs `runUnscoped` (every
  scope's trash).
- `AdminFile` (`adminfiles`) and `Folder` use `tenantScoped`; Folder `slug`
  is unique per scope (compound index — a project gets its own `default`
  upload folder). `migrateTenantIndexes.js` drops `folders.slug_1` and adds
  the compound index.
- `deleteS3ObjectIfUnused` checks references **across every scope**
  (`runUnscoped`) — a tenant's File can't be used to delete an object another
  scope uses. `POST /tenant/api/p/:id/files` is refused (uploads create files).
- Project router mounts `/upload`, `/media`, `/files` (defineRoutes over
  AdminFile with tenant auth, live files only, media delete).
- `GET /tenant/api/org/permissions` also lists each project's models with
  their `view-/create-/edit-/delete-<route>` keys (for the roles screen).
- Not done: tenant notifications (only per-record access sends them, which
  tenants don't have — D12).
- Verified: `scripts/tenancy-smoke/media.mjs` 15/15 (folders per project,
  auto-renamed duplicates, own `default` folder, browse/tree/list, direct
  File create 405, S3 delete/bill 404 in projects, other org 404, super admin
  doesn't see tenant folders, admin S3 delete needs sign-in, permissions list
  has `view-invoices`); projects 15/15, models 30/30, admin 12/12; route parity
  0 problems. No real S3 upload was made (the scratch server uses the real
  bucket from .env).

## 2026-10-02 — WO-12…15 Tenant panel (admin repo, commits 6c5d5d4, e7cdba2)
**Panel mode** (`admin/src/components/library/config/lib/constants/panel.ts`):
`PANEL`/`IS_TENANT_PANEL` from `NEXT_PUBLIC_PANEL`; `BACKEND`; the open
project in localStorage (`mint:tenant-project`; switching reloads);
`apiBase(path)`/`apiUrl(path)` — account paths (`auth|org|projects|invitations`)
at the tenant API root, everything else at `/p/<projectId>`; `pagePath(route)`
— tenant tables at **`/t/<route>`** (the panels are one app: a project route
named like an admin page — `/invoices`, `/clients` — would open that page). The
token name defaults to `MINT_TENANT_TOKEN` in the tenant panel.
- `mainApi` uses a per-request baseQuery over `apiUrl`; media uploads/downloads
  too (`pages/media/utils.ts`). `SessionGuard` also signs out on
  `ORG_ACCESS_REVOKED`.
- `src/components/library/tenant/`: `useWorkspace` (self → organization,
  organizations, role, permissions, projects, open project, stale project),
  `openProject`/`leaveProject`, `can` (mirror of backend `grants`),
  `WorkspaceSwitcher` (navbar: projects, all projects, organizations, new
  organization; switching org trades the token), `PanelGuard` (tenant panel:
  admin-only pages → home, a stale project is forgotten; admin panel: `/org`,
  `/t` → home), `ProjectsBoard` (home with no project, and `/projects`; new
  App/Website dialog, archive/restore, delete with type-to-confirm when it has
  data), `onboarding.ts` (answer lists, in step with the backend enums),
  `pages.ts` (ADMIN_ONLY_PAGES, TENANT_ONLY_PAGES).
- Pages: `/auth/register` → two-step sign-up (account + organization, then
  business questions) in the tenant panel; login footer links to it;
  `/auth/accept-invitation/[token]` → tenant flow; `/org/members`,
  `/org/roles`, `/org/settings`, `/org/new`; `/t/[slug]` table page; `/`
  without a project → ProjectsBoard, with one and no dashboard → an empty state
  linking to the dashboard builder; `/projects` → ProjectsBoard.
- Links that built `/<route>` now use `pagePath` (create/edit pages, table
  heading crumbs and row menu, create/editor navs, dashboard widgets, record
  view crumbs).
- Tenant polish: footer without Support/Status/Report Issue; sidebar brand =
  organization name; Settings hides the signature card; "Build a feature" and
  "Build with AI" hidden in projects (empty features list points to Connect
  your AI); notifications bell hidden.
- `next.config.mjs`: `distDir` from `NEXT_DIST_DIR` (both panels in dev).
  `.claude/launch.json`: `tenant` (:3001 → backend-test :5001/tenant/api) and
  `admin-test` (:3002 → :5001/admin/api).

**Backend for the panel**: `GET /tenant/api/sidebar/:platform/:type` (Home +
Organization section, no project); the project sidebar = project sections
(hrefs `/t/<route>`) + `tenantNav` (Build: Models, Pages, Sidebar, Dashboard,
Media, Connect AI; Organization: Projects, Members, Roles, Settings — each per
permission). `buildSidebar(permissions, can)` extracted from getAdminSidebar
(a section title now goes on the first *visible* item — it used to vanish when
the first item was permission-hidden).

**Verified in the browser** (tenant panel :3001): sign-up with the questions
(answers stored on the organization), landing on the organization home with
the Organization sidebar and switcher, creating a project from the dialog
(opens it: Build + Organization sidebar, empty dashboard), the model builder
inside the project (0 models). Admin-test (:3002): login, self, sidebar,
builder/models, notifications — all at `/admin/api`, 200. A model + record
created through the tenant API from the panel tab; `/t/deals` loads its route
and config. **Not verified**: clicking through tables/forms/builders in the
tenant panel — the browser pane went hidden and the page stopped rendering;
re-run with the pane visible.

## 2026-10-02 — WO-10 Tenant MCP
- `library/controllers/mcp/mcp.router.ts`: `makeMcpRouter(authenticate)`; the
  `Caller` now carries `page(route)`/`link(path)` (the links tools return),
  `allows(permission)`, `builder(scope)` and an optional tenant `scope` — the
  whole JSON-RPC batch runs `runInScope(scope)` when present. The default
  export is the admins' `/mcp`, unchanged (admin role, `view-/edit-builder`,
  admin URLs).
- `routes-tenant/mcp.router.ts` at **`/tenant/mcp`** (and `/tenant/mcp/emk_…`,
  mounted before the request logger like `/mcp`): the key is looked up across
  scopes (`runUnscoped`) and must have an organization and a project; it acts
  as the member who made it with their organization role (`build` for the
  read/build scopes, `view-<route>`/`data:*` for `query_records`); refused when
  the member left, the organization is off, or the project is deleted or
  archived. Links point at the tenant panel (`/t/<route>`).
- Keys are made in the project (`/tenant/api/p/:id/builder/api-keys`,
  `manage-api-keys`); they're ApiKey documents stamped with the project's ids,
  so the admin `/mcp` (no scope → `organization: null`) never finds them, and
  `/tenant/mcp` refuses admin keys (no project).
- Admin repo: the Connect your AI page shows `/tenant/mcp` in the tenant panel.
- Verified: `scripts/tenancy-smoke/mcp.mjs` 19/19 — create a key (secret once,
  listed only in its project), initialize, tools/list, list_models (only the
  project's models), plan_feature + build_feature (Ticket → the project's
  Client, link `/t/tickets`), records readable through query_records, the
  model absent from the org's other project, a project key → 401 on `/mcp`, an
  admin key → 401 on `/tenant/mcp`, the admin MCP lists no tenant models or
  internal names, revoke → 401.

## 2026-10-02 — WO-11 Public API, project customers, login widget
- `ModelDefinition.publicApi { enabled, actions[list|get|create|update|delete],
  auth none|customer, ownerOnly }`; Joi `PUBLIC_API` in models.controller;
  `PUT /builder/models/:id/public-api` (projects only — 404 for the super
  admin; owner-only needs `auth: customer`; at least one action when on;
  bumps the version so the model recompiles). A model with its public API on
  gets a `customer` path (ref ProjectCustomer, indexed) — not in its settings,
  so the panels' tables ignore it.
- `library/models/tenancy/projectCustomer.model.ts` (`projectcustomers`,
  tenantScoped, unique {organization, project, email}, bcrypt, tokens
  `{_id, kind:'customer', project, v}` for 30 days, `tokenVersion` to sign every
  device out) + `projectCustomer.settings.ts` (Customers table; password and
  tokenVersion excluded).
- `routes-public/` mounted at **`/public`** (CORS open app-wide; `Cross-Origin-
  Resource-Policy: cross-origin` so other sites can load the widget):
  `GET /public/widget.js` (routes-public/widget.ts — `[data-mint-login]` card,
  `window.MintAuth { ready, user, token, fetch, signIn, signUp, signOut,
  onChange }`, token per project in localStorage, inline styles, light/dark);
  `/public/api/:publicSlug` → the project (active, org active) in its scope:
  `GET /` (public models + fields), `/auth/register|login|me|logout-everywhere`,
  and per model list (page, limit ≤ 100, sort, `?field=value` filters on
  simple kinds) / get / create / update / delete — only enabled actions (else
  404), `auth: customer` → 401 `customer_required` without a token of this
  project, owner-only → stamped and filtered by the customer, only the model's
  fields in and out (+ _id, code, createdAt, updatedAt), references populated
  by their display field, formulas stripped from input and computed from the
  route's (published or generated) settings, Mongoose validation → 400.
  Rate limits: 300/min per IP on the API, 40/15 min on customer auth.
- Project router: `/customers` (defineRoutes over ProjectCustomer, `build`;
  POST refused — customers sign up themselves).
- Project delete now also removes its customers, folders and files (S3 objects
  only when no scope references them).
- `TENANT_RESERVED_ROUTES` narrowed to the tenant API's own paths (+ action
  words) — the admin's page names (orders, payments, users…) are free for
  projects, whose tables live at /t/<route>.
- `handle` (tenancy.function) keeps a status the handler set (201 on create).
- Verified: `scripts/tenancy-smoke/public.mjs` (all pass) — public slug,
  Products open list/get, owner-only without customer auth refused, Orders for
  customers + owner-only, platform models 404 on public-api, public info, list
  sorted with only model fields, get, disabled action 404, model without API
  404, unknown project 404, sign-up/login/wrong password/me, 401 without a
  customer, create with the formula computed (37.5) not taken from input, model
  validation 400, populated item, another customer sees 0 / can't open or
  delete, update recalculates (50), sign out everywhere, customer token → 401 on
  the tenant and admin APIs, tenant Customers table (no passwords, not in the
  other project), internal fields kept in the panel, widget.js served with
  CORP cross-origin. Full suite (admin, tenant-auth, projects, models, media,
  mcp, public) and route parity (0 problems) re-run green.

## 2026-10-02 — WO-18 Website projects
- `library/functions/websiteKit.function.ts`: `WEBSITE_KIT` — one feature plan
  built with `buildFeature` (all or nothing) when a **website** project is
  created (`projectHooks.onCreated`, registered by importing the module from the
  projects router):
  - `SiteSettings` `/site-settings` — AGS GlobalSettings (site name, logo,
    favicon, footer, colours, font, contact, map, socials, default SEO,
    feature switches).
  - `WebPage` `/pages` — name, path (unique), status (draft/published/
    archived), template, parent (self), showInMenu, priority.
  - `PageSeo` `/seo` — AGS Seo: page (→ WebPage, required), title, description,
    image, keywords, tags, canonical, noIndex.
  - `WebContent` `/web-contents` — the AGS Content model (the same fields,
    form sections and table as the super-admin WebContent built earlier),
    except AGS's fixed `pageName` list became a `page` reference (→ WebPage)
    — the link on the "many" side, so a page's detail shows its contents tab.
    `articles` (AGS Article) is left out — no such model in a project.
  - The four models' public API starts as list/get, open (the site reads them).
- Site API (routes-public, website projects only — 404 otherwise):
  `GET /public/api/:slug/site` (first settings record + menu of published,
  in-menu pages by priority) and `GET /public/api/:slug/pages/by-path?path=/x`
  (a published page, its SEO, its visible published contents by priority).
  Both read the kit routes; a site that removed them uses the per-model API.
- Verified: `scripts/tenancy-smoke/website.mjs` all pass — kit models and their
  read-only public API, Website sidebar section links `/t/...`, unique paths,
  /site settings + menu order, a page with SEO and only visible published
  contents in order with card rows, draft page 404, page without SEO, per-model
  filter, writes 404, /site 404 for an app project. projects.mjs updated (a
  website project now counts its 4 kit models).

## 2026-10-02 — WO-19 Website analytics (backend)
- `library/models/tenancy/websiteEvent.model.ts` (`websiteevents`, tenantScoped,
  TTL 400 days, indexes {project, createdAt}, {project, type, path, createdAt}):
  type pageview|click|event, name, path, title, referrer, referrerHost, utm*,
  sessionId, visitorId, device, os, browser, country/code, city, element, props.
- `routes-public/track.ts` → `GET /public/track.js`: page views on load and on
  client-side navigation, outbound-link and `[data-track]` clicks,
  `MintAnalytics.track(name, props)` / `.pageview()`; no cookies (visitor id in
  localStorage, session id in sessionStorage); batches via sendBeacon
  (text/plain); off with `data-no-track` or Do Not Track.
- `POST /public/api/:slug/track` (website projects; 120/min per IP): parses
  text/plain or JSON, drops bots and events from sites not in the project's
  `domains` (www. and subdomains match; localhost in development; any site when
  no domains are set), ≤ 20 events a batch, device/browser/OS from the UA,
  place from `locate()` (GEOIP), referrerHost blank for internal/direct, custom
  props flattened (≤ 20 short values). Answers 202.
- `routes-tenant/analytics.router.ts` at `/tenant/api/p/:id/analytics`
  (`view-analytics`): `/summary` (page views, visitors, sessions, pages per
  session, bounce rate, and the previous period), `/timeseries` (every day in
  the range), `/top?dim=paths|referrers|devices|browsers|os|countries|clicks|events`.
  Range defaults to 30 days, at most 400.
- Tenant sidebar: an **Audience** section — Analytics (websites, view-analytics),
  Public API and Customers (build). Project delete also removes its events.
- Verified: `scripts/tenancy-smoke/analytics.mjs` 21/21.

## 2026-10-02 — WO-16 Super-admin oversight
- `library/models/tenancy/oversight.settings.ts`: settings + configs for
  `organizations` (owner, plan, active, the sign-up answers as dotted
  `onboarding.*` fields with industry/heard-from filters; detail page with an
  "About the business" section and a Projects tab over `tenant-projects`),
  `tenant-users` (password, backup codes, reset token excluded) and
  `tenant-projects` (organization, kind, public slug, domains, active).
- `routes-admin/admin.router.ts`: `/organizations`, `/tenant-users`,
  `/tenant-projects` via defineRoutes; create, delete and copy answer 404
  (`notAllowed`) — tenants are made by signing up. Switching an organization or
  user off signs them out on their next request (tenantProtect); a project off
  = archived.
- Admin `preferences` keys: organizations, tenant-users, tenant-projects.
- `scripts/seedTenancyAdmin.js`: permissions (view/edit) and a "Tenants"
  sidebar section with the three tables. **Run on the scratch DB only** — on
  the shared database it's a deploy step (`npm run build && node
  scripts/seedTenancyAdmin.js`).
- The admin panel's generic `[slug]` page serves the three tables; nothing
  admin-side had to be written.
- Verified: `scripts/tenancy-smoke/oversight.mjs` 16/16; the full smoke suite
  (admin, tenant-auth, projects, models, media, mcp, public, website, analytics,
  oversight) green; route parity 73 routes / 301 responses, 0 problems.

## 2026-10-02 — WO-15/19 UI, WO-17 guide and tests, deploy notes
- Admin repo (`faa3c7a`, `c367429`): `/analytics` (stat tiles vs previous
  period, page views per day, top pages/referrers/devices/countries/clicks/
  events), `/public-api` (per model switch, actions, who may call it,
  endpoints, widget/tracker/site API snippets), Edit on project cards (name,
  description, domains), `/docs/tenancy` guide in GUIDES with "How this works"
  links on the tenant pages (`tenant/GuideLink`). `next build` passes for both
  panels.
- Backend: `scripts/tenancy-smoke/run-all.sh` — all 11 scripts green (org-2 by
  hand); `DEPLOY.md` (Heroku vars, the index migration, the oversight seed,
  the tenant panel's Vercel env); README §5 "Where things are".
- Still to do after deploying (DEPLOY.md §3): a browser click-through of the
  tenant panel. Follow-ups (WORK_ORDERS): per-record access for tenant models,
  plans/limits, custom domains, OAuth for MCP, tenant data export, deleting an
  organization, tenant notifications.

## 2026-10-02 — WO-20 User guides, and fixes found writing them
- Admin: `/user-docs` (home + 16 guides, public, no login), built on the
  shared docs pieces — `docs/_components/prose.tsx` (Section, P, C, A, List,
  Note, Terms, CodeBlock, useHashScroll), `GuideCard.tsx` (moved out of the docs
  home), DocsNavbar/DocsShell take a `nav`, GuideHeader an `icon`.
  `panel.ts docsPath` maps /docs links to user guides in the tenant panel; used
  by every shared screen's guide link (builder, model builder, sidebar and
  dashboard builders, media, settings/2FA, login 2FA step, theme modal, bulk
  upload, terms, site shell). DocsShell redirects /docs pages to their user
  guide in the tenant panel (before AuthWrapper); PanelGuard does too and
  skips the account lookup on /user-docs. `/docs/tenancy` removed; the admin
  docs list the user guides as a card.
- Admin, tenant panel: the model builder's Access panel is hidden (the
  backend already refuses per-record access in projects, D12); the route
  builder's "Source for every route" panel and per-route Source panel are
  hidden (they answer 403 to tenants), the tab reads "Versions".
- Backend fix: a public model's owner path was `customer`, which replaced a
  tenant field of the same name (an order's `customer` link to their own
  Customers model) whenever the public API was on. Now `_customer`
  (`dynamicModels.function.ts`, `routes-public/public.router.ts`).
  `public.mjs` gains a model field named `customer` and checks it survives.
- Verified: smoke suite `run-all.sh` green on a fresh scratch DB (11 scripts;
  org-2 by hand as before); `tsc --noEmit` clean in admin; in the browser, the
  tenant panel's /user-docs pages render signed out, `/docs/builder#mcp-keys`
  → `/user-docs/connect-ai#mcp-keys`, `/docs/builder#table-upload` →
  `/user-docs/pages#table-upload`, `/docs/two-factor#passkeys` →
  `/user-docs/account#passkeys`; the admin panel's /docs unchanged. A script
  check: every in-app guide anchor and every guide-card topic exists in its
  user guide (only `all-sessions`, from the admin-only Sessions page, has none).

## 2026-10-02 — WO-21–24 Standard roles, project access, media library, several organizations
Decisions D14–D17 (README).
- **WO-21** `tenantPermissions.function.ts`: `ORG_PERMISSIONS` (with `group`)
  led by `records:view|create|edit|delete`; `normalizePermissions` (old
  `data:*`/`data:view` → record keys, per-model keys dropped); `grants` maps
  `view-|create-|edit-|delete-<route>` onto them and `build` onto media
  (`*-image`). Member = four record keys + `create-projects`. Applied in
  tenantProtect (`req.permissions` normalized), `selfPayload`, the MCP key
  check; roles API accepts old keys and saves them normalized,
  `/org/permissions` returns the grouped list only. Customers follow the record
  keys (were `build`); tenantNav shows Customers on `view-customers`.
- **WO-22** OrganizationMember/OrganizationInvitation `allProjects` +
  `projects[]`; `opensAllProjects`/`projectAccessFilter`/`canOpenProject`
  (tenancy.function). Enforced in projects list/get/put/delete, `/p/:projectId`,
  `auth/self`, tenant MCP keys. New project → added to a limited creator's list;
  deleted project → pulled from members and invitations. `PUT /org/members/:id
  { role?, allProjects, projects }`, invitations take and carry the same.
- **WO-23** `TenantProject.mediaScope` (`project` | `organization`), set on
  create/edit, in `publicProject`; project router `mediaLibrary` runs
  `/upload`, `/media`, `/files` in `{organization}` when shared.
- **WO-24** TenantUser `emailVerified` + hashed 6-digit `emailVerifyCode`
  (10 min, 5 tries); `POST /auth/verify-email/send`, `POST /auth/verify-email`;
  reset-password by email and any invitation join set it.
  `/tenant/api/invitations/for-me` (GET, `:id/accept` → token in that org,
  DELETE = decline) — verified emails only (`email_unverified` 403).
  `joinFromInvitation` shared by every path; the emailed link joins in one
  click for a signed-in invitee (`signedInTenantUser`, protect middleware).
- Admin: Roles editor = Records (four switches) / Projects / Organization, role
  summaries; `tenant/ProjectAccessPicker` in the invite dialog and a member's
  "Projects for …" dialog (row shows "All projects" / "1 project: Shop");
  project dialog "Media library" segment; `tenant/Workspaces` on Projects
  ("Invitations for you" with verify-by-code, "Your organizations" with
  Switch); accept page one-click for the signed-in invitee and shows the
  projects; media root named after its library (`useMediaRoot`); sidebar
  builder: "Only people who can view records" (no per-page permission picker
  in projects). User guides updated (organization: project access, when
  you're invited, roles; projects: media library; records, models, media,
  sidebar, analytics, connect AI, FAQ, getting started).
- Verified: new `scripts/tenancy-smoke/access.mjs` 35/35 (in run-all.sh);
  full suite green incl. org-1 (old keys normalized) and media (grouped
  permissions); org-2 by hand 28/28 against the new join code; by hand from
  the dev mail log: a real verification code verifies, the emailed link joins
  in one click signed in and still needs the password signed out. Browser
  (headless, agent-browser, the pane being hidden): Projects for a
  View-only member limited to Shop (only Shop, both organizations listed),
  Members (access lines), Invite (All projects / Only these), New role
  (records first), Edit project (Media library). `tsc` clean in both repos.
- No data migration: new fields default to today's behaviour (all projects,
  project media); old role keys are read as before and cleaned on save.

## 2026-10-02 — Tenant panel: landing page, own token, Files section, forms in a drawer
- **Landing page** (admin `a9c533a`, main): the tenant panel's `/` is a public
  landing page (`src/app/_landing`) — sign up / sign in, or a Dashboard button
  when signed in; the dashboard moved to `/dashboard`. `HOME` (panel.ts) is the
  only home link/redirect; the sidebar's `'/'` goes through `homeHref`. The
  super-admin panel's `/` is unchanged.
- **Token key**: the tenant build always uses `MINT_TENANT_TOKEN`
  (+ `MINT_TENANT_REFRESH_TOKEN`); `NEXT_PUBLIC_TOKEN_NAME` only sets the
  admin's. `useAuth` treats the `'null'` left by signing out as signed out.
- **Files section**: `tenantNav` shows *Files → Media library* (`/images`) to
  anyone granted `view-image` (records:view or build), before Audience; Media
  is no longer under Build. Smoke: `models.mjs` checks it.
- **Forms**: `useModalLayout` always returns `drawer` in the tenant panel (no
  self query); Settings hides *Form layout* there. Guides (account, records,
  media, getting-started) updated.
- Verified: smoke suite all green; headless browser — sign-up lands on
  `/dashboard`, landing header flips Sign in/Sign up ↔ Dashboard, sidebar shows
  Files → Media library and opens `/images`, tenant Settings has no Form layout.

## 2026-10-02 — Model names are the project's own
- **Cause** of "a model named Client already exists" in projects: databases
  older than multi-tenancy keep the global unique indexes on
  `modeldefinitions.name/route` (and route/key/slug on routesettings,
  routeconfigs, dashboardconfigs, folders) until `migrateTenantIndexes.js`
  runs, so a project's `Client` hit the platform's `Client`, or another
  project's. The scratch DB was created with the scoped indexes, so local
  tests never saw it.
- **Fix**: `ensureTenantIndexes()` (library/functions/tenantIndexes.function.ts)
  runs after the DB connects (server.ts): creates the scoped unique index, then
  drops the global one. Verified on a throwaway DB seeded with the old indexes:
  before → E11000 on `{name: "Client"}`; after → two projects' Client both save,
  a second Client in one project is still refused; a second run is a no-op.
- **Mongoose names**: tenant models are `T<projectId>_<Name>`; four places
  looked a model up by its plain name (`mongoose.models['Client']`), which in a
  project is the platform's model — bulk import links, MCP query_records
  filters/populate, dashboard stats labels, the record view's related lists.
  All now go through `scopedModel()`. Smoke: import links "Acme Ltd" to the
  project's own Client.
- **Names vs addresses**: in a project, `checkAvailability` numbers the name
  and the address apart — a name is numbered only when the project already has
  it; an address only when it's one of the project's own (`/customers`…). A
  Customer model stays `Customer` at `/customers2`. Smoke checks it.
- **MCP**: in a project, `describe_platform` says names belong to the project,
  to name models plainly and never prefix or number them to dodge a clash.
- Smoke suite all green (after a backend restart — repeated runs hit the
  sign-up rate limit, 429).

## 2026-10-02 — Project addresses: /<project>/<page> (D18)
- **Admin**: `src/proxy.ts` (Next 16 proxy) — in the tenant build, a first
  segment that isn't one of the app's pages is a project (publicSlug):
  `/acme-store` → /dashboard, `/acme-store/clients` → /t/clients,
  `/acme-store/clients/<id>` → /view/clients/<id>, `/acme-store/<project page>…`
  → that page (rewrites; the address stays). The page list comes from
  `src/app`'s folders at build time (next.config.mjs → NEXT_PUBLIC_APP_PAGES).
  A project page with no project in its address redirects into the
  `mint_project` cookie's project (the tab in front sets it), so hard-coded
  links like `/dashboard-builder` still land in the right project.
- panel.ts: `getProjectSlug()` (from the address; replaces the localStorage
  project), `projectHref()` / `projectPagePath()`, `rememberProject()`;
  `apiBase` calls `/p/<publicSlug>`; `pagePath`, sidebar/search links and
  record links (`/view/…`) go through `projectHref`. `openProject(slug)` opens
  `/<slug>`; leaving, switching organization and signing out clear the cookie.
- **Backend**: `/tenant/api/p/:project` accepts the publicSlug or the id;
  new publicSlugs skip the panel's page names (`PANEL_PAGES`); tenant MCP page
  links are `/<publicSlug>/<route>`; `images`, `public-api`, `t` reserved as
  model routes.
- Verified in a headless browser (local test account, projects Shop and
  Blog): opening Shop → `/url-co-shop`; sidebar links all prefixed; the
  hard-coded `/dashboard-builder` link → `/url-co-shop/dashboard-builder`;
  `/url-co-shop/clients` lists Shop's record; `/url-co-shop/clients/<id>` shows
  it; a second tab at `/url-co-blog` is in Blog while the first, reloaded,
  stays in Shop; an unknown `/nope-nothing` → /projects. API: the slug and the
  id both work, Blog can't see Shop's model (404).

## 2026-10-02 — WO-29…32: project cache, MCP dashboard, per-record access, API reference + tester
- **WO-29** (admin `mainApi.ts`): `serializeQueryArgs` puts the tab's project
  in every cache key — a client-side move from a project to /projects kept the
  project's sidebar sections. Verified: Shop → Projects shows Home +
  Organization only.
- **WO-30** (backend `mcp.router.ts`): `get_dashboard`, `update_dashboard`
  (replace|append; `normalizeWidget` + every route/field must exist; nothing
  saved on any problem). Instructions mention them. Smoke (`mcp.mjs`): saves
  2 widgets, refuses an unknown field, reads them back, another project's
  dashboard untouched.
- **WO-31** (D19): `dynamicModels.function.ts` — owner/access ref `TenantUser`
  in projects, `recordAccessMiddleware` mounted for tenant models, no
  notifications plugin in projects, Owner filter model `access-users`;
  `models.controller.ts` no longer refuses access in projects;
  `tenancy.function.ts` `projectPeople()`; `project.router.ts`
  `/access-users`(+`/:id`); `getFilters.controller.ts` fills the Owner filter
  from it; `public.router.ts` only `privacy: 'public'` records, site creates
  are public. Admin: the Access panel shows in projects (project wording);
  Models guide `#models-access`. Smoke (`access.mjs`, 10 checks): owner sees
  3, Vera (shared) sees shared + public, not the owner's (404); access-users
  lists Shop's people and leaves Vera out of Vault's; Owner filter options;
  public API returns only the public record; a site-created record is public.
- **WO-32** (admin `public-api/_components/`): API reference from
  `GET /public/api/<slug>/` and a tester. Verified in the browser: 8
  endpoints listed for Clients + sign-in; Try → `GET /clients` → 200 with
  Shop's record.
- Smoke suite all green. `WORK_ORDERS.md` gained a Handoff section and
  WO-25…33 (WO-33, the AI-built website, is next).

## 2026-10-02 — WO-33 A website built by an AI through the MCP
- New MCP tools (`library/controllers/mcp/website.tools.ts`), website projects
  only unless noted: `describe_website` (steps, the kit's fields, the site API
  with this project's address, a Next.js recipe), `get_site`,
  `update_site_settings` (upserts the first SiteSettings record; `domains`
  needs manage-projects), `upsert_page` (page by path, its PageSeo, its
  WebContent blocks by slug in order — priority (n−i)·10; `removeOthers`
  archives dropped blocks; everything validated before any save, created docs
  rolled back on a save failure), `upload_media` (any project; URL or base64 →
  webp except svg/ico/gif, S3 + File in the project's or organization's
  library; http(s) only, private addresses refused in production, redirects
  re-checked, 10 MB), `create_records` (any MCP; built models; links by id or
  name; `matchOn` upserts; formulas applied; per-record-access models get
  privacy public), `set_public_api` (projects), `site_snippets`.
- `mcp.router.ts`: `ToolDef.only` ('project' | 'website') filters tools/list
  and tools/call; `Caller.project` (tenant MCP sets it); website paragraph
  added to the initialize instructions; build_feature's schema takes a
  per-step `publicApi` (applied after the build, in step order).
  `namingFields`/`refIds` moved to `mcp/records.helpers.ts`;
  `PUBLIC_API` exported from models.controller.
- Optional env `PUBLIC_API_URL` (DEPLOY.md).
- Admin: user guide /user-docs/websites#ai-site "Build your site with AI";
  connect-ai's tool table lists the new tools.
- Verified: `scripts/tenancy-smoke/website-mcp.mjs` (in run-all.sh) — tools
  offered per project type; settings, 2 pages with SEO and blocks, a Product
  model with publicApi filled by create_records (matchOn), all read back
  through /site, /pages/by-path and /products; a panel edit shows on the site
  API; a rebuild updates without duplicates and archives a dropped block;
  refusals change nothing. Full suite green. Real S3 upload not run (opt-in).

## 2026-10-03 — WO-34 Website workspace, and three bugs
- Bugs (user reports):
  - Contents and SEO tables answered "Cast to ObjectId failed … at path page":
    `middleware/filter.middleware.ts` read the paging `?page=1` as the kit's
    `page` reference (the sortable branch skipped the reserved names). Bare
    reserved keys are now never fields; `page_in` still filters.
  - Home opened another project's dashboard: admin `src/proxy.ts` sent a bare
    `/dashboard` to the last-project cookie. `/dashboard` alone is now always
    the organization home (a project's dashboard is `/<project>`).
  - Accepting an invitation as a new account failed with "name is not
    allowed to be empty" when the invitation carried a name: the form showed
    it but sent its own empty state
    (`app/auth/accept-invitation/[token]/_components/TenantAcceptInvitation.tsx`).
    Verified in a browser: the invitee joined with only the invited project.
- Site setup on `TenantProject.site` (`library/functions/siteConfig.function.ts`,
  Joi-checked, merged per section): tracking (MINT analytics on/off, GA4,
  GTM, Google Ads, Meta/TikTok/LinkedIn pixels, Clarity, Hotjar), code (head,
  body start/end), SEO (indexing, sitemap, robots rules, main domain, Google
  and Bing verification), redirects, response headers. Tenant API
  GET/PUT `/site-config` (build; domains need manage-projects),
  GET `/site-overview` (settings, pages with SEO/blocks, checklist).
- Site API: `/site` adds `config`; `/site/tags`, `/site/robots.txt`,
  `/site/sitemap.xml` (published pages minus noIndex; `?origin=`).
  `/public/track.js` fetches /site/tags and injects every tag and the custom
  code (scripts recreated so they run; pixels re-fire on client navigation);
  `data-no-tags` leaves them to the site.
- MCP: `update_site_settings { config }`, get_site shows it, describe_website
  explains robots/sitemap/redirects/headers.
- Admin: `/site-setup` (tabs General = the Site settings record, Tracking,
  Code, SEO & indexing, Redirects & headers, Domains; ?tab= deep links),
  `WebsiteOverview` at the top of a website project's dashboard (30-day
  traffic, setup checklist, pages), sidebar section "Site" (Site setup,
  Analytics — Analytics left Audience), guide sections in /user-docs/websites.
- Verified: full smoke suite (13 new checks); headless browser: overview,
  Tracking save → /site/tags, General save → /site, Home stays on the
  organization, Contents table loads. Dev note: with three Next dev servers
  the machine hit load 118 and pages took minutes; stop admin-test when not
  needed. A background tab was seen requesting /auth/login in a loop once —
  not reproduced; watch for it.

## 2026-10-03 — WO-35 New-project wizard
- A new project opens on `/<project>/get-started` (admin `app/get-started`,
  'get-started' in PROJECT_PAGES; ProjectsBoard → openProject(slug,
  '/get-started')). The empty project dashboard links to it.
- App: starter templates — `library/functions/starterTemplates.function.ts`
  (Clients & invoices with line items and formulas, Projects & tasks, Leads
  pipeline, Products & stock), `GET /builder/starters`, `POST
  /builder/starters/:key` (build permission; planFromAi + buildFeature, all
  or nothing; a taken name refuses the whole template) — or the model wizard,
  or Connect AI.
- Website: brand (name, logo, favicon, colour → Site settings), home page
  (published `/`, its SEO and a `hero` block — updated when they exist),
  go live (domain if manage-projects, GA4 → /site-config), then links to AI
  and the overview.
- Guide: /user-docs/projects#get-started.
- Verified: smoke (models.mjs: 9 starter checks incl. invoice totals/codes);
  full suite green; admin and backend typecheck.

## 2026-10-03 — WO-36 History in every project, WO-37 notifications
- History: `routes-tenant/history.router.ts` (GET /history ?model&action&user
  &from&to&search&page&limit up to 1000; /history/facets;
  /history/g/document/:id for the record page's History tab) — view-history.
  `recordHistory` keeps project models' plain names; old entries are cleaned
  on read. `recordProjectEvent` (projects only) logs model built/changed/
  deleted, feature and template builds, public API on/off, site setup saves.
  Admin `app/activity` (filters, by day, before → after, Open), sidebar
  Activity → History, guide /user-docs/projects#history.
- Notifications: `TenantNotification`, `tenantNotify.function.ts`,
  `/tenant/api/notifications`; events in org.router (invitation to an
  existing account, joined, member changed), the access plugin for project
  models (record shared), public.router (site-created record, customer
  sign-up → projectAudience). Admin: bell + /notifications in the tenant
  panel, icons per type, organization name on each; guide
  /user-docs/account#notifications.
- Verified: activity.mjs (25 checks) in run-all.sh, full suite green; headless
  browser: History page and the bell render in a project.

## 2026-10-03 — WO-38 Website settings record
- New `WebsiteSettings` model (one per project, tenant-scoped, unique
  org+project) replaces the website kit's "Site settings" table and
  `TenantProject.site`: identity, contact, social, SEO, tracking, server-side
  tracking + secrets (`select:false`), named head tags, redirects, headers,
  last site check. Old data is copied in on first read (`loadSite`).
- Backend: `models/tenancy/websiteSettings.model.ts`;
  `functions/siteConfig.function.ts` (rewritten), `serverTracking.function.ts`
  (Meta CAPI, GA4 MP), `siteCheck.function.ts`; `routes-tenant/site.router.ts`
  (site-config GET/PUT returns `legacy` table info, POST /site-config/check);
  public router (/site, /site/tags, /track eventIds + CAPI forwarding, leads
  and sign-ups forwarded); track.js (Pinterest, X, Snap, favicon, eventID,
  fbp/fbc, `MintAnalytics.headers()`); MCP website tools write through
  `saveSite`; website kit = Pages, SEO, Contents.
- Admin: `/site-setup` tabs of self-saving cards (General with legacy-table
  notice, Contact & social, SEO, Tracking, Server-side, Code, Redirects &
  headers, Domains, Check the site); tenantApi types + `checkSite`; get-started
  and WebsiteOverview use the new shape; /user-docs/websites sections
  site-contact, site-seo, server-side, site-check.
- Verified: `tsc --noEmit` both repos; all 14 smoke suites on a fresh scratch
  DB; headless agent-browser walk of every tab, adding a tag through the Code
  dialog (stored as `bodyEnd`), and Remove the table on a project with the
  old Site settings table (definition gone, settings kept, notice gone).

## 2026-10-03 — WO-39 Password fields, searchable dropdowns, code prefix
- Model builder kind **Password**: encrypted at rest (AES-256-GCM,
  `SECRET_ENCRYPTION_KEY`), `select: false`, stripped from every response;
  revealed per record with `POST /<route>/:id/reveal` after the person
  re-enters their own password. Files: backend
  `functions/secretFields.function.ts`, `controllers/crud/revealSecret.controller.ts`,
  `dynamicModels.function.ts`, `builder/models.controller.ts`,
  `routes-admin/common/router.ts`, `controllers/common/updateDocument.controller.ts`,
  `recordHistory.function.ts`, AI prompts; admin `cl/RevealSecret.tsx`,
  `store/services/secretApi.ts`, table cell + view row `secret`, `modelKinds.ts`,
  `FieldsEditor.tsx`, `VPassword.tsx`.
- `cl/Dropdown.tsx` searchable (default over 10 items).
- Code prefix: suggested from the title when codes are switched on; the
  placeholder no longer looks like a value. (The backend was correct.)
- Verified: smoke `secrets.mjs` + all 15 suites; super-admin reveal by API;
  headless agent-browser walk (kind search, table/detail reveal, form save).

## 2026-10-04 — WO-39 Password fields made plain (user's call)
- No encryption key needed: Password fields are stored and returned as text
  and shown as dots in the panel with show and copy (`password` type). Removed
  the encryption plugin, `POST /<route>/:id/reveal`, `revealSecret.controller.ts`,
  admin `RevealSecret.tsx`, `secretApi.ts` and the `secret` table/view type.
  History still never records the value. `SECRET_ENCRYPTION_KEY` dropped from
  DEPLOY.md.
- Verified: `secrets.mjs` (rewritten) + all suites; table Show in the browser.

## 2026-10-04 — WO-40 Public API list filters (admin syntax) + docs
- Backend `routes-public/public.router.ts`: list filters `<field>=`,
  `<field>_<op>=` (ne, in, nin, gt, gte, lt, lte, btwn, contains, all),
  date days/moments/shortcuts, `createdAt`/`updatedAt`, `search`,
  multi-field `sort` with `_id` tie-break, `fields`; 400s that name the field;
  archived records excluded everywhere in the public API; `GET /` lists each
  model's `filters`, `search`, `sort`. MCP text (`mcp/website.tools.ts`)
  updated.
- Admin: `public-api/_components/{api.ts,ApiReference.tsx}` (lists block,
  per-list filters table, examples with Try), `user-docs/public-api/page.tsx`
  (8 new sections), `user-docs/_components/guides.ts`,
  `components/library/tenant/GuideLink.tsx`.
- Smoke: `public-filters.mjs` (54 checks: every operator per kind, date
  edges, search, sort, paging, fields, 400s, info, archived); `lib.mjs`,
  `admin.mjs`, `tenant-auth.mjs`, `website.mjs`, `access.mjs`,
  `activity.mjs` take `SMOKE_ROOT` / `SMOKE_MONGO`.
- Verified: `tsc --noEmit` both repos; all 17 suites (`run-all.sh`) on a
  fresh scratch DB (:27998, backend :5011); the Public API page and the
  guide in the browser pane.
- Behaviour changes for live sites: a reference filter with a bad id, a
  non-number for a number, or a non-true/false for a yes/no now answers 400
  (it used to be ignored or matched nothing); archived records disappear
  from the public API.

## 2026-10-04 — WO-41 Marketing website + waitlist
- New `mint-webpage/` (Next 16, Tailwind v4, static): home, workflow,
  product, who it's for, features, AI, developers, use cases, security,
  changelog, about, waitlist, privacy. Log in / Dashboard link to the tenant
  panel (`NEXT_PUBLIC_APP_URL`). Pushed to aiasifistiaque/mint-website `main`.
- Backend: `models/waitlist/` (Waitlist, unique email, status
  waiting/invited/joined/declined), `controllers/waitlist/joinWaitlist.controller.ts`
  (`POST /public/waitlist`: Joi, honeypot, one entry per email — re-sign-up
  fills blanks — answers `{ position, already }`, 10 per IP per 15 min),
  admin route `/waitlist` (permission `waitlist`), Admin preferences key,
  `scripts/seedWaitlist.js` (permission + sidebar item next to Leads).
- Verified: backend `tsc`; endpoint by curl on a scratch server (bad email,
  new, second email, re-sign-up update, honeypot, bad team size, CORS
  preflight, admin route 401 without token); the site's waitlist form end
  to end in the browser pane; `next build` (all pages static); mobile width.
- To do: deploy the backend, run `node scripts/seedWaitlist.js`,
  create the website's Vercel project with its env vars.

## 2026-10-04 — WO-41 follow-up: website v2 (backend as a service)
- mint-webpage `9e76ce1` (pushed to mint-website `main`): repositioned as
  backend as a service with the admin panel and back office built in
  (plan: `mint-webpage/docs/CONTENT_PLAN.md`); new `/backend` page; home
  sections for what you build, blocks-or-AI, the stack; dark mode; Manrope
  body font.
- Verified: `next build`; light, dark and phone-width screenshots (headless).
- Waitlist seed run on Atlas `e-mint` (permission + sidebar item).

## 2026-10-05 — WO-42 Public API read-only fields
- Decision D20 (README). `publicApi.readOnlyFields` on ModelDefinition; the
  public router drops those keys from create and update bodies (create gets
  the field's default, update keeps the value); `GET /` marks them and
  formulas `readOnly: true`. Saving with a key that isn't a field, or a
  required field with no default while create is on, answers 400.
- Files: backend `library/models/builder/modelDefinition.model.ts`,
  `library/controllers/builder/models.controller.ts` (`PUBLIC_API`,
  `readOnlyProblem`, `mergedPublicApi`, `updatePublicApi`),
  `library/controllers/mcp/website.tools.ts` (`setPublicApi`,
  `set_public_api`), `library/controllers/mcp/mcp.router.ts` (build_feature
  schema), `routes-public/public.router.ts`, `library/functions/dynamicModels.function.ts`
  (type); templates: `library/controllers/templates/{blueprint,validate,capture,mcp.router}.ts`,
  `library/functions/applyTemplate.function.ts`. Admin
  `src/app/public-api/{page.tsx,_components/{ReadOnlyFields.tsx,ApiReference.tsx,api.ts}}`,
  `src/app/templates/[id]/_components/EndpointsTab.tsx`,
  `src/components/library/store/services/tenantApi.ts`,
  `src/app/user-docs/{public-api/page.tsx,_components/guides.ts}`,
  `src/app/docs/templates/page.tsx`.
- Verified: `tsc --noEmit` both repos; all smoke suites (`run-all.sh`) on a
  fresh scratch DB (Mongo :27998, backend :5011), with new checks in
  `public.mjs` and `templates-preview.mjs`; the tenant Public API page in the
  browser pane (`tenant-scratch` :3011): saved list shown, ticking a required
  field with no default shows the 400 and un-ticks, ticking another saves and
  the reference's create/update bodies name it; `/user-docs/public-api#read-only`
  renders. The studio's Public API tab uses the same component (typechecked,
  not clicked through).
- Behaviour change for live sites: none until a model has read-only fields.

## 2026-10-05 — WO-43 planned: one collection per project
- Planned only, nothing built: decision D21 (README) and WO-43 (WORK_ORDERS)
  — a project's built models share `t_<projectId>` with a `_model` field
  (Mongoose discriminators), a per-model index manager instead of
  `syncIndexes`, the direct collection calls to fix, the
  `collectionName` unique index, and a migration script with dry run,
  re-runs and `--drop-old`.
- Why: Atlas caps Free/Flex at 500 collections and recommends ≤ 5,000 /
  10,000 collections + indexes on M10 / M20–M30; one collection per model
  reaches that at a few hundred projects. Chosen over shared collections for
  every tenant (reasons in D21).
- Scope made explicit (the user, same day): only project models move to one
  collection; super-admin models stay one collection each and their existing
  data, collections and indexes must remain unchanged — WO-43 now says how
  (scope branches, migration selects tenant models only, before/after checks).

## 2026-10-06 — WO-43 One collection per project (built; production not migrated)
- The user: "start with the workorder" (after reviewing the WO-43 PDF).
  Section 11's open points were taken as recommended: `_model` = the model's
  `name`; old collections kept until `--drop-old` (the user's call when);
  production only on the user's yes, app stopped.
- Backend:
  - new `library/functions/projectIndexes.function.ts` — `MODEL_KEY`,
    `projectCollection`, `ownRecordsOf(Model)` (the `_model` filter for
    direct collection calls), the index manager `syncProjectIndexes` /
    `dropModelIndexes` (shared `p_model_*`, per-model `m_<Name>_<field>`;
    never touches another model's index).
  - `dynamicModels.function.ts` — per-project base model
    `T<projectId>__Records` on `t_<projectId>` (discriminatorKey `_model`);
    a project model on `t_<projectId>` compiles as its discriminator
    (`overwriteModels`), any other model exactly as before;
    `inProjectCollection(def)`; unloading removes the discriminator and the
    base; `checkAvailability` in a project: collection `t_<projectId>`, no
    collection listing, names of kept records (`distinct('_model')`) taken;
    `_model` in `RESERVED_KEYS`.
  - `models.controller.ts` — `syncIndexes` → the index manager in a project;
    record counts via `countDocuments`; privacy backfill and formula
    recalculation confined to `{_model}`; delete with data removes the
    model's records (drops the collection only when the project has no
    models and it's empty); delete always drops the model's own indexes.
  - `bulkActions.controller.ts` — undo restores with `_model` (also for
    snapshots without it); merge preview counts and repointing per linking
    model.
  - `modelDefinition.model.ts` + `tenantIndexes.function.ts` —
    `collectionName` unique only among super-admin models
    (`collectionName_platform`, partial `{organization: null}`); boot swaps
    `collectionName_1` for it (partial index first).
  - `projectLifecycle` drops `t_<id>` and old `t_<id>_*`;
    `templateSandbox` room check counts one collection per project;
    `routeRegistry.listModelFields` hides `_model`; MCP duplicate message
    leaves `_model` out; `features.schema.ts` comment.
  - new `scripts/migrateProjectCollections.js` (dry run / `--apply` /
    `--project` / `--drop-old`; refuses before the WO-43 backend has booted,
    and on any project model whose collection isn't `t_<projectId>…`).
- Admin: `RESERVED_KEYS` (`model-builder/_components/modelKinds.ts`), the
  linked record card (`record-link/linked.ts`) and merge compare
  (`CompareRows.tsx`) skip `_model`.
- Smoke: new `collections.mjs` (57 checks) and `migration.mjs` (27 checks) in
  `run-all.sh`; `models.mjs`, `public-filters.mjs`, `templates-preview.mjs`
  updated for the new layout.
- Verified on the scratch DB (Mongo 8.2 :27998, backend :5011): `tsc` both
  repos; every suite in `run-all.sh` passes (`widgets`/`widgets-cart` need a
  fresh server — sign-up rate limit after the earlier suites, unrelated);
  dress rehearsal on the whole scratch DB (12 legacy projects): dry run listed
  43 models, `--apply` moved 43, a re-run moved 0, `--drop-old` dropped 43;
  the records of all 95 project models compared byte-for-byte (minus `_model`)
  identical, every non-project collection's count and indexes unchanged,
  super-admin definitions unchanged; 26 `t_` collections left.
- **Production: nothing run.** Order: deploy the backend → mongodump → dry run
  (record counts here) → stop the app → `--apply` → check → later
  `--drop-old` (DEPLOY.md §1.5). Only on the user's yes.

## 2026-10-06 — WO-44 User docs on their own subdomain
- The user asked: "for the docs, create a new project, the project will be in
  another sub domain." New project `mint-docs/` (MINT Guides) for
  docs.mintapp.shop: the 19 tenant guides from admin `src/app/user-docs/*`
  ported by script. `'use client'` is dropped (every page is static), imports
  are repointed, `/user-docs/x` became `/x`, and links to app screens
  (`/projects`, `/org/members`…) became `${APP_URL}/…`, because `/projects`
  is also a guide's path.
- Adds a home page (first steps, guides by group), a header with search (`/`,
  Cmd K), a footer, light/dark mode, a sitemap, robots and a share image.
  The look is the marketing site's (tokens, logo, light uppercase headings).
- Verified with `tsc`, `next build` (all 26 routes static) and the browser
  pane: anchors, "On this page" tracking, search, app links, dark mode, and
  no horizontal overflow at 390px on every page.
- Not done: the GitHub repo, the Vercel project and domain, the `docs` DNS
  record, and pointing the app's `docsPath()` / marketing site at the new
  domain. Each of these waits for the user.

## 2026-10-06 — WO-44 The app sends guide readers to the docs site
- Admin `next.config.mjs`: `/user-docs` and `/user-docs/:path*` redirect
  (307) to `NEXT_PUBLIC_DOCS_URL` (default `https://docs.mintapp.shop`) with
  the same path, and the browser keeps the `#anchor`. This covers both panels
  and every old link (landing page, GuideLink, bookmarks).
- `panel.ts`: new `DOCS_URL`; in the tenant panel `docsPath()` returns
  the docs site's address. `DocsShell` hands a tenant's `/docs/*` over with
  `window.location.replace`, because `router.replace` can't leave the app.
- mint-docs `GuideNav`: jumps to the `#section` on load, since the browser's
  own jump can be lost while the page hydrates.
- Verified on a tenant dev build (:3344) pointed at the local docs (:3200):
  `/user-docs`, `/user-docs/models` and `/user-docs/public-api` answer 307
  to the docs site, `/user-docs/models#models-fields` lands on
  `/models#models-fields`, and `/docs/two-factor#passkey-qr` lands on
  `/account#passkey-qr`.
- Deploy order: docs site first (DEPLOY.md §2b), then admin/tenant.


## 2026-10-06 — Sign-in and onboarding pages in the website's look
- The user asked for the onboarding pages to look like the marketing website
  (colours and all), keeping their structure. New admin
  `src/components/library/ui/AuthFrame.tsx` holds the website's palette (light,
  plus its neutral-black dark), Outfit with light uppercase headings, the
  brand-gradient pill button, and a deep-ink band (logo, pitch, three points)
  shown from `lg` up; on phones the logo sits above the card. The palette is
  scoped Chakra token variables (`--chakra-colors-*`), so inputs, dropdowns and
  chips inside follow it and colour themes elsewhere are untouched.
- `LoginContainer` is drawn on it, so this covers sign in, sign up, forgot and
  reset password, invitations and preview. It gains `steps` / `step`, and
  sign-up shows "01 Your account · 02 Your business". `TwoFactorStep` uses
  `AuthFrame` + `AuthCard`. Fields, validation and requests are unchanged.
- Verified on a tenant dev build: login, both sign-up steps, forgot password
  and the two-factor email step (login response stubbed in the browser), in
  light and dark, with no overflow at 390px. `/get-started` (inside the panel)
  is not changed.

## 2026-10-06 — First steps: welcome email, first-run guide, simple landing page
- **Welcome email** (`library/functions/welcomeMail.function.ts`, sent from
  `routes-tenant/auth` at sign-up): what MINT is, six steps to a first project
  (create a project, describe your data, add records, shape the panel, invite
  your team, go live), each with its guide on the docs site (`DOCS_URL`), a
  "Build your first project" button to `/dashboard`, the docs link and support.
  Drawn like the website (ink header, numbered steps).
- **First-run guide** (admin `library/tenant/FirstSteps.tsx`). With no project
  yet, the tenant home (`ProjectsBoard welcome`) shows the whole welcome:
  - what MINT is,
  - "Step 1 · Choose what to build": app / website / API cards, each opening
    New project with that kind chosen (`ProjectDialog initialType`),
  - the later steps explained, with points and guide links.

  With a project, it becomes a "Getting started" checklist (x of 6, progress
  bar). It shows on the org home and on every project dashboard, until done or
  hidden. Three steps tick themselves: project created, a model exists, and a
  teammate or invitation exists. The others are ticked by hand, kept in
  localStorage per organization. Steps' buttons open the current project's
  screens. Only for people who can create projects.
- **Landing page** (`app/_landing/Landing.tsx`): replaced the long feature
  page with the basics, in the website's look (AuthFrame now exports
  `SITE_STYLE`, `INK_BAND`, `Wordmark`):
  - a header with Log in / Sign up,
  - a hero,
  - "What you can build" (4 plain cards),
  - "Your first app in four steps",
  - a closing ink band,
  - a small footer (website, guides, terms, privacy, status).

  Signed in, the buttons say Dashboard / Open your dashboard.
- Verified on a private stack (Mongo 27996, backend 5031, tenant 3346):
  - a real sign-up logged the welcome email (example.com address);
  - the first-run page showed for the new organization;
  - "Start an app" opened New project with App chosen, and creating it went
    to Get started;
  - the project dashboard showed the checklist at 1 of 6;
  - the landing page renders signed out and signed in, in light and dark,
    with no overflow at 390px.

## 2026-10-06 — Deleting a project removes its site widgets, carts and payments
- `removeProjectContents` (`library/functions/projectLifecycle.function.ts`)
  deleted the project's documents only from the scoped collections in its
  `SCOPED` list, and five tenantScoped models were missing, so their documents
  outlived the project: `SiteWidgets` (`sitewidgets`), `SiteCart`
  (`sitecarts`), `SitePayment` (`sitepayments`), `SitePaymentSettings`
  (`sitepaymentsettings` — the project's sealed Stripe secret key and webhook
  signing secret) and `DeletedRecord` (`deletedrecords`, bulk-delete/merge
  undo copies). All five are in `SCOPED` now; every `schema.plugin(tenantScoped)`
  model under `library/models` is covered (SitePage/SiteDesign/SiteRelease by
  the site builder's `projectHooks.onRemoved`). Organization-level documents
  have no `project`, so the project-scoped `deleteMany` never reaches them.
- **Payments are deleted, not kept** (the user's call): the orders they point
  to live in `t_<projectId>`, which is dropped anyway; each organization's own
  merchant account (WD6) is the financial record; nothing can show a deleted
  project's payments, and keeping them would keep buyers' emails.
- Not tenantScoped and left as they are: `MailMessage` and
  `TenantNotification` carry a `project` but are organization logs with TTLs
  (180 days / 1 year).
- `payments.mjs` now ends by deleting its project: before, each of the five
  collections has the project's documents; after, none; a second project in
  the same organization keeps its widgets; documents outside any project are
  unchanged.
- Verified on a private stack (Mongo :27987, backend :5041 built to a scratch
  `dist`): `tsc --noEmit` clean; every suite in `run-all.sh` passes (the last
  five re-run after a backend restart — sign-up rate limit, 429).

## 2026-10-07 — WO-45 Tenant panel in its own repo
- `mint-tenant/` (aiasifistiaque/mint-tenant `main`), copied from admin `main` `266cbfd` without the
  super-admin pages; `IS_TENANT_PANEL` fixed on; port 3500; README, `.env.example`, `docs/MULTI_TENANCY.md`.
- Verified: `tsc --noEmit` clean; `next build` passes; signed in as a scratch tenant (private backend :5041,
  Mongo :27997) and opened the landing page, sign-in, projects, a project dashboard, a model table, the
  new-record drawer and the model builder at 1440px and 390px (no horizontal overflow).
- Not deployed; mint-admin unchanged (it still serves the live tenant panel).

## 2026-10-07 — WO-46 Tenant panel in the website's look
- Files (mint-tenant): `src/theme/{palettes,colors.theme,index,recipes,roles,tones,applyTheme}.ts`,
  `src/app/{layout.tsx,globals.css}`, `constants.tsx` (radius, modal button), `nav/Layout.tsx`,
  `nav/sidebar/{Sidebar,SidebarItem,SideDrawer,EditorSidebar}.tsx`, `sidebar-components/{SidebarSection,SidebarBrand}.tsx`,
  `nav/EditorLayoutFetching.tsx`, `nav/Footer.tsx`, `cl/PageHeader.tsx`, `tenant/ProjectsBoard.tsx`, `dashboard/charts.tsx`.
- Verified by screenshots in light and dark (agent-browser) — see WO-45.

## 2026-10-07 — Model page made easier to read (admin + mint-tenant, UI only)
- `/model-builder/[id]` (`ModelEditor.tsx`) is now tabs: **Fields** (with a live `FormPreview` beside the list on xl
  screens and a Page layout link), **Settings** (Basics / Record numbers / Who sees each record), **Connections** (links
  out from reference fields, links in from `referencedBy`), **Advanced** (model name, address, collection, version;
  Turn off / Delete). `?tab=` keeps the tab. One-time intro note (localStorage `model-editor-intro-hidden`), sticky
  "unsaved changes" bar with Undo all / Save, ⌘S, a beforeunload warning, red error counts on tabs.
- `ModelPanels` takes `only` (which panels) and `hideIdentity`; the wizard and FeatureWizard still render all of them.
- `FieldsEditor`: kind picture per row (`KindIcon`), column titles, the key shown as "API name" under the label and
  edited in More → API name, More/Less button, details grouped (In the form, Limits/Length, options, Table and search,
  API name), "Add a field" opens `KindPicker` (type cards) first. Plainer kind hints and key error messages in
  `modelKinds.ts`; link targets show titles only in the tenant panel.
- Records link fixed for the tenant panel (`projectHref('/t/<route>')`; was `/<route>`, read as a project).
- Guides: mint-docs `models` page and admin `/docs/builder` relabelled to match.
- Verified: tsc + eslint clean in both repos; mint-tenant dev rendered `ModelEditorView` on a throwaway mock page (no
  login): all four tabs, add-a-field flow, save bar, light/dark, 375px with no sideways scroll. Not clicked through
  with a real login: signing the browser pane in was refused by the permission check.
- Seen in passing (not fixed): in mint-tenant `next dev`, `/auth/login` 404s — the proxy reads `auth` as a project
  slug (`NEXT_PUBLIC_APP_PAGES` looks empty in the dev proxy).

## 2026-10-07 — Page builder made easier to read, with Preview and colour (admin + mint-tenant, UI only)
- `/builder/<route>` (`RouteEditor.tsx`, now `RouteEditorView` + a thin data wrapper): tabs renamed and coloured by part —
  Table page (teal), Form (orange), Record page (pink), Filters (purple), Fields & rules = settings (blue), Versions
  (cyan); `areas.tsx` holds each part's colour, icon, sentence and guide anchor. Each tab opens with an `AreaIntro`
  banner; overview cards are coloured, clickable, with Change it / Preview. One-time "How changes go live" note
  (localStorage `route-editor-intro-hidden`), Live / Draft status dot, sticky unsaved bar (Undo all, Preview, Save draft,
  Publish). Tenant meta shows the model as people know it (strips `T<projectId>_`).
- `PagePreview.tsx`: a modal drawing the table page, the form and a record page from the working copy (saved or not),
  filled with the route's 5 latest records (`useGetAllQuery`, only once opened; placeholders when empty).
- Panel headings get coloured tiles (`ToneTitle`) in the builder panels and on the model page (also coloured tab icons
  there); `cl/Panel` `title` is a ReactNode now (`Omit<BoxProps,'title'>`). Tenant wording: "It starts on", "Starting
  columns/menu/form/setup" instead of code-file words; the list is "Pages" in the tenant panel, with one Status column.
- Guides: mint-docs `pages` (tab colours, Preview section, new names) and admin `/docs/builder`.
- Verified: tsc + eslint clean in both repos; mint-tenant dev rendered `RouteEditorView` on a throwaway page with
  API answers captured from a scratch backend (no login): overview, Table/Form tabs, all three previews with real
  records, live edit → bar, 375px with no sideways scroll.

## 2026-10-07 — Fields & rules (route builder settings) made easier (admin + mint-tenant, UI only)
- `SettingsEditor` rows: input icon (colour by input group, `settingsMeta.tsx`), title with the key under it, "Asked as"
  (input; "(automatic)" when none), Required and "Can be changed later" (edit) as switches, other rules that are on as
  coloured chips, More/Less. Details grouped: Rules (each with a sentence; why it's locked when it is), How it looks,
  Limits/Length (text/number inputs only), Picking a linked record, folded Advanced (data type in plain words, populate,
  schema JSON, reset). Header row, field count summary, "Find a field". Same behaviour: system/sensitive locks, formulas,
  sections, memoized rows with stable actions.
- Table-cell names in plain words; `modelLabel` drops the `T<projectId>_` prefix (record pickers, dashboard builder).
- Guides: mint-docs `pages#settings`, admin `/docs/builder#settings`.
- Verified: tsc + eslint clean in both repos; throwaway mock page: rows, expanded groups, Advanced, a rule switched on
  (count + unsaved bar update), readable linked model name.

## 2026-10-07 — Add page for "Opens: its own page", and a three-step new-model wizard
- **Bug:** a table's add button set to open a page (page builder → Table page →
  Opens) linked to `/<route>/create`, which no app page served — in the tenant
  panel the proxy read `<route>` as a project and landed on the home page; in the
  super-admin panel it 404'd. New `components/library/pages/CreateRecordPage.tsx`:
  the route's form config (same form as the add modal) in the normal layout, with
  a sticky Cancel / Save bar, starting values and excluded fields handled like the
  modal, back to the table on save. Served at `app/t/[slug]/create` (both repos)
  and `app/[slug]/create` (admin). `panel.ts`: `projectPagePath` maps
  `/<project>/<route>/create` → `/t/<route>/create`, `projectHref` the reverse,
  new `createPath(route)` and `addButtonHref(href, route)` (the builder's default
  `/<route>/create` → the built-in page; anything else taken as written, inside
  the project). `ServerPageHeading` links through `addButtonHref`. The builder's
  Opens choices now read "A pop-up over the table" / "Its own page".
- **Wizard:** `ModelWizard.tsx` went from 8 steps to 3 — What it stores (basics +
  fields with the live FormPreview; names/route/display field, record numbers and
  privacy under "More options" via new `ModelPanels` `namesApart` + panel
  `'names'`), Check the pages (AreaCard overview + coloured tabs reusing the page
  builder's editors, PagePreview modal), Finish (sidebar, plain-sentence summary,
  Create). Done screen: "Add the first …" (createPath), Open the table, Change the
  fields / pages — tenant links now go through `projectHref`/`pagePath` (they were
  bare `/route`). Saved progress from the 8-step version is mapped (`v: 2`).
  `AreaCard` moved from RouteEditor into `areas.tsx`. Config is compared to the
  generated copy after the same filter round-trip, so an untouched config is no
  longer published as a "customized" version 1.
- Files (admin + mint-tenant): the above, PagePanels, RouteEditor, areas;
  guides mint-docs models/pages, admin /docs/builder.
- Verified: tsc + eslint (both apps); mock pages without sign-in (wizard through
  all three steps, Preview, Create request body, done screen; add page fill +
  Save → `POST customers {name}` and back to the table); 375px no side scroll.
  Not verified signed in.

## 2026-10-07 — Project dashboard suggestion cards; tenant favicon and tab titles
- New `components/library/tenant/ProjectSuggestions.tsx` on a project's dashboard (replaces the org checklist
  there; FirstSteps stays on the home page): coloured cards per project kind — app: first model, first records
  (opens the add page of its first model), sidebar, dashboard, team, connect AI, public API, guides; api: model,
  records, endpoints, webhooks, team, AI, guides; website: site setup, site builder, dashboard, team, AI, guides.
  The next one is highlighted ("Start here"). Auto-ticks: model exists, any model has records, dashboard saved
  with widgets, members > 1 or an invitation; the rest Mark done. Per project in localStorage
  `mint-project-steps:<projectId>`; Hide → "Show suggestions". Heading "<Project> is ready — here's what to do
  next" while a project has no model.
- Tab titles (tenant panel): Layout sets `document.title` via `panel.ts tabTitle` — "Customers · Acme Store ·
  MINT" (organization outside a project). Root metadata `{ default: 'MINT', template: '%s · MINT' }`; sign-in
  pages get segment `layout.tsx` titles (Sign in, Create your account, Forgot your password, Choose a new
  password, Join your team, Passkey, Preview); landing keeps its title (`absolute`). Admin's root metadata branches
  on IS_TENANT_PANEL — the live tenant build no longer shows "ADMIN | MINT | TC".
- Icon: the website's MINT mark (`app/icon.svg`, `app/apple-icon.png` 180px full-bleed) replaces the old
  `favicon.ico` in mint-tenant and admin (so the super-admin panel shows it too).
- Guide: mint-docs getting-started.
- Verified: tsc + eslint (both apps); dev: /auth/login tab "Sign in · MINT", icon and apple-touch-icon links;
  cards on a mock project page (app with a model, fresh app, website; Mark done, Hide/Show; 375px no side
  scroll). Not verified signed in.

## 2026-10-07 — "No image" placeholder; the wizard's pages step goes part by part
- **Broken images:** an empty image fell back to `PLACEHOLDER_IMAGE`, a hotlinked freepik stock image that no
  longer loads, so records without a picture showed a broken image. New `containers/NoImage.tsx` (dashed box,
  crossed-out picture, "No image", theme tokens). `ImageContainer` shows it with no `src` (or the placeholder),
  and "Image not found" when the picture fails to load (onError, plus a post-mount `complete && naturalWidth 0`
  check confirmed with `decode()` for failures before hydration). Record page (`renderViewItem`): empty `image`
  → NoImage at the picture's size with no full-screen viewer; empty `image-array` → "No images" (it used to
  print "--"); `ViewRow` keeps the box for an empty image instead of the dash. `PLACEHOLDER_IMAGE` is now an
  inline SVG data URI ("No image") for the plain `<img>` users (table cells, POS cards, Details).
- **Wizard:** step 2 walks its parts in order — Overview → Table page → Form → Record page → Filters → Fields
  & rules. Next/Back move between parts (bar: "part 2 of 6: Table page"); later tabs are locked
  (`ConsoleTabs` tabs take `disabled`), overview cards for parts not reached yet say "one part at a time";
  Finish (Next or the stepper) opens only once every part was seen. Seen parts saved with the progress
  (`seen`); an AI draft also starts at the overview. Guides: mint-docs models, admin /docs/builder.
- Verified: tsc + eslint (both apps); mock pages: empty photo, empty gallery, broken link, 40/100px boxes,
  inline placeholder; wizard part-by-part (card jump refused, stepper Finish refused, Next ×5, Back, Finish).

## 2026-10-08 — Add drawer header; linked-records tabs refused project owners
- **Bug (backend):** `viewDocument.controller.ts` `permissionsOf` read the caller's permissions from the admin
  `Role` model, which a tenant member doesn't have — so inside a project every linked-records tab (and related
  list on the record overview) answered `allowed: false`, "You don't have access to …", even for the owner.
  In a tenant scope it now checks `req.permissions` (set by tenantProtect) with `grants()`, like every project
  endpoint (`*` for owner/admin, `records:view` for members). Admin path unchanged. Verified: backend tsc; not
  run against a live project.
- **Add drawer:** `BackendCreateModal` gets the edit drawer's header — Plus tile, divider, the page's name as one
  record ("New Customer", `singularOf` in CreateModal.tsx, not the route like "Create projects2") and a line under
  it (the page's subtitle, else "Fill in the details, then press Create — it's added to …"); Cancel / Create
  buttons. Page builder → Table page → Add button: new **Form heading** and **Form description**
  (`button.prompt.title/description`), used by the drawer, the edit-from-menu drawer and the add page.
  Verified: tsc + eslint (both apps), mock page in dark mode.

## 2026-10-08 — Record page: documents as tiles; view tabs through another route
- **Documents on the record page.** `file` / `file-array` fields get a panel of
  their own (BLOCK_TYPES in ViewPageBasicInfo + ConfiguredView) and render as
  media-manager tiles (`DocumentTiles`): kind icon + extension, the name (upload
  `<timestamp>_` prefix stripped), opening in a new tab; pictures show
  themselves, broken ones fall back to the icon. Kind icons moved to
  `pages/media/fileKinds.tsx` (shared with MediaItems). admin + mint-tenant.
- **Third-tier view tabs** (`viewTabs[].via`). A tab can reach its records
  through a route in between: `via: { route, foreignField | localField }` links
  that route to this record; the tab's own `foreignField` / `localField` then
  link its records to the route in between (client → projects → documents).
  `relatedPage` looks up the middle records first (view permission on that
  route + its record access; capped at 5000), then the tab's records. Tab
  counts, search, paging and populate as before; the response carries `via`.
  The add button comes back `{ allowed: false, nested: true, via: <title> }` —
  shown muted with the reason on hover. Joi: `via` is optional, xor its two
  link fields. MCP `get_page` lists a tab's `via`.
- Page builder (ViewTabsEditor): *Linked by* gains "Through another route"
  options (from the backlinks of this model and of the tab's model, plus this
  model's own reference fields), a path line under the choice, auto-pick when
  that's the only way, the middle link column kept as a column choice, and the
  add-button note. `useLazyGetBuilderBacklinksQuery` exported.
- Tab "Open … →" links now use `pagePath` (they went to `/<route>`, outside the
  project, in the tenant panel).
- Verified: private backend (own Mongo :27996, server :5041) — models Client,
  Project (`projects2`: `/projects` is reserved), Document; via tab counts 3 for
  Acme, lists A1/A2/B1, populated project column, search, Beta sees only C1, a
  `via` without a link refused (400), add muted with the title. Mock pages for
  the editor (auto-picked path, saved shape) and the muted tab button; tsc +
  lint in both apps and the backend.

## 2026-10-08 — Link fields missing from the record page and drawer
- A model-builder link field (`project`) never showed on a record's Overview
  or in the quick-view drawer, though the table showed it. Its view field's
  `dataKey` is `project.name` (from `tableKey`) while the view config and form
  layout name it `project`; ConfiguredView and ViewPageBasicInfo looked fields
  up by dataKey only and skipped what they didn't find. New
  `viewFieldsByKey(keys, viewFields)` (view-page/sections.ts) indexes by schema
  key and dataKey; the leftover "Other" section is computed from schema keys
  too. admin + mint-tenant; frontend only.
- Verified: real `/get/view` + `/get/schema` responses from a private backend
  (Project Document with project link + files) rendered on a mock page — the
  project shows as a link chip, documents as tiles. tsc in both apps.

## 2026-10-08 — Navbar back button; search in the field-type picker
- Layout's navbar: a back arrow before the page title — `router.back()` like
  the browser's, or HOME when the tab has no earlier page in the panel (opened
  from a link / bookmark). admin + mint-tenant.
- Model builder KindPicker ("What will this field hold?"): a search box at the
  top (sticky, focused on open) over name, id, group and description; name
  matches rank first and Enter picks the best ("link" → Link); "No type
  matches" when empty. admin + mint-tenant. Verified on a mock page.

## 2026-10-08 — View tab conditions ("Due bills")
- `viewTabs[].where: [{ field, op, value }]` (max 10, all must hold); ops
  is / not / in / gt / gte / lt / lte / contains / empty / filled. Values cast
  to the field's type (number, date, yes/no, id); conditions on unreadable
  (secret, excluded) or unknown fields, or with values that don't fit, are
  skipped. Empty/filled are type-aware (lists by size, text by '' too —
  `$size` on a String path throws in Mongoose). Works with direct and `via`
  tabs, counts, search and paging.
- The add button's form gets the tab's `is` conditions as `add.defaults`
  (cast: "false" → false), so *Add bill* on *Due bills* starts as due.
- Page builder: *Show only* row in each tab (field, test by field type —
  choice values / Yes-No / date / number inputs — value, *And…*), with
  problems for a missing field or value.
- Verified: private backend (where.mjs) — counts for nine tabs on one client
  (all, due, due ≥ 100, no status, not settled, one of, contains, has status,
  no amount), rows, defaults, search, another client isolated, unknown op 400;
  nested.mjs still passes. Mock page for the editor's controls. tsc both apps
  + backend.

## 2026-10-08 — Conditional read-only fields (`lockWhen`)
- A settings field can carry `lockWhen: [{ field, op, value }]` (ops as view
  tab conditions; all must hold). When the *stored* record meets them, the
  field keeps its value: a bill's status locks once void or paid
  (`status in void, paid`), its amount once paid. `library/functions/
  fieldLocks.function.ts` (`meets`, `lockedChanges`, `lockText`); a copy for
  the panel in `components/library/functions/fieldLocks.ts` — keep in step.
- Enforced in the live update controllers (`controllers/common/
  updateDocument` + `updateManyDocuments` — the routes-admin router uses
  these, not `library/controllers/crud`; both copies patched), merge (locked
  values kept on the kept record), and the public API PUT (dropped silently,
  like `publicApi.readOnlyFields`). Unchanged values pass. 400 message:
  "Status can’t be changed any more (status is one of void, paid)".
- `/get/config` passes `lockWhen` into the schema and form fields; the edit
  drawer (BackendCreateModal) shows a locked field as the new `locked` input
  (value as words, reason as helper). Settings editor: *Locked when* group
  under More (shared `ConditionsEditor`, moved out of ViewTabsEditor). Joi
  validates `lockWhen`; model changes drop conditions on removed fields.
- Verified: private backend (locks.mjs, 15 checks — allowed while open, paid
  goes through, then status/amount refused, unchanged values pass, bulk edit
  with a void bill refused). Mock page: Locked when group, edit form locked
  with the reason. tsc both apps + backend.

## 2026-10-08 — Any/all conditions; fields from linked records (rollups)
- **Match any.** Conditions only combined with AND, so "status is void" and
  "status is paid" never held (user report). A *Match: All / Any of these*
  switch on every condition list: `viewTabs[].match`, settings `lockMatch`,
  `rollup.match` (`'any'`; all is the default). `conditionsQuery(..., match)`
  wraps an `$or`; `meets(doc, conds, match)` / `lockText(…, match)` read
  "status is void or status is paid". Add-form defaults only with all. "is
  one of" on a choice field is now tick-several (value saved as a list). The
  editor warns when two "is" conditions on one field are ANDed.
- **Rollups.** Settings field `rollup: { from, via, op: count|sum|avg|min|max,
  value, where, match }` — e.g. a client's `duePayment`: sum of bills.amount
  where status is due. Not stored: `rollupResponses` (routes-admin router)
  fills it into GET responses (list, one record, view) with one aggregate per
  rollup per page; own records only (`ownRecordsOf`), archived left out, view
  permission on `from` (else null) and its record access; stripped from write
  bodies. checkSettings: new key only (not a model path), not edit/required,
  `from`/`via` and the summed field named. getConfig/table/view/form work as
  for any settings field; panel type `rollup` (number/date cell, shown on the
  form). Settings editor: *Add a field from linked records* + RollupEditor
  (from, work out, of the field, conditions, API name, "reads as").
- Verified: private backend — rollups.mjs (13: values per client, zero/empty,
  one record, view, config, ignored on write, current after a new bill),
  locks.mjs with "void or paid" + lockMatch any, where.mjs with match any and
  a ticked list, nested.mjs. Record view renders the rollup (mock); the real
  table page stays on its skeleton while the browser pane is hidden (all
  routes), so it was checked through the API instead.

## 2026-10-08 — Fields that can't be changed stay muted
- New `utils/inputs/VMuted.tsx`: the same input box as every other field, but
  greyed (bg.muted / fg.muted), read only, not focusable (tabIndex -1), no
  focus ring, not-allowed cursor, an icon at the end and the reason under it.
  Used by `read-only`, `locked`, `rollup` (Σ) and `formula` (calculator).
- The record drawer and table-menu edit form is `CreateModal`, not
  BackendCreateModal — the lockWhen mapping now runs in both, through
  `mutedForUpdate(fields, record)` (panel `functions/fieldLocks.ts`): a field
  the record's state locks, or one with "Can be changed later" off
  (`noEdit`, from `/get/config` and `/get/schema`), shows muted when editing
  ("Can’t be changed after it’s created." / "Locked: …"). Plain inputs only —
  images, sections and editors keep their own look; the server refuses those
  changes regardless. No route replaces the update controller, so `edit` is
  always the rule. getSchema now also passes lockWhen/lockMatch; the panel's
  createFormFields keeps noEdit/lockWhen/lockMatch.
- Verified: mock edit drawer for a paid bill — title/amount editable; code,
  status, formula, rollup, read-only note muted (read only, tabIndex -1,
  greyed) with their reasons. tsc both apps + backend.

## 2026-10-08 — Muted links by name, locked section lists, user guidelines
- A muted (locked / noEdit / read-only) linked field showed the record's id:
  the form holds the id. `useLinkedNames` in `descriptors/text.tsx` shows the
  name — from the record as loaded when it came populated (`recordValue`,
  set by `mutedForUpdate`), else `GET <model>/<id>` for one, the linked list
  (limit 999, cached with the picker's) for several.
- Richer inputs locked the same way now get `locked: true` instead of the
  muted box: section lists (`custom-section-array`, `section-data-array`)
  pass `isDisabled`, which hides add, edit and delete; a single section
  (`section-object`) shows its own fields as read-only.
- User guidelines: config `route.guidelines = { title?, items: [{ title,
  text? }] }` — plain-words rules for the people using a page ("A void
  invoice can't be reversed"). Edited in the page builder's Fields & rules
  tab (`GuidelinesEditor`: title, add/reorder/remove; disabled without a
  table header). Read through `/get/route` (no backend change: `route` is
  free-form in the draft schema). Panel `components/guidelines/Guidelines.tsx`
  — `GuidelinesDialog` (centred dialog; bottom SheetContent on a phone),
  `GuidelinesLink`, `viewLabel` ("View billing rules"). Shown in the table
  header's ⋯ menu (the menu now appears with guidelines or bulk upload, and
  takes Export with it), above the CreateModal / BackendCreateModal forms,
  and on the new-record page. MCP `update_page` takes `guidelines` (false
  removes; ≤50, title 200 / text 2000 chars; skipped with a note on a page
  without `route`).
- Verified: mock page — locked client reads "Acme Ltd" (fetched by id), a
  locked section list has no add/edit/delete, ⋯ menu "View user guidelines"
  + Export, the dialog on desktop and the bottom sheet at 375px, the editor
  writing `route.guidelines` with a custom title ("View billing rules").
  tsc tenant + admin + backend. Not run against a live backend (the private
  one was cleared); storage is the existing config draft/publish path.

## 2026-10-08 — Around a value: before/after words and a subtitle
- Settings field `schema.affix = { before?, after? }`, each `{ text }` or
  `{ field }` (another field of the same record — an amount with its
  currency), and `schema.subtitle` (a field key shown small under the table
  cell — the email under a name). Display only; stored values, search, sort,
  filters and exports are unchanged.
- Backend `convertToTableFields` passes `affix` + `subtitle`,
  `convertToViewFields` passes `affix` (also the panel's own converters, for
  /get/schema-built views like the quick view).
- Panel `functions/affix.tsx` (`affixOf`, `fieldText`, `Affixed`):
  `TableRowComponent` works out the words per row (none on an empty value)
  and `CustomTd` wraps the value (Checkbox/Tag cells forward them too);
  `ViewRow` and `ModalViewItem` wrap the view value.
- Builder: `ValueDisplayPanel` ("Advanced: around a value", folded unless
  set) at the bottom of the Fields & rules and Table tabs, editing the
  settings draft: before / after (nothing, words, another field), under it
  in the table (a field), with a "Reads as" line.
- Verified: mock page — "BDT 1,200" / "USD 0" from each row's currency,
  "3 pcs", email under the name, "--" alone for an empty total, desktop and
  375px cards; editing "after" to "units" re-renders every row. tsc tenant +
  admin + backend.

## 2026-10-08 — Pick linked records by name in conditions; sections that show when needed
- Builder `RecordPicker` (Chakra Combobox): searches the linked route as you
  type (its search fields, 20 at a time), shows the picked record's name,
  stores its id; several as chips for "is one of". The route comes from
  `useLinkModels` (model name → route, display field) or is given.
  Used by `ConditionsEditor` for ref fields (Locked when, tab Show only,
  rollup conditions — ref fields now also get "is one of"; switching into /
  out of it turns the value into a list / its first item) and by form rules
  for record pickers (`RuleField.route` = settings `schema.model`; ops now
  is, is not, is one of, is none of, filled, empty).
- Form sections can carry `showIf` (a rule, as formRules). `rulesOf`
  (backend + panel copy) gives it to every field of the section, ANDed with
  the field's own rule — so save drops hidden values, required only while
  shown, bulk import too — and `FormMain` hides a section whose fields are
  all hidden. `formSectionSchema.showIf: ruleSchema`; getSchema gets `form`
  so hand-written layouts follow it. Builder: `SectionRulesPanel` on the
  Form tab (conditions on fields outside the section; own-field conditions
  flagged and refused on save via `sectionRuleProblems`); `RuleConditions`
  extracted from FormRulesPanel for both. `SectionsEditor` now keeps keys it
  doesn't edit (showIf) on each section.
- Verified: mock page — searching "ba" lists Bank transfer, picking it
  stores the id and shows the name; a section rule "Method is Bank
  transfer" hides Bank details until the form's method is that id, and
  hides it again when it changes. tsc tenant + admin + backend.

## 2026-10-08 — Record page: shown only when needed; Copy details
- View sections take `showIf` (a rule, as formRules), `hideEmpty` and
  `copy`; the config takes `viewRules` ({ field: rule }). `getViewDocument`
  applies them to the loaded record: rollups worked out first (so rules can
  read them), field rules chained via `hiddenFields`, `hideEmpty` drops
  fields with no value and related lists with no records, and a section
  left with nothing goes. Record page and quick view both read it. Display
  only. `formRules.function` now exports `isEmpty` and `valueAt`; validate:
  `viewSectionSchema.showIf/hideEmpty/copy`, `configDraftSchema.viewRules`.
- Builder (View tab): `ViewSectionRulesPanel` (per section: "Hide fields
  with no value", "Show only when…" with RuleConditions over every field) and
  `FormRulesPanel forView` for field rules; save refuses incomplete ones.
  The view layout editor gets a per-section "Copy button" switch.
- Panel `CopyDetails`: "Copy details" at a copy section's top right — its
  fields as "Title: value" lines (affix words kept, empty fields left out,
  editor/file fields skipped), clipboard with a textarea fallback.
- Verified: private backend (own Mongo :27996, server :5041) —
  viewrules.mjs, 11 checks: a bank account shows Bank details and hides
  Closing and its empty note; a cash account the reverse; IBAN hidden by its
  field rule while there's no bank name; `copy` reaches the page; a
  malformed section rule is refused. Mock page: Copy details copied the
  six filled lines ("Balance: BDT 12,500", empty Note left out), the switch
  and the visibility panel write copy / hideEmpty / showIf. tsc all three.

## 2026-10-08 — Form tab: pickers that depend on other fields
- Builder only. `PickerFiltersPanel` on the Form tab lists the form's
  record pickers with their `schema.optionFilters` (the settings' "Which
  records are offered"), edited with `OptionFiltersEditor`, now extracted
  from `LinkedRecordsEditor` and shared. It suggests the usual link in one
  click: when the linked model has a picker to what another form picker
  picks (Project.client → clients, form has Client), "Only where Client is
  this form's Client" adds `{ field: 'client', from: 'client' }`. The form's
  pickers (VDataMenu/VDataTags .new) already apply optionFilters.
- Verified: mock page — the suggestion shows for Project and writes the
  filter; tsc tenant + admin.

## 2026-10-08 — Coloured tags for choice fields
- Settings `schema.colorTags` (on/off) and `schema.optionColors` ({ value:
  palette }, only the colours someone picked). `convertToTableFields` /
  `convertToViewFields` (backend + panel) pass `colorTags`, `options`,
  `optionColors`; the table row (CustomTd) and ViewRow / ModalViewItem draw
  `OptionTags` — a subtle Badge per value in its colour, the option's label.
- Defaults (`defaultTagColor`): by meaning — paid/active/yes green,
  void/cancelled/failed red, due/pending orange, draft/inactive/no gray,
  new/in progress blue — else a rotation by option order. Booleans get
  Yes/No; model enums work without a settings option list.
- Builder: `TagColorsEditor` under a field's How it looks (fields with
  options, an enum or a yes/no): the switch, each option as its tag with 10
  swatches and a Default reset. Swatches use `<palette>.fg` — the theme maps
  gray/green `.solid` onto the brand black.
- Verified: mock page — paid green, due orange → purple when picked, void
  red, draft gray, Yes/No green/gray, in table and record row; dark and
  light. tsc tenant + admin + backend.

## 2026-10-08 — Filled in from a linked record
- Settings `schema.fillFrom = { from, formula }`: `from` a record-picker
  field of the same record, `formula` one field of the picked record (copied
  as it is) or a formula over its number fields (formula engine) — a
  payment's amount = the bill's `total - paid`.
- Server: `library/functions/linkedFill.function.ts`, `linkedFills` in the
  routes-admin POST chain after formRules and before validation: fills empty
  fields from the picked record (same route resolution and read checks as
  rollups: `resources`, `permissionsOf`, own-records, access rule). Values
  sent are kept. `convertToFormFields` passes `fillFrom`.
- Panel: `LinkedFiller` in FormMain watches each `from` picker and fills
  (form data + changed data) when it changes in the form; a record loading
  into the edit form never overwrites what it holds. `functions/linkedFill.ts`
  mirrors `fillValue`. Builder: `FillFromEditor` ("Filled in from a linked
  record") in a field's details, for non-picker, non-formula fields — the
  picker, then "Its <field>" or a formula checked live.
- Verified: private backend fillfrom.mjs, 9 checks (left empty → 1000 from
  1200 − 200 and memo = bill title; typed values kept; no bill → still
  required; /get/config form carries fillFrom). Mock form: picking bills
  fills 1000 then 60; loading a saved payment keeps 77; picking after load
  fills. tsc tenant + admin + backend.

## 2026-10-08 — Status tags restyled
- `StatusTag` (functions/optionColors.tsx): a rounded pill tinted in its
  colour (`<palette>.subtle`), a 1.5px border, text and a leading dot in
  `<palette>.fg` (gray: fg.muted on bg.muted) — the "design status tag" look
  the user asked for. `OptionTags` (table, record page, quick view) and the
  settings colour preview both use it. Checked dark and light on a mock.

## 2026-10-08 — Fill-from switch; formula input can be undone
- `FillFromEditor`: "Filled in from a linked record" starts with a switch
  ("Fill this from a linked record"), off unless the field has `fillFrom`;
  the pickers show only when it's on, and turning it off clears `fillFrom`.
- `SettingsEditor`: a formula field's "Asked as" stays a dropdown (value
  Formula) with a calculator button beside it to edit the formula — before,
  the dropdown became a button that only reopened the formula window, so the
  field couldn't be turned back. Cancelling the formula window right after
  picking Formula restores the field as it was (`formulaUndo`).
- Verified on a mock: switch off → no pickers, on → pickers; Formula then
  Cancel → back to Number (automatic); saved formula then Number → plain
  number, formula dropped. tsc tenant clean.

## 2026-10-09 — Details under each record in a picker
- Settings `schema.pickerDetails` (keys of the linked model's fields, up to
  4): shown in small type under each record's name in the picker's list —
  "Total 1,200 · Paid 200". Set in Fields & rules → a picker field →
  Linked records → "Shown under the name in the list".
- Panel: `functions/pickerDetails.tsx` (`detailText` — choice names, dates,
  numbers; `usePickerDetails` reads labels from the linked page's config);
  used by `VDataMenu.new` and `VDataTags.new`; `createFormFields` passes it;
  `LinkedRecordsEditor` gets `PickerDetailsEditor`.
- Backend `convertToFormFields` passes `pickerDetails` (both branches).
- Also checked fillFrom end to end in the real panel against a private
  backend: picking a bill in New payment filled amount 1000 (1200 − 200) and
  memo. A user report of "total not calculated" is most likely an undeployed
  backend (an old one drops fillFrom from the form).
- Verified: private backend details.mjs (save, publish, /get/config form
  carries pickerDetails, fillFrom intact); tsc tenant + admin. The list's
  look not yet checked on screen (browser pane hidden).

## 2026-10-10 — Picker: values only, layout, and the name field
- The details under each record show values only, no field names:
  "1,200 · 12 Oct 2026".
- New settings `schema.pickerDetailsLayout`: `inline` (default, not stored:
  one line, dot-separated) or `stacked` (one per line). The builder offers it
  ("Show them") once two or more details are picked.
- "Name shown in the picker": the builder now lets the user pick the field
  that names each record (`schema.menuKey` + `labelKey`, both set together;
  `name` when unset). Picking a field that was a detail drops it from the
  details. Both pickers sort by it and format it like a detail (dates,
  numbers). Typing in the picker still searches the linked model's own
  searchable fields, so a non-name primary field should be searchable there.
- Files: panel `functions/pickerDetails.tsx`, `VDataMenu.new`,
  `VDataTags.new`, `createFormFields`, `fields/registry/descriptors/choice.tsx`
  (nested-data-menu now gets `item`, so it shows details too),
  `builder/_components/LinkedRecordsEditor.tsx` (tenant + admin, identical);
  backend `library/functions/convertToFormFields.ts` passes
  `pickerDetailsLayout` (both branches); mint-docs `pages` guide.
- Also: an empty table now shows "No records found" when the list comes
  back empty even without `docsInPage` (`CustomTable`), and an error uses a
  warning icon (`TableErrorMessage`).
- Verified on a mocked page in mint-tenant: the builder panel saves menuKey,
  labelKey, pickerDetailsLayout; the list shows "1,200 · 12 Oct 2026", then
  one per line; the input shows INV-0001 after picking. tsc tenant, admin,
  backend, mint-docs clean for the touched files.

## 2026-10-14 — WO-47 Project invitations
- Invite into one project as Member or Developer: `routes-tenant/people.router.ts` (/p/:project/people),
  `library/functions/tenantInvitations.function.ts` (shared with org.router.ts), member `guest` + `projectRoles`,
  invitation `project`, Developer system role, `invite-to-projects` key, per-project permissions in project.router,
  MCP and notifications; auth/self lists every organization's projects; sidebar Project → People; guests don't see Members.
- Fixed: `grants(['create-projects'])` was true for any role with records:create (RECORD_KEY regex) — backend and both panels.
- Panels (mint-tenant + admin): /project-people, other organizations' projects on the dashboard, project menu grouped by
  organization, opening a project in another organization switches to it, accept flows open the invited project.
- Verified: new smoke `project-invites.mjs` (50 checks) + full `run-all.sh` on a private server (:5031, Mongo :27996);
  `org-1.mjs` now expects four system roles. tsc clean in backend, mint-tenant, admin. Not deployed.

## 2026-10-14 — WO-48 Project details and members
- Sidebar inside a project: Project → Settings, then Members (was People), for everyone in the project.
- `GET /p/:project/people` open to anyone in the project (+ `canManage`; invitations/roles only for managers); writes unchanged.
- `GET /projects/:id` adds people count, createdBy, updatedAt, organizationName, fromTemplate.
- Panels (mint-tenant + admin): About this project on Project settings; Members page read-only without invite rights.
- Verified: `project-invites.mjs` (4 new checks) and tenant-auth, org-1, projects, business on a private server; tsc clean.
  Not deployed.

## 2026-10-14 — WO-49 Waitlist approvals
- Asked: a waitlist tab on the super admin to see sign-ups and approve them; approved people get the sign-up link by email.
- Backend: `Waitlist` gains status `approved` and `approvedAt` / `linkSentAt`. `models/waitlist/waitlist.mail.ts`
  `sendSignupLinks(Model, filter)` claims each approved, unsent entry (`linkSentAt`) before mailing via `deliver`, and
  un-claims on failure. Model hooks: `save` (single edit) and `updateOne`/`updateMany`/`findOneAndUpdate` (bulk) mail
  whoever moved onto approved; moving off and back on mails again. `PUT /admin/api/waitlist/send-link/:id`
  (edit-waitlist) approves if needed and mails now (`skipSignupLinkHook` option keeps the hook out). Tenant
  `POST /auth/register` sets the matching entry to `joined`.
- Admin: `app/waitlist` (BackendPageTable) — row Approve (`set-field`), Resend signup link (approved rows), bulk
  Approve/Decline selected, edit form note that Approved sends the email. Sidebar item + permission were already seeded.
- Both panels' `TenantRegister` prefill the email from `?email=`.
- Verified: scratch Mongo script — save approve, unchanged save (no mail), bulk approve (only not-yet-approved mailed),
  decline → re-approve (mailed again), resend on approved and waiting entries. tsc clean on changed files. UI not
  checked in a browser. Not deployed.

## 2026-10-14 — WO-49 Comments and @mentions on records
- `RecordComment` model; `/p/:project/comments` (thread, mentionable, post, edit own, delete own/moderate).
- Mentions limited to who can see the record: page viewers (public), owner + access (private), nobody (Only me); 400s name
  who was refused. `mention` notifications to the record's Comments tab.
- `TenantProject.collaboration {comments, mentions}` switches in Project settings.
- Panels: Comments tab on record pages with an @ picker; settings panel; notifications icon.
- Verified: `comments.mjs` (32 checks, added to run-all) + neighbouring suites on a private server; screenshots; tsc clean.
  Not deployed.
- Also: Members page falls back to role keys for Invite when the backend predates WO-48 (`canManage` missing).

## 2026-10-14 — WO-50 Project roles, invite fix, invitations page, comments per page
- Invite "Something went wrong": `systemRole` upserting Developer collided with an organization's own "Developer" role
  (unique {organization, name}) → E11000 → 500. A clash now names it "Developer (standard)".
- New system role `full` (Full access). Project roles: `OrganizationRole.project`, index {organization, project, name}
  (old index dropped on connect); per-model keys kept only for project roles (`normalizePermissions(…, {models})`,
  `isModelKey`); `/p/:project/people/roles` CRUD; `requestPermissionsIn` for PUT /projects/:id.
- Sidebar Project → Settings / Members only for managers; `/invitations` page; invitation notifications link there.
- Comments/mentions switches per page in RouteConfig `route.comments|mentions` (Fields & rules), read by comments.router.
- Files: tenantPermissions.function, organizationRole.model, people.router, projects.router, org.router, comments.router,
  tenantNav.function, applyTemplate.function, tenancy.function; smoke project-invites, comments, org-1.
- Verified: smoke org-1, project-invites, comments, access, automations; screenshots. Details in WORK_ORDERS.md WO-50.

## 2026-10-14 — WO-51 The tenant panel as an installable app (PWA)
- mint-tenant: `app/manifest.ts`, `public/icons/*`, `public/sw.js` (offline page only, no caching of pages or data),
  `public/offline.html`, `tenant/pwaBoot.ts` (install prompt kept + worker registered in production), `tenant/installApp.ts`,
  `tenant/InstallAppDialog.tsx`, **Install app** in the account menu (SelfMenu), `appleWebApp` metadata, `/sw.js` no-cache.
- Docs: mint-docs `account#install-app`; website changelog + feature list.
- Verified: production build in headless Chrome — installable with no errors, worker controls the page, offline page shows;
  menu + dialog in the browser pane at desktop and phone widths. Pushed: mint-tenant `1b330bf`, mint-docs `95cf525`,
  website `0b9b89c`. Live once mint-tenant is deployed (admin's tenant build not changed). Details in WORK_ORDERS.md WO-51.

## 2026-10-14 — Footer at the end of the page
- The user: the footer (Guides / Terms of Use / Privacy Policy) should sit at the end of the scroll, not stay pinned to
  the window. `nav/Footer.tsx` lost `position: sticky; bottom: 0` (both panels). Short pages still end with it at the
  window's bottom edge (Layout `minH: 100vh` + `MainBody grow`). Undoes admin's sticky footer `ba88b4b`.
- Verified in the browser pane: dashboard at 375px (footer only after the last card), Notifications at 1280px (footer at
  the window's bottom). Pushed: mint-tenant `0d083e9`, admin `345267c`.

## 2026-10-14 — Phone create form padding (mint-tenant)
- The user: on a phone the create form's body had no padding and scrolled sideways where the inputs are.
  `BackendCreateModal` set `DialogBody px={{ base: 0, md: 6 }}`, so fields ran to the screen edge and the form sections'
  `mx: -1` (room for focus rings, FormDivisionAccordion) stuck 4px past it. Now the body's own padding (16px phone,
  24px up), like CreateModal. Admin already had it (the zero was mint-tenant drift).
- Verified in headless Chrome on a template project's New invoice: 390px and 360px, with a line item open —
  body 16px padding, scrollWidth = width. Pushed: mint-tenant (see git log).

## 2026-10-14 — WO-53 Replies in comments
- `recordComment.model.ts` `parent`; `routes-tenant/comments.router.ts` replies (one level, reply-to-reply joins the
  thread), `reply` notifications to the thread, `?comment=<id>` on comment notification links, delete takes replies.
- Panel `tenant/RecordComments.tsx` (mint-tenant + admin): threads, Reply, View earlier replies, deep link highlight,
  links open in a new tab; `RecordComment.parent` + `addRecordComment` `parent` in tenantApi; notifications `reply` icon.
- Verified: comments smoke (all passed, incl. 13 new reply checks) on a private backend; headless Chrome screenshots.

## 2026-10-16 — WO-54 Records in the navbar search
- Page config `route.search = { enabled, fields? }` (off by default) and the **Navbar search** panel on Fields & rules
  (mint-tenant + admin `NavSearchPanel.tsx`, RouteEditor).
- `routes-admin/common/router.ts` `searchRecords` (runs the route's own list middlewares on a sub-request),
  `library/functions/navSearch.function.ts`, `library/controllers/search/navSearch.controller.ts`; `GET
  /tenant/api/p/:project/search`, `GET /admin/api/search`; `collectResourceRoutes` entries carry `router`; `search` reserved.
- Panel: `navSearchApi.ts`, `menu/SearchMenu.tsx` records grouped "<project> › <page>" under the page matches.
- Docs: mint-docs `pages#navbar-search`, admin `/docs/builder#navbar-search`, website changelog.
- Verified: `navsearch.mjs` 38/38, comments/projects/collections smoke pass (private backend :5041, Mongo :27996);
  browser pane on mint-tenant at desktop and phone width. Not deployed.

## 2026-10-16 — WO-54 follow-up: the search window
- The user: a better-looking search window; it jumped as results grew and shrank (top must stay put); a record should
  show its record number and which model it's from under its name.
- Hits carry `code` (navSearch.function.ts). SearchMenu (mint-tenant + admin): pinned at the top (`placement='top'`,
  12vh / 12px on a phone), only the list scrolls (max 60vh / 520px), search icon + spinner + Esc in the header, Pages and
  Records sections, an icon tile per row, "INV-0001 · Invoices" under each record (matched field on the next line),
  ↵ on the picked row, arrow keys scroll it into view, an empty state, key hints along the bottom (desktop).
- Verified: navsearch.mjs 41/41 (3 new for `code`); browser pane at 1280 and 375 — the window's top stays at 96px while
  its height goes 244–578px across searches.

## 2026-10-16 — Fix: a required Yes/No no longer refuses "No"
- Bug: a Yes/No (`boolean`, form `checkbox`) field marked Required showed "is required" when left unticked — the form's
  checkbox carried a native `required`, and the backend's checks treated a blank as missing. A No (false) is a real answer.
- Decision: an unset Yes/No saves as **false**; Required never blocks one. Every other kind still refuses a truly empty value.
- Backend: `dynamicModels.function.ts` — a boolean path is never Mongoose-required, its setter turns `''`/`null` into false
  (`blankToFalse`), settings never mark it `required`/`isRequired` (also inside sections, `dataModelOf`);
  `library/` + `lib/configurator/buildValidator.ts` — Joi `boolean` allows `''`/`null` and is never `.required()`;
  `routes-admin/common/router.ts` `yesNoBlanks` (create, update, update many) turns a blank Yes/No in the body into false
  for every model; `library/` + `functions/convertToFormFields.ts` never mark a `checkbox` form field required;
  bulk import (`importRows.controller.ts`) no longer lists a Yes/No column as required.
- Panels (mint-tenant + admin, same file): `fields/registry/descriptors/boolean.tsx` — the checkbox and switch inputs never
  pass `isRequired`, so no native `required` on the hidden input.
- Docs: mint-docs `models` (Yes / No row), website changelog.
- Verified: new `scripts/tenancy-smoke/yes-no.mjs` (21 checks: the form config, create left out / `''` / `null` / false /
  true, a blank one inside a group, edit to false and blank, required text still refused on create and edit, public API
  create) on a private backend (:5043, Mongo :27993); models, public, public-filters, api-builder, collections, secrets,
  navsearch, automations, cms-single/components/components-nested/blocks/drafts smoke all pass; `tsc --noEmit` clean in
  backend, mint-tenant and admin. Not deployed.

## 2026-10-16 — Formulas: a field more than once, a linked record's numbers
- The user: in the formula window a field picked once (Price) couldn't be picked again; and a formula should reach
  numbers through a link — a bill's `tax` linking to a Tax record → `tax.amount`.
- Picking twice: the window's field Dropdown kept its last pick selected inside Chakra's Select, so the same pick
  fired no change. `FormulaModal.tsx` remounts it after each pick (`key={picks}`). Its "Try it" now reads dotted sample
  keys as typed (it read `billing.fee`/`tax.amount` samples as 0).
- Linked numbers (`formula.function.ts`): `linkedModelOf`, `linkedValues` (one `findById` per link the formulas read
  through, selecting only those paths), `applyFormulasLinked` (model defaults to the document's own),
  `recalculateFormulas` (an update pipeline can't look up another record, so formulas with linked reads go record by
  record with `bulkWrite`; others keep `formulaPipeline`). `evaluate`/`applyFormulas` take the linked values as an
  override. Only a single link at the record's top level; no link picked (or gone) = 0. Row and section formulas
  don't read through links.
- Every save path calls `applyFormulasLinked`: create/update/update-many (common controllers), bulk import (save
  step; its check step stays plain), payments, Linked Relationships (3), MCP content + website tools, the public API
  (create, update). Publishing a formula (route builder, model builder) uses `recalculateFormulas`.
- Checks: `TargetInfo.numbers` (built: number/formula fields; code models: Number paths) from `linkTargets` →
  `/builder/models/options`; `formulaInfoOf(fields, numbersOf)` offers `tax.amount` at the model's top level;
  the route builder's `formulaFieldInfo` adds a link's Number paths from the model schema. The builder AI's formula
  hint mentions both.
- Panels (mint-tenant + admin): `formulaFieldsOf(fields, numbersOf)` + `LinkTarget.numbers` (FieldsEditor);
  `validateFields` accepts any `link.x` through a link (the server checks it); new
  `form-components/LinkedFormulaValues.tsx` fetches the picked record for a formula reading through it — FormMain and
  FormPage pass the values to `withFormulaValues`, which hands them to the formula input via `LINKED_VALUES`.
  admin's older model-builder files got the same edits by hand.
- Not covered: a later change to the linked record (Tax amount) doesn't recalculate the records using it until they're
  saved again (in the mint-docs guide).
- Docs: mint-docs `models#formulas`, website changelog.
- Verified: new `formula-links.mjs` 14/14 on a private backend (:5043, Mongo :27993); models, public, public-filters,
  collections, api-builder, cms-components/-nested/blocks, yes-no, automations, navsearch, mcp smoke and
  `scripts/linked-relationships/smoke.mjs` pass; tsc clean in backend, mint-tenant, admin. Browser (admin as the tenant
  panel): Price picked twice in a row goes in twice; the list offers "Tax › Amount (tax.amount) — from the linked
  record"; Try it 1010 × 22 + 1212 + 1010 = 24,442; a new Bill's live Total 30 → 42 when VAT (12) is picked, stored 42.
- Seen in passing, not changed: a list with an empty search hides records whose search field (e.g. Name) is empty —
  `filter.middleware.ts` adds `{ name: { $regex: '' } }`, which never matches a missing field.

## 2026-10-17 — Fix: an empty search box no longer hides records
- Bug (seen while testing formulas, above): a Bill saved without a Name didn't show in the Bills table. With the search
  box empty, `filter.middleware.ts` still added `$or: [{ name: { $regex: '' } }, …]`, and `$regex` never matches a
  missing or null field — so the list said 1 while `/get/count` said 2.
- Fix: `middleware/filter.middleware.ts` and its `library/middlewares/helper/` copy add the search `$or` only when the
  search text is non-empty after trimming (a blank `?search=%20%20` used to match nothing at all). A real search is
  unchanged. Other list paths were already safe: the public API (`publicRecords.function.ts`) and history skip an empty
  search, the navbar search always sends text, and the dashboard `stats` chain passes `allowSearch: []` (left as is).
- Verified: new `scripts/tenancy-smoke/empty-search.mjs` (11 checks: a record with a name, one without, one blank; count
  3; list with no / empty / spaces search → 3; `search=widg` → 1; no match → 0; empty search beside `price_gte=7` → 2)
  on a private backend (:5043, Mongo :27993) — 4 of them fail with the old middleware; models, public, public-filters,
  collections, navsearch smoke pass; `tsc` clean. Not deployed.

## 2026-10-17 — Formulas follow a change to the linked record
- Before: a Bill's `total = price * qty + tax.amount` was worked out only when the Bill was saved, so editing the Tax's
  amount (or deleting the Tax) left every Bill on the old total until each was saved again.
- New `library/functions/formulaDependents.function.ts` — `recalculateDependents(app, Model, ids, fields?)`: finds the
  routes in the current scope (`collectResourceRoutes`; a tenant project sees only its own) whose model has a single
  link to `Model` (cached per scope + dynamic-routes version), resolves their settings (`resolveRoute`, published copy
  or code) and keeps those whose formulas read through that link (`linksRead`). With `fields`, only a model reading one
  of them is touched (editing a Tax's name recalculates nothing). Each is recalculated with `recalculateFormulas(Dep,
  { link: { $in: ids } }, formulasOf(settings))`. Its formula fields can be read through a link in turn (a Payment's
  `bill.total - paid`), so it goes on from the records it changed — each model at most once per change and at most
  `MAX_DEPTH` (4) links away, so a loop (Bill reads Tax, Tax reads Bill) ends. Errors are logged, never thrown: the
  save it follows has already happened. A deleted record reads as 0 (`linkedValues` finds nothing).
- `linkedValues` takes an optional lookup cache; `recalculateFormulas` passes one, so 1,000 bills on one Tax are one
  `findById`, not 1,000. New `linksRead(formulas, model)` (link → fields read) for the hook.
- Called after the write by: `updateDocument`, `updateManyDocuments`, `deleteDocument` (common controllers); bulk
  delete, undo (restore), status and merge (`bulkActions.controller.ts`; merge recalculates everything reading the kept
  record, the moved links included); the public API update and delete; MCP `save_entry_draft` (existing records) and
  `create_records` (records matched and updated); Linked Relationships (`applyStep` collects each target it writes and
  its changed fields in `run.changed`; recalculated once the whole run has gone through — top-level `apply` and
  `linkedMany`). Creates (panel, import, payments, public create, duplicate) call nothing: no record links to a new one
  yet. Archive and CMS publish don't change the fields formulas read.
- Verified: `formula-links.mjs` gains 11 checks (Tax amount edited → both bills 40; bulk edit of the Tax → 30; a
  Payment reading `bill.total` follows; the Tax reading a bill back — a loop — ends with the right values in ~130 ms;
  a field no formula reads changes nothing; the Tax deleted → bills 0, payment −5; both models deleted at the end) — 25/25 on a private
  backend (:5071, Mongo :27961); models, collections and `scripts/linked-relationships/smoke.mjs` pass (models' "super
  admin sees no tenant models" fails only when run after the linked-relationships smoke on the same DB — its own
  super-admin models). `tsc` clean. Not deployed.

## 2026-10-17 — Formula conditions
- The user asked for conditions in formulas, e.g. a discount that is flat or a percentage:
  `subtotal - if(discountType = "percentage", subtotal * discount / 100, flatDiscount)`.
- `library/functions/formula.function.ts` (and the panels' copies `components/library/functions/formula.ts` in
  admin and mint-tenant): `if(cond, then, otherwise)` (only the picked branch is worked out — JS and `$cond`),
  `not(x)`, comparisons `= != < <= > >=` (also `== <> ≠ ≤ ≥`), `and` / `or` (also `&& ||`), quoted text, `true` /
  `false`. New nodes `str bool cmp logic`. A comparison is numeric when both sides are numbers, empty or
  number-like text, else text (trimmed, lower case); result 1/0. A non-number field may be used only compared or
  as a condition (checkFormula context). MongoDB: `rawMongo`, `truthyMongo`, `textMongo`, `isNumeric` mirror
  `raw`, `truthy`, `textOf`, `numericLike`.
- Builder FormulaModal: a Conditions row (if, comparisons, and/or, not, "text"), non-number fields in the picker
  "to compare in a condition", text inputs in Try it. AI builder prompt mentions conditions.
- Verified: a scratch script ran 24 formulas through `evaluate` and through `toMongo` on a private mongod (:27955)
  — same results, including a row formula through `formulaPipeline`; checkFormula refuses text outside a
  comparison, a choice field in a sum, `1 < x < 3` and `if` with two arguments; the panels' copy gives the same
  results. `tsc` clean in backend, admin and mint-tenant. Not deployed.

## 2026-10-17 — Formula blocks
- The user: formulas are too hard for general users — build them by picking or dragging blocks; an If asks for
  its condition, then the value, then the otherwise, with more conditions as needed; typing stays.
- admin + mint-tenant `app/builder/_components/FormulaBlocks.tsx` (new): edits the engine's own `Node` tree;
  an empty box is a `ref` with no key (`HOLE`, counted by `holesIn`). Shelf of draggable blocks and fields
  (HTML5 drag, `application/x-mint-formula-block`), a menu per box ordered by what it wants (value / condition /
  compared), If chains shown as If / Otherwise if / Otherwise with Add another condition, comparisons with a
  choice field's options as a list. `FormulaModal`: Build with blocks (default when the formula parses) / Type it;
  unfinished blocks leave the text empty so Save stays off; `scrollBehavior='inside'` (tall content was clipped);
  Try it lists a choice / yes-no field's values. `FieldInfo` gains `options` and `yesNo` (SettingsEditor via
  choicesOf + model enum; modelKinds via field options / boolean).
- Verified in the browser pane on a throwaway page (deleted): a saved formula opens as blocks; If → Compare →
  Discount type → Percentage → values built by clicks and drags; Add another condition / remove; Try it gives 185
  (flat) and 180 (percentage); Save returns `subtotal - if(discountType = "percentage", subtotal * discount / 100,
  flatDiscount)`. `tsc` clean in admin and mint-tenant. Not deployed.

## 2026-10-17 — Formula editor: one screen, built by clicking
- The user: the blocks were still too much — one view, the formula bar at the bottom, no drag and drop; a clicked
  button or picked field goes into the formula; fields from a dropdown as before; the formula locked by default,
  built by the buttons, with a button to unlock and type.
- admin + mint-tenant `app/builder/_components/FormulaEditor.tsx` (new; `FormulaBlocks.tsx` removed): button rows
  (Fields dropdown + a choice field's values when checking one, Values: number / text / Yes / No, Calculate:
  + − × ÷ % and round… max, Decide: If, Otherwise if, = ≠ > ≥ < ≤, and, or, not) over a locked formula bar that
  draws the `Node` tree as formula text with labelled empty boxes (condition / then / otherwise / compare with…).
  A pick fills the highlighted box and moves on to the next; a field picked for a condition becomes `field = …`;
  operators after a finished piece wrap it the way typing would (precedence-aware climb), and on an empty box right
  after an operator they change that operator; clicking a part or its sign highlights it; Remove / Backspace,
  Undo / ⌘Z, Clear. Type it yourself → textarea (buttons insert at the cursor; empty boxes become `___`); Back to
  buttons parses it again (`___` → empty box) or says what's wrong.
- `FormulaModal`: no mode switch; shorter intro; caret under the error only while typing.
- Verified in the browser pane on a throwaway page (deleted): If → Discount type → Percentage → Subtotal × Discount
  ÷ 100 → Flat discount gives `if(discountType = "percentage", subtotal * discount / 100, flatDiscount)`; Otherwise
  if + Remove; unlock, `+ 5`, lock; save and reopen; click × then Round wraps `subtotal * discount`; Undo. `tsc`
  clean in both. Not deployed.

## 2026-10-17 — Model fields list: clearer rows, an open field that stands out
- The user: the model fields list works but an opened field doesn't stand apart from the rows around it; plan and
  improve the page. Looked at it in the browser pane first (a 9-field Invoices model at 1280px): More / delete and
  the summary badges wrapped onto extra lines, the open row looked the same as the closed ones (only More → Less),
  options showed twice when open, and the form preview didn't relate to the list.
- admin + mint-tenant `app/model-builder/_components/FieldsEditor.tsx`: one line per field (grip, kind, name, type,
  Required, chevron, ⋯) with a line under it for the API name, what the kind needs (links to…, formula, section's
  fields, component / address pickers in mint-tenant) and summary chips (default, allowed values, no duplicates,
  not in the table, was <kind>). A click on the row (not its inputs — `INTERACTIVE`) opens or closes it; the open
  field gets a blue edge + ring and shadow, a tinted header, room above and below, a Done button, and Esc closes it;
  opening one off screen scrolls it into view. Open, the chip input for options is hidden (the labelled list edits
  them; Allow several moved there). `RowMenu` (⋯): Duplicate (key `<key>Copy`, opened with its name selected), Add a
  field below (KindPicker with an insert index), Move up / down, Remove field. A row with a problem gets a red edge.
  `open` / `onOpenChange` props let the page hold the open field.
- `FormPreview`: `active` marks the open field, `onPick` opens a field by clicking it (the preview stays inert
  otherwise). Wired in `ModelEditor` and `ModelWizard` through `ModelPanels` (`openField` / `onOpenField`); the
  Fields panel's subtitle says to click a field.
- Verified in the browser pane on a private backend + database (scratch copy, port 5071; test user
  tess.fields@example.com): rows on one line; open Status (edge, preview marked); click Issued on in the preview →
  opens and scrolls; Esc closes; ⋯ → Duplicate → "Paid (copy)" / paidCopy opened; Undo all; light and dark.
  `tsc` clean in both apps (admin not opened in a browser). Not deployed.

## 2026-10-17 — Page settings fields: the same highlight and ⋯ menu
- The user: give the Fields & rules list in a page's settings the same open-field highlight and ⋯ menu.
- admin + mint-tenant `app/builder/_components/SettingsEditor.tsx` (`FieldRow`): a click on the row (not its
  inputs) opens or closes it; open, it gets the blue edge + ring and shadow, a tinted header, room above and below, a
  Done button, and Esc closes it; an opened field off screen scrolls into view (`setting-<key>` ids). More / Less →
  a chevron; the trash button → `RowMenu` (⋯): Move up / down, Duplicate (fields from linked records only — the
  others are the model's own fields, one row each), Put back as it started (when changed), Copy the API name,
  Remove from the page. Rule chips no longer open the row themselves (the row click does). New `RowActions`:
  `move`, `duplicate`.
- Verified with headless Chrome on the private backend (port 5071): Invoices → Fields and their rules; Status opens
  by a row click (edge, tinted header), Esc closes, ⋯ shows Move up / Move down / Copy the API name / Remove from
  the page, Move down swaps Status and Issued on. `tsc` clean in both apps. Not deployed.


## 2026-10-20 — Project dashboard suggestions: featured cards, after the widgets
- The user: make the dashboard's suggestions look like a "Featured tools" row (big cards, icon tile, title, two-line
  text, a secondary link bottom-left, a button bottom-right, arrows to scroll), and put them at the very end when the
  dashboard has other things on it.
- admin + mint-tenant `components/library/tenant/ProjectSuggestions.tsx`: `SuggestionCard` is a 372px card (86% on
  phones) — tone icon tile (a check when done), Start here / Done badge and a round Mark done toggle top-right, title,
  text clamped to two lines, the guide link bottom-left and the action button (solid; outline once done) bottom-right.
  New `CardRow`: one row that scrolls sideways with scroll snap and a hidden scrollbar, back / forward arrows that
  switch off at either end. Header keeps the count, progress bar and Hide. New prop `at: 'top' | 'bottom'` sets the
  spacing (and the "Show suggestions" link's).
- admin + mint-tenant `app/dashboard/page.tsx`: app projects show the suggestions first only when there are no saved
  widgets (and not while loading), else after `DashboardGrid`; website / API projects show them after the overview
  and widgets.
- Verified on a throwaway page (deleted) in the browser pane at 1280×800, dark and light: cards render, no label is
  cut off, the forward arrow scrolls to the end and switches off. `tsc` clean in both apps. The real dashboard wasn't
  opened (no backend running). Pushed mint-tenant `6ff6bda`, admin `a1908f8`; not deployed.

## 2026-10-20 — Dashboard suggestions: to the screen edge; model steps on websites
- The user: the card row should run to the end of the screen (no right padding), and the model steps were missing —
  show them when the user has permission.
- admin + mint-tenant `ProjectSuggestions.tsx`: `CardRow`'s scroller gets a negative right margin equal to MainBody's
  side padding (`BLEED`, from `padding.BASE/MD/LG`), plus a spacer after the last card so scrolled to the end it stops
  where the padding would. Website projects' cards: site setup, pages, **model, records**, dashboard, team, AI,
  guides. The model, sidebar and dashboard cards show only with the `build` right; the built-models query now runs
  for any project type when the user has `build`. Dashboard card's button "Open builder" (the guide label was cut).
- Verified on a throwaway page wrapped in `MainBody` (deleted) at 1280px: the scroller's right edge = the window's,
  no sideways page scroll. Permission filter checked by `tsc` only (no backend running). Pushed mint-tenant
  `2a3e5fa`, admin `345ac01`; not deployed.

## 2026-10-20 — Model builder: a new sidebar section from the picker
- The user: when creating a model you can pick an existing sidebar section but not make one there.
- admin + mint-tenant `app/model-builder/_components/SectionSelect.tsx` (new): the section dropdown with
  **+ New section…** last. It opens the sidebar builder's own `SectionDialog` (name, icon, show, tooltip,
  description), creates the section with the usual `post` on `sidebarcategories` (no new RTK endpoint;
  `priority: 0` puts it last in the sidebar, the required field the settings validator asks for), invalidates
  `builder` (options reload) + the live sidebar tag, and picks it. Used in the model wizard's Finish step
  (`ModelWizard`), the model page's Basics → Sidebar (`ModelPanels`) and the feature wizard's "New pages go in"
  (`FeatureWizard`, beside "A new category: <title>").
- `app/sidebar-builder/_components/SectionDialog.tsx`: optional `saving` (button spinner).
- MCP `plan_feature` / `build_feature` unchanged: they already take a section name or `"new"` (one named after the
  feature); an unknown name still falls back to the plan's default — not changed here.
- Verified with headless Chrome on the :3073 mint-tenant / :5071 backend: Finish step → + New section… →
  "Suppliers" → Add section → picked, summary says "In the sidebar under Suppliers"; Create → the sidebar shows
  SUPPLIERS › Vendors after a reload. `tsc` clean in both apps (admin's only errors are in generated `.next-*` types).
  The feature wizard's picker made and picked “Logistics” the same way. Pushed mint-tenant `bc38f8b`, admin `24cde37`,
  mint-docs `21d9401` (models, getting started, sidebar guides); not deployed.

## 2026-10-20 — SSLCommerz and bKash as payment providers (widgets W-07b part 1)
- The user: "add sslcommerz and bkash widgets" → "i mean on payments".
- backend: adapters `library/functions/payments/sslcommerz.ts`, `bkash.ts`; `payments.function.ts` (settings,
  keys, `checkPaymentKeys`, checkout options by currency, provider sessions, `sslcommerzReturn` / `sslcommerzIpn` /
  `bkashReturn`); `SitePaymentSettings.sslcommerz/bkash` (secrets sealed), `SitePayment.successUrl/cancelUrl`;
  return + IPN routes in `routes-public/index.ts`; tenant `PUT /payments/settings`, `POST /settings/check {provider}`;
  checkout widget's test hint per provider. Details in `docs/widgets/CHANGELOG.md`.
- mint-tenant + admin (same file): `/site-payments` SSLCommerz and bKash panels, per-panel Save/Check, return pages
  saved apart, "Paid with" column; `tenantApi` types; GuideLink anchors.
- mint-docs `/payments` (Connecting SSLCommerz / bKash, statuses, troubleshooting), widgets guide; website changelog,
  FAQ, features line.
- Verified: `payments-bd.mjs` 31/31 and `check` 7/7 against the real SSLCommerz and bKash sandboxes (both paid in
  headless Chrome; forged returns / IPNs / paymentIDs change nothing; risky held); Stripe `payments.mjs` all passed;
  the page in the browser pane. `tsc` clean in all five repos. Not deployed.

## 2026-10-21 — Find any project: Projects search, projects in ⌘K
- The user: "also add a search on the all projects page, also when organization page, search from navbar, search
  should fetch projects too".
- mint-tenant + admin (same files): `ProjectsBoard` — a search beside the kinds (name, publicSlug, description,
  domains; Enter opens the only match; "No project matches"). `menu/SearchMenu` — projects from auth/self (this
  organization's + `organizations[].projects`), by name / address / description: on organization pages first (all,
  up to 8, before typing), inside a project after the pages once typed; another organization's opens through
  `useOpenAnyProject` (switches). Fixed: Enter read a stale list (key handler now reads `dataRef`). No backend change.
- Verified with headless Chrome (mint-tenant :3083 / backend :5082): the board's search ("bak" → Corner Bakery, "zzz" →
  no match), ⌘K on /projects listing the three projects before Pages, "crm" → Clinic CRM, Enter opened it, inside it
  "ord" → Orders API. `tsc` clean in both apps. Pushed mint-tenant `a75f0dd`, admin `23f8375`, mint-docs `a63fca2`
  (projects#switching, pages#navbar-search), website `3e0f438`; not deployed.

## 2026-10-26 — WO-55 Website setup: connect your own code
- The user asked for a "website setup" page in the tenant panel: connecting a website (React, plain HTML) to the
  project, analytics, SEO and which env key goes where.
- mint-tenant `fade8ff`: `/website-setup` page (keys, per-framework steps, settings table), PROJECT_PAGES, GuideLink
  anchors, Site setup button. backend: Site → Website setup in `tenantNav.function.ts`. mint-docs `80ebef7`, website
  `f1b5497`.
- Verified: browser pane against a private backend — the page, tabs, phone width; the plain-HTML snippet's code read the
  site, a page by slug and its SEO cross-origin. `tsc` clean in mint-tenant and mint-docs. Not deployed.

## 2026-10-26 — WO-56 Visitor analytics
- The user asked for richer tenant analytics: IP, ISP and location, which user visited which page in order, and where
  visits come from (Google, Meta…).
- backend: tracker sends screen/language/timezone, customer token or identify(), ad click ids, entry page, time on page
  and scroll; `visitorAnalytics.function.ts` records it (channel/source, masked IP option, ISP via ipwho.is) and keeps
  `WebsiteVisitor` summaries; analytics router `/visitors`, `/visitors/:id`, `/live`, new `/top` dims, avgDuration;
  `tracking.visitorIp` setting. mint-tenant: Analytics tabs Overview / Visitors / Live, a visitor's journey page, the
  IP setting card. mint-docs: analytics guide sections. website: features + changelog.
- Verified: smoke `visitor-analytics.mjs` 41/41 (private backend :5073, real ipwho.is lookups); headless Chrome
  screenshots of every new screen at 1280 and 390 wide. `tsc` clean in backend, mint-tenant, mint-docs. Not deployed.

## 2026-10-28 — WO-57 Pinned projects
- The user asked to pin important projects to the top of the organization's dashboard, latest pin first.
- backend: `OrganizationMember.pinnedProjects`; projects list returns `pinnedAt`; `PUT|DELETE /tenant/api/projects/:id/pin`;
  project delete clears pins. mint-tenant: `usePinProjectMutation`, ProjectsBoard Pinned group + card menu Pin to top / Unpin
  (menu now shown to members without Manage projects, with only the pin item). mint-docs: projects#pinning. website: changelog.
- Verified: API script on a private backend (:5073); browser pane on mint-tenant :3075 (pin via menu → first in Pinned,
  unpin → back to All projects). `tsc` clean in backend and mint-tenant. Not deployed.


## 2026-11-16 — Commerce panel (docs/commerce-panel CP-01…05)
- The user asked for a commerce panel like the tenant panel for an e-commerce project's own people: logins with email and
  password tied to one project (a `PanelAdmin` model; one email, one project), the store pre-built, no models, settings,
  automations or developer tools — couriers and email accounts allowed.
- backend (caaa02b9, 9f7f75a0): `panelAdmin.model.ts`, `panelAdmin.function.ts` (fixed keys, path guard, self payload),
  `panelAuth.router.ts`, `panelAdmins.router.ts`, tenantProtect accepts kind `panel`, couriers/mail routes accept
  `manage-couriers` / `manage-email`, `/people` + `/access-users` refuse store logins, `tenantNav(…, { panel })`,
  `PUT commerce/couriers/:id/use`. Plan + decisions: `docs/commerce-panel/README.md`.
- mint-tenant (5cb41ee + domain link): `/panel-admins` page, `/store/couriers`, courier switch uses the new route,
  email accounts open to `manage-email`.
- mint-commerce (new repo): copy of mint-tenant at 5cb41ee with `IS_COMMERCE_PANEL`; Vercel project `mint-commerce`,
  domain commerce.mintapp.site (Vercel DNS, verified).
- Verified: smoke `commerce-panel.mjs` all passed on a private backend (:5091); mint-commerce in headless Chrome against
  it — sign-in → the store, sidebar is the store's own, model builder / store settings / projects / automations bounce
  to the store, Couriers / Email / Security open; `tsc` clean and `next build` passes. Backend not deployed.
- 2026-11-16: backend deployed by the user; live `panel/auth/login` answers (400 on a wrong password), commerce.mintapp.site 200.

## 2026-11-16 — Commerce panel CP-06/07: store + site settings, store logins' own MCP
- Asked: the commerce panel should have Store settings (store, product, search, delivery, POS, printer, payment) and site
  settings, and "a new MCP which can only have permissions for it's own panel … no developer permissions".
- backend: PANEL_PERMISSIONS + `manage-store` (commerce PUT /settings, search settings/learn/rebuild) and `manage-site`
  (site.router mayBuild; domains still manage-projects); panel sidebar: all Store settings pages, Site → Site settings,
  AI → Connect AI. ApiKey `panelAdmin`; `routes-tenant/commerceMcp.router.ts` at /tenant/commerce-mcp; mcp.router
  `PANEL_TOOLS` + panel instructions; /tenant/mcp refuses store keys; panelAuth `/mcp-keys` GET/POST/DELETE.
- mint-commerce: /store/settings and /site-setup open (Domains tab, Connect your code, Pages hidden; titled Site
  settings); new /connect-ai page (keys + how to connect Claude, ChatGPT, Claude Code).
- Verified: smoke `commerce-panel.mjs` + `commerce-settings.mjs` all passed on a private backend (:5091); headless Chrome
  on mint-commerce :3044 — the seven settings pages, Site settings and Connect AI open for a store login, /store/setup
  bounces. `tsc` clean in both. Backend not deployed.

## 2026-12-01 — WO-60 Spaces (docs/spaces SP-01…05)
- Backend: `spaces.function.ts` (address cleaning, reserved names, availability + suggestion, `spaceUrl`);
  `GET /tenant/api/projects/address`; `address` on `POST /tenant/api/projects` (409 `address_taken`);
  `publicProject.spaceUrl`; `GET /panel/auth/space/:space`; `space` on panel login + demo (`wrong_space`).
- mint-panel: space from host, storage keys `<key>:<space>`, login shows the project and sends `space`,
  other-app projects move to their app's sign-in.
- mint-tenant: New project page `/projects/new` (ProjectWizard: Kind → Name & address → Options → Review),
  Panel users shows the project's own sign-in address.
- Vercel: `*.mintapp.dev` added to mint-panel (verified; Vercel DNS).
- Verified: `scripts/tenancy-smoke/spaces.mjs` + panel-users.mjs on a private backend (:5097); headless Chrome
  on `<space>.localhost`. Backend not deployed.

## 2026-12-01 — WO-60 Spaces SP-06: every kind of project on mintapp.dev
- mint-panel `src/proxy.ts`: on `<space>.mintapp.dev` / `<space>.localhost`, a store / SEO / accounting space is
  passed on to its app (fetch, redirects turned back to the address); matcher takes every path on those hosts. Same
  file in mint-commerce, mint-seo, mint-accounting (it only acts in the panel app).
- mint-commerce, mint-seo, mint-accounting: SP-03 ported (space from host, keys `:<space>`, space sign-in page).
- mint-tenant Panel users: every project's sign-in address is its own `<space>.mintapp.dev`.
- Verified locally: shop-space.localhost:3797 served the commerce app (title, `/_next` files, redirect
  `/dashboard` → `http://shop-space.localhost:3797/`); beta-space.localhost served the panel app.

## 2026-12-06 — WO-60 Spaces SP-07: show the panel address, change the address once a month
- Backend: `TenantProject.previousSlugs` + `addressChangedAt`; `spaces.function.ts` `bySlug`, `changeAddress`,
  `nextAddressChange`, `ADDRESS_CHANGE_DAYS = 30`; `PUT /tenant/api/projects/:id/address` (400 `address_same` /
  `address_change_too_soon` + `nextChangeAt`, 409 `address_taken` + `suggestion`); `GET /projects/address?project=<id>`;
  old addresses still found by the Stripe/SSLCommerz webhooks, site hosts, `/tenant/api/p/<old>/`, panel login `space`;
  `/panel/auth/space/<old>` → `movedTo`; `publicProject` has `previousSlugs`, `addressChangedAt`, `nextAddressChangeAt`;
  chatbot conversations (kept by address) move along.
- mint-tenant: Project settings → Addresses (panel `<address>.mintapp.dev` with copy + Open, tenant panel address, old
  ones, Change address dialog reusing the wizard's AddressField); PanelGuard sends `/<old>/…` to `/<new>/…`.
- mint-panel `proxy.ts`: an old space host redirects 308 to the new one, path kept.
- mint-docs: projects guide (#project-address, #project-settings).
- Verified: `spaces-address.mjs` (21 checks) + `spaces.mjs` passed on a private backend (:5083); browser pane on mint-tenant
  :3085 (change, lock until next month, old link forwarded, taken-address refusal); mint-panel :3783 curl with Host
  headers (old → 308 to new, new and unknown unchanged). Backend not deployed.

## 2026-12-15 — WO-61 Bots in analytics
- Backend: `botDetect.function.ts` (new), `WebsiteEvent.bot` + index, `WebsiteVisitor.bot`, `recordBatch` / `recordCrawl`
  in `visitorAnalytics.function.ts`, `public.router.ts` (`/track` keeps bots, `POST /track/crawl`, robots/sitemap/head
  logging), `track.ts` (`webdriver`), `analytics.router.ts` (people-only filter everywhere, `/bots`, `/bots/hits`,
  summary `bots`), `edgeWorker.code.ts` 1.0.3, `scripts/markBots.js`, smoke `bots.mjs`; `analytics.mjs` and
  `visitor-analytics.mjs` updated (bots recorded apart; test IPs off Google's network).
- mint-edge 1.0.3: reports bot page hits to `/track/crawl`.
- mint-tenant: Analytics → Bots tab, Overview bots line, tenantApi hooks, GuideLink anchors.
- mint-docs: analytics guide `#bots`, `#bot-kinds`, `#bot-indexing`, `#bot-hits`.
- Verified: bots.mjs 31/31, visitor-analytics.mjs, edge tests (src + dist), headless Chrome screenshots of the tab.
- Not deployed. Prod backfill (`markBots.js --apply`, 492 events in the dry run) waits on the user's yes.

## 2026-12-15 — WO-61 deployed + prod backfill
- The user deployed the backend; prod has `project_1_bot.kind_1_createdAt_-1` and marks new hits.
- `node scripts/markBots.js --apply` on prod: 492 events from cloud networks marked (same as the dry run), 444
  visitors. Last 30 days now: 2,518 page views = 290 bots + 2,228 people. A second dry run finds nothing left.

## 2026-12-15 — WO-61 Bots tab in mint-seo
- mint-seo: the same `Bots.tsx` (Cloudflare hint names the Connection page), `?tab=bots`, Overview bots line,
  tenantApi `getAnalyticsBots` / `getAnalyticsBotHits`, GuideLink anchors. Checked in headless Chrome as an SEO login
  against a private backend (:5079).

## 2026-12-26 — WO-62 Previous / Next on record pages
- Backend: `GET /<route>/get/stack/:id` (`library/controllers/crud/getStack.controller.ts`, `routes-admin/common/router.ts`),
  `library/functions/listOrder.function.ts`, `getAllDocuments` sorts ties by `_id`; smoke `stack.mjs`.
- mint-tenant: Prev / Next beside the breadcrumb, the table's filters kept in the record's address.
- mint-docs `pages#view-next`; website changelog entry.
- Verified: stack.mjs 41/41, navsearch 41/41, formula-links 25/25, empty-search 11/11 on private backends; browser pane on
  mint-tenant :3047 (filtered walk to the end and back, tab kept, no filters, 375px). `projects.mjs` has 2 failures (model
  count, delete an empty project) that are the same without this change.

## 2026-12-27 — WO-63 A page's filters over MCP
- `library/controllers/mcp/pageFilters.ts` (new), `mcp.router.ts`: `update_page { filters }`, `get_model` `page.filters`.
- `routeRegistry.function.ts`, `getFilters.controller.ts`, `builder.controller.ts`, `validate.ts`, `resolveRoute.function.ts`:
  project pages use their saved filters once set (`ownFilters`); `models.controller.ts` keeps has-value filters.
- Verified with `page-filters.mjs` (new, 27 checks); see WORK_ORDERS WO-63. No migration.

## 2026-12-27 — WO-64 The super admin's MCP and Connect AI page
- `library/controllers/mcp/platform.tools.ts` (new), `mcp.router.ts` (`only: 'admin'`, scope `manage`), `apiKey.model.ts`,
  `features.controller.ts` (`manage` only outside a project), `scripts/seedConnectAi.js` (new, sidebar link under Settings).
- Admin: `/connect-ai`, `/docs/connect-ai`. Verified with `platform-mcp.mjs` (new, 44 checks); see WORK_ORDERS WO-64.
  No migration; run `seedConnectAi.js` once per database.

## 2026-12-30 — WO-65 SMS marketing
- Marketing widget for the team, BulkSMSBD on each project's own account, contacts, groups, campaigns, calendar, dashboard and
  stop links (`library/functions/marketing/`, `routes-tenant/marketing.router.ts`, `routes-public/smsLinks.ts`); `marketing` is a
  reserved page name; see WORK_ORDERS WO-65 and `docs/marketing/EMAIL_SMS.md` §15.
- Verified with `marketing.mjs` (new, 103 checks) against `sms-stub.mjs`. No migration. Not deployed; mint-webpage's `/l/:code`
  rewrite goes live before the first campaign.

## 2026-12-31 — WO-65 ES-10, email step of Marketing
- `functions/mailProviders.function.ts`, `functions/mailDomain.function.ts`, `functions/marketing/mail.ts` (new); `mailAccount.model.ts`
  (`username`, `perHour`, `perDay`), `marketing.model.ts` (`settings.mail`), `marketing/setup.ts` (channels), `mailAccounts.router.ts`
  (`GET /:id/domain`), `marketing.router.ts` (`/mail`, `/mail/test`, `/mail/domain`). Email in Marketing needs `MARKETING_EMAIL=on`.
- mint-tenant: `marketing/_components/MailAccount.tsx`, `email-accounts/_components/DomainReady.tsx` (new), set-up steps by channel,
  Settings per channel, ConnectDialog username and big-list services. mint-docs: `marketing-email-account`, `email-big-lists`, `email-domain`.
- Verified with `marketing-mail.mjs` (new), `marketing` (103, email off), `mail`, `mail-accounts`, `mail-designs`, and in a browser
  (light, dark, phone, email on and off). No migration. Not deployed.

## 2026-12-31 — WO-65 ES-11, designs into emails
- `functions/marketing/email/{types,clean,validate,render,plain,checks,brand,tags,preview}.ts` (new), `POST /marketing/email/preview`
  (`marketing.router.ts`), `valueOf` exported from `marketing/sms.ts`. Our own renderer instead of MJML (memory), no new package.
- Verified with `marketing-email-design.mjs` (new, 85 checks), `marketing` (103, email off), `marketing-mail` (37), `mail-designs`,
  `mail-accounts`, and beside MJML's version of the same email in Chrome (700 and 375 px). Not seen in real Outlook or Gmail.
  Not deployed; no migration. Nothing in the panel uses it before ES-12.

## 2026-12-31 — WO-65 ES-12, the email designer
- Backend: `functions/marketing/email/{draw,designs,starters}.ts` (new; `preview.ts` is now in `designs.ts`), `brand.ts` (saved brand), `render.ts` split,
  `models/tenancy/marketing.model.ts` (`MarketingEmail`, `brand`), `/marketing/email/*` routes, `tenantNav` ("Templates" while email is on).
- mint-tenant: `src/app/marketing/_email/**` (new), `marketing/templates/**` (tabs, new, quick, designer), `marketingApi.ts`, four guide links.
- mint-docs `/marketing`: Saved emails, Designing an email, Preview and test, Your brand in emails.
- Verified: `marketing-email-design` (103), `marketing-email-saved` (24, new), `marketing-mail` (37), `mail-designs` (24) with email on; `marketing` (103) and
  `mail-accounts` (33) with it off; in Chrome: typing, names, links, lists, paste, dragging, columns, products, pictures, undo, autosave, two people at
  once, a lost connection, preview, test, quick email, Brand, Bangla, light, dark, phone, and email off. Not deployed; no migration.
  Not seen in real Outlook or Gmail, nor on a real phone.

## 2027-01-01 — WO-65 ES-13, email campaigns
- Backend: `functions/marketing/{codes,who,running}.ts`, `email/{deliver,limits,batch,campaign}.ts` (new); `campaigns`, `engine`, `contacts`, `dashboard`,
  `setup`, `mail`, `mail.function` and `routes-public/smsLinks.ts` (unsubscribe, one-click, opens) for both channels; `MARKETING_EMAIL` removed.
- mint-tenant: `marketing/campaigns/**` (email steps, `[id]/email`), `Report`, `Calendar`, dashboard, contacts, groups, templates, settings.
- mint-docs `/marketing`: Step 2: an email, The report of an email, How people unsubscribe; now "Email and SMS marketing".
- Fixed: a report's people stayed at "Waiting" after it finished; the stop link's built-in address (live sets its own) was the expired mintapp.shop.
- Verified: `marketing-email-campaign` (73, new), `marketing` (103), `marketing-email-design` (103), `marketing-email-saved` (24), `marketing-mail` (37),
  `mail-accounts` (33), `mail-designs` (24); production build; in Chrome: an email campaign from start to report, two people at once, opens, clicks,
  unsubscribing, SMS from start to scheduled, one and both channels, dark, phone, view-only. Not deployed; no migration.
  Not seen in real Outlook or Gmail, nor on a real phone.
- Deployed the same day with ES-10…ES-12: backend v358, then v359 (emails link to `www.mintapp.site/l/`; the bare domain answers with a redirect, which
  one-click unsubscribe can't rely on; checked in `marketing-email-campaign`, now 74), mint-tenant, mint-docs.

## 2027-01-01 — WO-65 ES-14, a sign-up form for websites and the contacts API

- Widget `signup` (Widgets → Sign-up form): a card, one line, or a button that opens the card; asks for email, phone or both, a name, a tick box; puts
  people in a group; confirming by email, on by default. `Mint.signUp()` for a site's own form.
- Backend: `functions/marketing/{signup,api}.ts`, `routes-public/widgets/signup.ts`; private widget options and texts; confirm page under `/l/<code>`.
  Contacts API with a server key: `/public/api/marketing/contacts`, `/contacts/stop`, `/groups`. `marketing` is reserved for custom endpoints.
- mint-tenant: the form in the wizard (its group made on the spot, notes about what Marketing here can't send yet), "Waiting to confirm" and where a
  contact came from, "Came from" in groups that fill themselves. "Search" no longer shows a second time as "Soon". The preview shows a form in the page.
- mint-docs: Sign-up form (Widgets), A sign-up form on your website and From your own server (Marketing), a line under Server keys.
- Verified: `marketing-signup` (62, new), `marketing` (103), `marketing-email-campaign` (74), `marketing-email-design` (103), `marketing-email-saved` (24),
  `marketing-mail` (37), `mail` (26), `mail-designs` (24), `widgets` (18), `widgets-setup` (70), `widgets-cart` (48), `customer-reset` (32), `public` (42),
  `api-builder` (78), `project-keys` (26); production builds of mint-tenant and mint-docs; in Chrome: the wizard, the three layouts on a plain page
  (computer, phone, dark), confirming, contacts. No migration. Not seen in a real inbox.
- Deployed the same day: backend v360, mint-tenant, mint-docs. Left: mint-webpage.
- `projects.mjs` has 2 old failures: since WO-59 a new project starts with the Key values model, and the script expects none.

## 2027-01-01 — WO-65 ES-15, Twilio and SMS to more than one country

- A project can connect Twilio beside BulkSMSBD and send to any number of countries; each country goes through one gateway, at its own price.
- Country rules in one table (`functions/marketing/rules.ts`): hours by the clock there, whether links get through, how people stop.
- Delivery reports and STOP / START answers from Twilio, signed: `routes-public/smsHooks.ts`. The reply address is never taken over without asking.
- mint-tenant: set-up and Settings with accounts and countries, "As seen in", cost and start per country in Check and send, Delivered in the report and on
  the dashboard, costs in two currencies side by side, gateways that work listed before those that are coming.
- mint-docs: Choosing an SMS gateway, Your Twilio account, SMS to more than one country, People who answer STOP; the report, stopping and check sections.
- Verified: `marketing-twilio` (92, new), `marketing` (104), `marketing-signup` (62), `marketing-mail` (37), `marketing-email-campaign` (74),
  `marketing-email-design` (103), `marketing-email-saved` (24), `widgets` (18), `widgets-setup` (70), `widgets-cart` (48), `customer-reset` (32), `public` (42),
  `mail` (26), `mail-designs` (24), `api-builder` (78), `project-keys` (26), `tenant-auth` (27), `org-1` (13); `projects` has its 2 old failures. In Chrome:
  set-up with both gateways, settings, writing, checking, report, dashboard; computer, phone, dark. Never a real gateway or phone.
- Deployed the same day: backend v361, mint-tenant, mint-docs; mint-webpage on 2027-01-02.

## 2027-01-02 — WO-65 ES-16, any other SMS company

- A project can connect up to five SMS companies of its own: the address, the fields, the key and how numbers are written
  (`functions/marketing/gateways/own.ts`, `ownHttp.ts`, `POST /sms/confirm`).
- The test shows the company's answer and asks if the SMS arrived; the owner picks the part that shows it worked, and campaigns count only that as sent.
- Only https and public addresses, no redirects. Keys are sealed and never sent to another server than the one they were saved for.
- mint-tenant: "Another SMS company" in set-up and Settings, a form that fills itself in from a pasted example.
- mint-docs: Another SMS company; the gateway, report and dashboard sections.
- Verified: `marketing-own-gateway` (104, new), `marketing` (104), `marketing-twilio` (92), `marketing-signup` (62), `marketing-mail` (37),
  `marketing-email-campaign` (74), `marketing-email-design` (103), `marketing-email-saved` (24), `widgets` (18), `widgets-setup` (70), `widgets-cart` (48),
  `customer-reset` (32), `public` (42), `mail` (26), `mail-designs` (24), `api-builder` (78), `project-keys` (26), `tenant-auth` (27), `org-1` (13);
  `projects` has its 2 old failures. In Chrome: set-up, test, changing it and a second country; computer, phone, dark. Never a real SMS company or phone.
- Deployed the same day: backend v362, mint-tenant, mint-docs, mint-webpage.

## 2027-01-02 — WO-65 ED-01…ED-05: the email designer, second time

- Emails can have up to four columns of any width, cards, a colour or picture behind a section, parts only for phones or computers, points, tables, menus,
  countdowns and social icons. All of it optional: saved emails are as they were.
- 25 ready sections in English and Bangla, sections kept for later, earlier versions for 90 days, and a JPEG or PNG copy of every picture (`/marketing/email/sections`, `/versions`, `/pictures`, `/read`).
- mint-tenant: blocks, sections and an outline beside the email; "+", "/", handles to resize, pictures dropped or pasted, crop, turn and flip, copy between emails,
  a live phone with dark mode, checks and size while you work, ten looks, "Write it with your AI", the email's HTML.
- mint-docs: six new parts under Designing an email.
- Verified: `marketing-email-designer` (58, new), `marketing-email-design` (107), `marketing-email-saved` (24), `marketing-email-campaign` (74), `marketing` (104), `marketing-mail` (37),
  `marketing-signup` (62), `marketing-twilio` (92), `marketing-own-gateway` (104), `mail-accounts` (33), `mail` (26), `mail-designs` (24), `customer-reset` (32), `widgets` (18),
  `widgets-setup` (70), `widgets-cart` (48), `media` (15), `cms-media` (24), `public` (42), `api-builder` (78), `project-keys` (26), `tenant-auth` (27), `org-1` (13); `projects` has its 2 old
  failures. In Chrome: everything above by hand, on computer, small laptop and phone widths, in the dark panel, in Bangla, and in a campaign. Never a real inbox.
- Not deployed.
