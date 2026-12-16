# Mint Accounting — handoff for the next Claude session

Read this first if you're picking up the accounting work (for example from another Claude account after a usage
limit). It stands alone: you won't have the previous session's memory files.

## What we're building

A DiziCashier copy on Mint. A new project type **`accounting`**; creating one installs DiziCashier's books (models,
chart of accounts, settings, roles, reports) as a blueprint. Its panel logins sign in at a new app **mint-accounting**
(**accounting.tcrypt.site**) with DiziCashier's sidebar and screens in Mint's look. Plan: `README.md` (decisions
D1–D14). Every DiziCashier page/form/setting/report: `DIZICASHIER_INVENTORY.md`. Work orders: `WORK_ORDERS.md`
(AC-00…20).

The user's words (2026-11-28): "replicate this system using mint … separate panel, accounting.tcrypt.site, mint theme
but panel similar to dizicashier (functionalities, sidebar structure), create an app category accounting, if an
accounting app is created users can log in to this panel, create a demo app … functionalities should be exactly like
dizicashier." The user's own DiziCashier login (company "Mint", ID 015779) can be opened in the browser pane to check
behaviour — **look only, never create/edit/delete there** unless the user says so.

## Repos

All under `~/Desktop/proj/e-mint` (the folder itself is not a git repo).

| Folder | Repo / branch | Notes |
|---|---|---|
| `backend` | branch `v3`, push to remote **`mint`** | Heroku deploy is manual (the user). Push ≠ deploy |
| `mint-tenant` | `origin` main | where project owners work; gets the Accounting card (AC-01) |
| `mint-panel` | `origin` main, push = deploy panel.tcrypt.site | the copy source for mint-accounting |
| `mint-accounting` (AC-05) | aiasifistiaque/mint-accounting main (private), push = deploy accounting.tcrypt.site | `NEXT_PUBLIC_PANEL_APP=accounting`, port 3760 |
| `mint-docs` | `origin` main | guide `/accounting` (AC-20) |

## Rules the user set

- Commit + push every WO when done, then go on. Stage only your own files (`git commit -m … -- <paths>`); other Claude
  sessions edit the same repos. Never `git add -A`, stash, reset or switch branches.
- No bare `prettier` (tabs + single quotes). Every modal = shared Dialog parts; confirms = `PromptDialog`
  (`tone='default'` for non-delete). Dropdowns = cl `Dropdown`. No backdrop blur.
- Doc links on every step of a new tool. Plain words in the UI. No server-side AI calls (AI = user's own AI over MCP).
- Panel apps: never import `store/store.ts` from a feature module; set the token via `dispatch(refreshAuth(t))`.
- RTK Query endpoint names are global — grep before adding.
- New table routes: register in the Admin preferences map.
- No next/image, no next/font/google. Turbopack: node_modules must be a real folder (`cp -cR` clone), not a symlink.
- Vercel: e-mint Hobby account via `backend/.env` `VERCEL_TOKEN` (the Vercel MCP connector is a different account).
  tcrypt.site DNS is on Vercel (no record needed for subdomains).

## Progress log

- 2026-11-28 AC-00: DiziCashier inspected in the user's account (all ~95 menu pages, create forms, settings tabs, role
  matrix, route registry); inventory, plan, WOs, this handoff written.
- 2026-11-28 AC-01: `accounting` in PROJECT_TYPES; `library/functions/accountingPanel.function.ts` (guard blocks
  builder/people/automations/… for accounting logins with 403 ACCOUNTING_PANEL_ONLY; `accountingNav` = DiziCashier's
  sidebar, served from `/sidebar` to accounting logins; `ACCOUNTING_REPORTS` = the 41 report keys); panel auth takes
  `app: 'accounting'` (checked before SEO) and answers `use_accounting` / `use_panel|use_seo|use_commerce`; first
  sidebar category "Books"; mint-tenant New project → Accounting card (opens Panel users after create). Smoke
  `scripts/tenancy-smoke/accounting-panel.mjs` all passed. Backend not deployed (Heroku is manual).
- 2026-11-28 AC-02 (part, demo models): the user asked to build the models through a connector. All 36 books models
  were built with the MCP connector `e476de81` in the prod project slug **`thinkcrypt-expense-management`** (sidebar
  category "Books"): Account, TaxCategory, PaymentMethod, Unit, ProductCategory, Warehouse, CustomerGroup,
  SalesRepresentative, CostCentre, Product, Trader, ProductionTemplate; Sale (S), Quotation (Q), SaleReturn (SR),
  ProductReturn (CR), Exchange (EX), PurchaseOrder (PO), Purchase (P), PurchaseReturn (PR), Payment (route
  **`trader-payments`** — `/payments` is blocked by the accounting guard, MR), Expense (E), Income (I), Transfer (T);
  Voucher (V), Cheque, StockAdjustment (SA), StockTransfer (ST), Production (PD), Installment (IN), Journal, StockMove,
  Stock, AccountingSettings, DashboardPref, OrganizationInfo. Seeded: 30 chart-of-accounts rows (`systemKey`, e.g.
  `cogs`, Petty Cash), Tax Free 0%, Main warehouse, units Piece/Kilogram/Litre/Box, Cash payment method (→ Petty Cash),
  AccountingSettings (en, ৳), OrganizationInfo "Mint Accounting Demo". Limits: sectionlist rows can't hold links, so
  line items keep `product` (id as text) + `productName`. That project is still type `app` (the `accounting` type
  needs the backend deployed); the code blueprint (`library/functions/accounting/blueprint.ts` from these models) is
  still to do.

- 2026-11-28 AC-03 (+ AC-04 core): the ledger + stock engine. `library/functions/accounting/posting.ts` = pure posting
  rules per document kind (sale, purchase, sale/product/purchase returns, exchange, payment, expense, income, transfer,
  voucher, cheque clear/bounce, stock adjustment/transfer, production, product/trader/account openings) → balanced
  journal lines + stock moves at weighted average cost + engine-owned fields (status, costOfGoods, line unitCost,
  totalCost) + product price updates; accounts found by the chart's `systemKey`. Tests
  `library/functions/accounting/test/posting.test.ts` (37, `npx jest library/functions/accounting`).
  `engine.ts` `booksFor(req, Model, action, before, after)` runs beside `linkedFor` in the generic create / update /
  delete / copy controllers of an **accounting** project (models found by blueprint route, `compiledByRoute`): refuses
  before the save (400 with `code`: voucher_unbalanced, not_enough_stock, books_in_use, books_system_account…), after it
  reverses the document's old journal lines + moves (by `sourceId`), writes new ones, updates Stock records, patches the
  document, recomputes account balances, trader balances (+ lastTradingDate), product inStock/avgCost and — for a
  payment against a slip — the sale's receivedLater / purchase's paidLater, due and status. Failure puts the old posting
  back and the controller restores the record. Bulk delete/archive/restore/merge/import on posting routes →
  400 books_one_at_a_time (`booksOneAtATime` in the router). Smoke `scripts/tenancy-smoke/accounting-engine.mjs` builds
  the books from `fixtures/accounting-books.json` in a fresh accounting project and runs every document: all passed
  (trial balance 0 after each step, inventory account = stock list value). Backend not deployed.
  Known limits: the negative account balance switch (settings.account.allowNegativeBalance) isn't enforced yet; no Mongo transaction (compensating undo); stock writes are read-modify-write (no concurrency guard);
  back-dated documents don't re-cost later sales; MCP `create_records` skips the engine (2026-12-10: now posts through `booksFor` one record at a time in website.tools.ts `createRecords` — typechecked, not run, not deployed; records seeded before that stay unposted — `node scripts/repostBooks.js <slug> [--apply]` posts them, written not run); a sale return with
  `reduce_due` doesn't change the sale slip's due; settings switches left unset count as allowed (negative stock);
  the demo project `thinkcrypt-expense-management` is type `app`, so its books don't post until it is made
  `accounting` (after deploy).

- 2026-11-28 AC-02 (rest): the code blueprint. `library/functions/accounting/blueprint.ts` (from the fixture: all 36
  models as one plan, sidebar "Books", `BOOKS_VERSION`, `ENGINE_FIELDS` = the fields only the engine writes),
  `seed.ts` (`seedBooks` — the 30-row chart by `systemKey`, Tax Free, Main warehouse if none, 4 units, Cash → Petty Cash,
  AccountingSettings, OrganizationInfo; idempotent), `install.ts` (`installBooks` builds the plan, marks each model
  `system: 'accounting'` with its blueprint fields locked, engine fields read-only in forms, seeds; undoes on failure;
  `startBooks` claims `project.books.status` building → ready / failed in the background). Registered on
  `projectHooks.onCreated` (imported by projectLifecycle), so a new **accounting** project sets itself up. TenantProject
  has `books { status, version, startedAt, finishedAt, error, problems }`; `publicProject` shows `books.status`.
  Routes: `GET /tenant/api/p/:id/accounting/books` (status), `POST …/accounting/books/retry` (build permission; only when
  failed, else 409). `scripts/upgradeBooks.js` (dry run / `--apply`): marks + reseeds what's missing on every ready
  project; `--adopt <slug>` turns a hand-built project (the demo) into type `accounting` with ready books. Smoke
  `accounting-engine.mjs` now starts from the auto-install (books ready, 30 accounts once, Main, Cash, defaults, system
  account undeletable, retry 409) then runs the engine: all passed; accounting-panel + automations-linked pass;
  `--adopt` checked on scratch (36 marked, existing Petty Cash kept, re-run up to date). Failure + retry path not
  exercised. Backend not deployed.
  **After deploy (the user's Heroku push):** `node scripts/upgradeBooks.js --adopt thinkcrypt-expense-management` (dry
  run), then with `--apply` — it makes the demo project `accounting` so its documents post.

- 2026-11-28 AC-05: **mint-accounting** app — `git archive` copy of mint-panel (node_modules `cp -cR` from
  mint-commerce, same deps), repo **aiasifistiaque/mint-accounting** (private, main), Vercel `mint-accounting`
  prj_Zg772QvdchsBEBrbUyptluBZIC0I on the e-mint Hobby account (Node 26.x, same env as mint-seo with
  `NEXT_PUBLIC_PANEL_APP=accounting`), domain **accounting.tcrypt.site**; push main = deploy. Local: launch.json
  `mint-accounting` on :3760 against backend-scratch :5011. `panel.ts`: `PANEL_APP` 'accounting' (default here),
  `IS_ACCOUNTING_PANEL`, `APP_NAME` MINT Accounting, `PLACE` company, `accountingPagePath` (DiziCashier's addresses:
  aliases customers/suppliers → traders, services → products, taxes → tax-categories, organization →
  organization-info, payments/* → trader-payments; `/x/new` → add page; statements/reports/imports/price change/
  barcodes/Dashboard Settings → `/soon` "on its way" page). Header `AccountingHeader.tsx`: `(ID: last 6 of project id)
  Name` + **+ Add New** (Make Sale, Create Customer, Make Purchase, Create Supplier, Receive/Give Payment → payment
  form until AC-10 popups, Pay Expense). Empty dashboard → "Your books are ready" + quick links (until AC-06). Login
  page / AuthFrame words for accounting; `use_accounting` moves a login to accounting.tcrypt.site (login + demo
  pages). Checked in headless Chrome against scratch: sign-in, sidebar, header, Add New, /customers, /sales/new,
  /reports/balance-sheet (soon). Live sign-in needs the backend deployed (until then the live backend rejects
  `app: 'accounting'`). Not done: mint-panel / mint-commerce / mint-seo don't yet send `use_accounting` logins here.

- 2026-11-28 AC-06: **Dashboard** + **Dashboard Settings**. Backend `library/functions/accounting/dashboard.ts`,
  mounted at `/p/:project/accounting/dashboard` (404 unless accounting): `GET /?period=week|month|year&tz=<minutes>`
  → `{period, currency, cards, charts, prefs}`; `GET|PUT /prefs` → `{cards, charts, period}` per login (panel login or
  member; stored in the books' `dashboard-prefs` model as `dashCards` / `dashCharts` / `period`, unknown keys
  dropped). Cards: today's sale (total / paid / credit), today's expense, receivable / payable (sums of positive
  trader balances by kind), cash (cash group), bank (bank + mobile_bank). Charts: top 5 customers + items (last 30
  days), asset analysis (by account group), sale analysis (7 days / days of this month / 12 months), profit loss (12
  months from journal income / expense accounts). Smoke `scripts/tenancy-smoke/accounting-dashboard.mjs` (figures
  checked against trader / account balances, periods, per-login prefs) all pass. mint-accounting: `accountingApi.ts`,
  `accounting/AccountingDashboard.tsx` (cards link to their tables; See Others → /reports/top-customers,
  /reports/top-sold-products — still `/soon`), `/dashboard-settings` page (checkboxes → Apply), `dashboard-settings`
  is a page now (out of `ACCOUNTING_SOON`); DonutChart got `centerFormat`. Checked in headless Chrome on scratch
  (Demo Traders): numbers, period switch, settings hide/show. Backend not deployed.

- 2026-11-29: backend deployed (Heroku v295 = 1298737e); `upgradeBooks.js --adopt thinkcrypt-expense-management
  --apply` run on prod (type accounting, books ready, 36 models marked). Demo login for it made with
  `scripts/makeDemoLogins.js --apply project:thinkcrypt-expense-management` (now takes `project:<publicSlug>` for any
  project: super admin; accounting → accounting.tcrypt.site). Its 1-hour demo link signs in on the live site (checked).


Deploy backend + adopt the demo (`upgradeBooks.js --adopt thinkcrypt-expense-management --apply`), then AC-07. Small follow-up: add `use_accounting` → accounting.tcrypt.site to the other three apps' login pages.

- 2026-12-09 AC-12 (part): **Chart of Accounts** page in DiziCashier's layout — mint-accounting
  `src/app/chart-of-accounts/page.tsx` (d55f242, pushed = deployed). `/accounts` → `/chart-of-accounts`
  (`accountingPagePath`). Type tabs Asset / Liability / Income / Expense; per group a table (header bar in the theme's
  `accent.solid`) Name / Current Balance (currency from accounting-settings) / Action (statement link → `/soon`; edit
  only for accounts without `systemKey`); Mobile Bank adds Cash Out Balance; **+ Add New <group>** →
  `/accounts/create?fill_type=…&fill_group=…`. Settings button → accounting-settings. Checked in the browser pane on a
  fresh scratch (Mongo 27994, backend 5014): seeded chart shows by group, add a cash account → lands back with it listed.
  The user's direction: every accounting screen keeps Mint's look but takes DiziCashier's table/form layout.
  Left in AC-12: Account Statement, Payment Methods.
- 2026-12-09 AC-12: **every list page in DiziCashier's layout** — mint-accounting 004e275 (frontend only).
  `src/components/library/accounting/listSpecs.ts` holds, per sidebar address (customers, sales,
  payments/supplier…), DiziCashier's title, add label, column order + names, quick buttons (All/Paid/
  Unpaid/Partial Paid, Active/Inactive/Show with Balance, Open/Close/Cancel, items in stock) and filter
  boxes (`ListBar.tsx`: search, record pickers → `field=<id>`, date range → `date_btwn`, price range →
  `_gte/_lte`), and the "Total <noun>: N" footer. Shared models keep to their rows by `fixed`
  (customers/suppliers kind, services kind, payments direction). ServerPage applies it when
  IS_ACCOUNTING_PANEL; table headers are the accent bar (Title/CustomTable). A user's saved column
  choice still wins over the spec's columns. Not done: Sales/Stock header totals (Total Sale/Due,
  Total Stock Value), Bulk Action/Settings buttons, Product Tax column (not in the table schema),
  forms (Mint's two-column forms kept as they are).
- 2026-12-09 AC-12: **Account Statement** — backend cac9e887 (NOT deployed) + mint-accounting 5d1b138.
  Backend `library/functions/accounting/statement.ts`: `GET /p/:project/accounting/statement?account&from&to&tz`
  → previous balance (journal before `from`), lines in the range (date, voucherNo, reference = source label · trader ·
  note, in, out, running balance), totals, closing; In/Out from the account's side (asset/expense: debit in), so it
  ends on the Chart of Accounts balance; 5,000-line cap (`more`). App page `src/app/account-statement` served at
  `/accounts/statement` (panel.ts accountingPagePath; no longer /soon): Date Range (All dates / this month / last
  month / Custom Date with two date inputs), searchable Account picker, accent header table, Previous Balance row,
  Total row, voucher numbers link to their document. Account + dates live in the query string (the Chart of
  Accounts' statement icon passes `?account=`). Checked locally: City Bank opening 52,000 = chart balance; from the
  10th the previous balance carries 52,000; Owners Equity runs 52,000 → 60,000. Live page errors until the backend
  is deployed (the endpoint is new).
- 2026-12-09 AC-12: **Payment Methods** — mint-accounting 39d791b (app only, no backend change). `/payment-methods`
- 2026-12-10 AC-12: **Forms** — mint-accounting 3a9a772 (app only). `src/components/library/accounting/formSpecs.ts` lays out each route's form like DiziCashier (order, labels, side-by-side pairs, sections; hidden engine fields keep their values via `hideInForm`, read by FormMain). Applied in `getConfig`'s transformResponse when IS_ACCOUNTING_PANEL, so side panels, create and edit pages all match. A route with no spec is unchanged. Kind: each list's `fixed` values (listSpecs) go to its add panel as `defaults` and are hidden (ServerPage → ServerPageHeading → BackendCreateModal; phone create page via ?fill_), mint-accounting 40bdf39; a service's form says Service (`wordsWhen`). Line items: mint-accounting 9132819 — every sectionlist whose rows hold a pick pair (`product`+`productName`, `account`+`accountName`, `paymentMethod`+`methodName`) is DiziCashier's row table (`accounting/rowTables.ts` decides, `accounting/RowTable.tsx` draws; specForm puts `section.rowTable`, VSectionDataArray renders it): picker column (expense/income accounts filtered by type, purchase payments by cash/bank/mobile_bank group), inline inputs, bin per row, totals beside + Add; a product pick fills price (selling or buying by form), avgCost, inStock, warranty. Expense/income/voucher hide their total fields (still worked out on save). Verified locally: expense saved with id+name, Utility Bills balance 1200, edit reloads the row. Not done: Pay from / Deposit to still list every account; sale/purchase grand-total field still shown under the table.
  now opens `src/app/payment-method-list` (panel.ts accountingPagePath + PROJECT_PAGES): DiziCashier's two tables —
  payment methods (Name, Payment Type, Account, Charge, edit; Add on top; Total Items) over the Mobile Bank accounts
  (`accounts` with group mobile_bank: Name, Current Balance, Cash Out Balance, statement + edit; Add opens the account
  form with fill_type=asset&fill_group=mobile_bank). Checked locally. AC-12 left: header totals, forms, bulk buttons.
- 2026-12-10 AC-16 **Reports** — backend `library/functions/accounting/reports.ts` (`GET /accounting/reports` = the list with each report's filters; `GET /accounting/reports/:key?from&to|on|month&tz&<filter>` = one run; mounted in routes-tenant/project.router.ts; NOT deployed) + mint-accounting cfa41df. All 41 ACCOUNTING_REPORTS keys have a definition: one shape (`columns` with kind/group, `rows` with `_style` heading|sub|subtotal|total and `_link`, `totals`, `notes`, plus currency + company). Money comes from the journal (trader lines only on Receivable/Payable), quantities from stock-moves, documents for registers. Balance Sheet treats group `equity` as Equity and adds Profit/Loss to date. App: /reports → app/accounting-reports (search + group cards), /reports/<key> → app/accounting-reports/[key] (filters → Generate / Print / Excel (CSV) / Cancel; filters live in the address with run=1; result is a white paper with literal colours, Print prints only it). Not done: Cashier-wise Cash Summary has no cashier (entries don't record who made them) so it groups by account and kind; Stock Batch is per warehouse (no batches); Aged reports count from the slip date and ignore on-account payments; no PDF download (Print → Save as PDF).
- 2026-12-10 AC-13 **Product tools** — mint-accounting 373a1df (app only, no backend change). DiziCashier's three
  product pages, no longer `/soon` (panel.ts `ACCOUNTING_PAGES` + PROJECT_PAGES): `/products/prices` →
  app/product-prices (Product Name search, Barcode, Category; sortable In Stock / Selling Price + Tax inputs kept
  across pages; Review → shared dialog "Items" Was/Amount → Save PUTs each product, tax taken back out when prices
  exclude it). `/products/import` → app/product-import (Download Template = xlsx via write-excel-file; reads .xlsx
  (read-excel-file) or .csv, Mint's or DiziCashier's headers; editable preview with + Tax columns; Save checks rows,
  finds/creates categories, units, `VAT x%` taxes, then POSTs one product at a time so opening stock posts; failed
  rows stay with their error). `/products/barcode` → app/product-barcodes (Purchase Slip No → items by code, or
  Search Product rows + quantity; printers A4 / 38×25 … 81×12 mm; company name / price checkboxes; JsBarcode CODE128
  labels in an iframe preview → Print; no barcode → SKU, neither → not printed). Shared helpers
  `accounting/productTools.ts`. Checked locally: price 350→360→350 saved, CSV import of 2 products (stock 10, 157.5
  with 5% tax), 3 A4 labels previewed. Not checked: slip load, label-roll sizes on a real printer.
- 2026-12-10 AC-07/AC-09 **Make Sale / Make Purchase worksheets**, mint-accounting 57be778 (app only, no backend
  change). `sales/new` → app/sale-new and `purchases/new` → app/purchase-new (panel.ts `ACCOUNTING_PAGES` +
  PROJECT_PAGES), both from `accounting/Worksheet.tsx` (mode sale|purchase), in DiziCashier's layout:
  - **Top:** Date, Warehouse (defaults to isDefault), Customer/Supplier search, and "New Customer/Supplier" (shared-dialog
    Quick Customer: Name, Code, Contact Person/No, Email, BIN, Address, Shipping Address; it posts `traders` and picks
    the new trader). Contact, Address and Balance are shown. Sale has Deliver Later + Delivery Date; purchase has
    Supplier Invoice No + update buying price.
  - **Product table:** an accent header and rows Product/Quantity (unit)/Price[/Selling Price]/Sub Total/bin. Picking a
    product fills qty 1, its selling or buying price and its tax rate, and a blank row is appended.
  - **Totals:** Grand Total, Tax (from the product's tax category), Discount (sale: amount or %), Round-Up and Shipping
    (sale), Net Receivable/Payable and Due.
  - **Payments:** Cash/Bank/Mobile rows. A sale picks payment-methods by type, with cash starting at Petty Cash; a
    purchase picks accounts by group. There is also "+ Add Payment".
  - **Save / Save & New / Cancel:** posts the record and the books do the rest.

  Checked locally: S-00005 (Karim Store, Rose Plant, discount 10, cash 200; list shows net/due matching the page) and
  P-00003 (Quick Supplier + Test Fern ×3 with 5% VAT, discount 5, cash 100 → 310 / 210 due).
  Not done:
  - ~~Edit still opens the generic form.~~ Done below.
  - ~~No Save & Print~~ (done below), no quick product create, no barcode scan / frequent products.
  - ~~Invoice print~~ (done below); purchase order/return and quotation stay with AC-07/08/09.
- 2026-12-10 **Edit a sale / purchase in the worksheet**, mint-accounting e32c533 + d481b55 + 6a3ca05. `sales/edit/<id>` →
  app/sale-edit/[id], `purchases/edit/<id>` → app/purchase-edit/[id] (panel.ts; `hasOwnEditPage()` sends the row menu's
  Edit and the record page's Edit there). Worksheet takes `id`: it loads the record once (lines, payments into the
  Cash/Bank/Mobile rows, discount, shipping, …) and saves with a PUT (the engine undoes and re-posts). The worksheet
  always fetches the full trader, so contact/address/balance show and `contactNo` is saved. Checked: S-00005 22 → 2.
- 2026-12-10 **Reports workspace**, mint-accounting 6a3ca05. /reports: category cards (icon, "N reports"); a category
  lists its reports at the left and a report opens its filters, Generate / Print / Excel and the paper at the right
  (`?group=&report=` plus the run params in the address). The generator is `accounting/ReportRunner.tsx`, shared with
  /reports/<key>. Checked: Sales → Sales Register for December draws S-00001…S-00005.
- 2026-12-10 **Print Barcode = DiziCashier's**, mint-accounting eda6e7c, from DiziCashier's code and its generated PDFs:
  rows are each a product search; no barcode → "Items has no barcode."; an exact name/barcode match picks itself
  (scanner) and moves to a new row; Go loads every barcoded purchase line with its quantity; both options start ticked;
  printer names as DiziCashier's. Labels: company, name, bars, code, "Price: ৳ x" + " (incl. VAT)" / " +(VAT)" when
  taxed (selling price as stored); 41×10 / 81×12 put bars left, words right; label printers one label per page of
  that size; A4 = 5 columns of 38.1 mm, 3 mm / 9.8 mm margins, filled down each column (label 23.9 mm with company and
  price, 20 mm with one). Printing is the browser's (Preview → Print), not a PDF. Not done: Serial type (no serials).
- 2026-12-10 **Sale invoice print = DiziCashier's**, mint-accounting fd9477d (app only), from DiziCashier's
  `/UI/Invoice` (its A4 PDF decoded and its thermal page). `sales/print/<id>` → app/sale-print/[id] (panel.ts
  `invoicePrintPath`), built by `accounting/invoicePrint.ts` into an iframe that prints itself once drawn (Print reprints).
  - **Layout** = the books' Invoice layout setting (`accounting-settings.invoice.layout`, default A4).
  - **A4:** company (bold 16) and "Invoice" (bold 20) right, logo slot left; Invoice To + name, address, contact;
    Invoice / Date dd/MM/yyyy / Payment Method; grey-ruled table SL · Item · Quantity (+unit) · Price (Tk) · Tax (Tk) ·
    Total Amount (Tk); Total Amount In Words (crore/lakh, "…  Taka"); Sub Total / Discount [/ Round-Up / Shipping] /
    Total / Paid / Due with rules above Total and Due; Note; and "This is a computer generated copy…", Prepared By,
    Print Date and Page x/y in the page margin (CSS margin boxes).
  - **80 mm:** DiziCashier's 288 px Roboto Mono ticket word for word; **58 mm** the same, narrower.
  - **Opened from:** Print on each sales row (new tab, as DiziCashier) and Save & Print on Make Sale.

  Checked: S-00005 in the panel, and all three layouts printed with headless Chrome (wrapping names, address, units, tax).
  Not done: DiziCashier's Office Copy (/UI/OfficeInvoice) and Export to Doc/Excel; the invoice settings beyond layout
  (logo/signature/paid seal switches) aren't read yet; not checked on a real thermal printer.
- 2026-12-10 **Product edit page + Generate Barcode**, mint-accounting 7225ae7 (app only). A product's or service's
  Edit opens `products/edit/<id>` → /t/products/edit/<id> (panel.ts; `hasOwnEditPage`) instead of the drawer, in the
  add page's DiziCashier layout (EditRecordPage runs `specForm` with the record's kind). An empty Barcode has
  DiziCashier's "Generate Barcode" beside it (`accounting/BarcodeField.tsx`, `generate: { barcode }` in formSpecs):
  like its `api/item/GenerateBarcodeForItem`, the store's next free six-digit number (000001, 000002…) after the
  highest numeric code, skipping any code a product has (all products read fresh on click). A code another product
  has shows "Barcode already exists" (DiziCashier's words). Checked: Rose Plant → 000001 saved, new product → 000002,
  typing 000001 warns, Rose Plant's own page doesn't. Not done: nothing stops saving a duplicate typed by hand or two
  people generating at the same moment — a unique (sparse) index on `products.barcode` in the blueprint would, after
  a backend deploy + upgradeBooks (fails if a store already has duplicates).
- 2026-12-10 **Unique barcodes (backend, NOT deployed).** A product's barcode is unique within its store: blueprint
  `products.barcode` has `unique: true`; the index (`m_Product_barcode`, per model) only counts products with a
  barcode — a unique text/email/url field's partial filter is now `$gt: ''` (blank or missing never collide; every
  project's unique text fields pick this up when their indexes next sync). A save that hits it answers 409 with the
  field in words ("Barcode already exists", `duplicateMessage` in lib/functions/getErrorMessage.ts) on create and
  update. Existing books: `node scripts/uniqueBarcodes.js [--only <slug>] [--apply]` (after `npm run build`) clears
  saved blank barcodes, marks the field unique and rebuilds the index; a store whose products already share a code is
  listed with them and left alone. Checked on a local copy (Demo Traders): duplicate create/update → 409, two blank
  products fine, free code saves. **To do on prod:** deploy backend to Heroku, then run uniqueBarcodes.js (dry run
  first) against prod.
- 2026-12-12 AC-08 **Quotations**. Backend 56df47cc (v3, **not deployed**): `POST /p/:project/accounting/quotations/:id/pdf`
  `{price, tz}` (accounting/quotationPdf.ts, pdfkit, view-quotations) — DiziCashier's "Price Quotation" layout with the
  Organization Info logo/address/phone/email/BIN only when set, Prepared For box, SL/Item/Quantity+unit/Price/Tax/Total,
  totals + amount in words, client acceptance signature; without prices = SL/Item/Quantity only. Quotation lines got
  `taxRate` (blueprint); existing projects get it from `node scripts/upgradeBooks.js` (`--apply`), which now adds
  missing sectionlist line fields. App mint-accounting 0d5c5c3: `quotations/new` → app/quotation-new and
  `quotations/edit/<id>` → app/quotation-edit/[id], Worksheet mode `quotation` (no warehouse/payments, Valid Until,
  Add Frequent Products/Services dialog, Save / Save & Print / Save & Print Without Price → backend PDF). Quotations
  row menu: Edit, Print Quotation, Create Sale (`/sales/new?quotation=<id>` prefills customer, lines, tax, discount,
  note; on save the quotation becomes `converted` with `sale`). Checked locally end to end (PDF 200 + render, save,
  Create Sale → S-00001, Q-00001 converted, Edit loads). PDF and Create Sale's marking need the backend deploy.
- 2026-12-15 **HK parity plan + HP-01 posting calculations** (backend v3, **NOT deployed**; mint-accounting Worksheet
  sends `discountType` on purchases). The user asked for Mint Accounting to work out every figure like the HK panel
  (`~/Desktop/proj/e-mint/hk`) and have all its pages; online-shop pages left out (P1), variants in (P2). Plan +
  HP-01…15: `HK_PARITY.md`. HP-01: `posting.ts` — percent discounts (`discountOf`), purchase discount spread into
  stock cost, line warehouses, cheque rows → Cheque Clearing/Payable, payment-method fee → new system account
  `card_charge` (Card/Mobile Banking Charge; 31 seeded accounts now), cash-out transfer charge → card_charge, return
  tax/discount/restocking fee, purchase-return VAT, exchange tax/discount per settings `returns.exchangeTax` /
  `returns.exchangeKeepDiscount`. Blueprint BOOKS_VERSION 2 (new fields listed in HK_PARITY.md); `upgradeBooks.js`
  now adds missing top-level and nested fields and rewrites changed formulas. **Built-in accounts are locked**
  (`engine.ts builtInAccountRules`, user's ask): rename only — no delete, retype, regroup, deactivate, and no new
  account with a systemKey (400 `account_built_in`). Also fixed: the duplicate-check middleware (`ifExists`, both
  copies, + `ifExistOnUpdate`) matched `{barcode: undefined}` against every product without one, so a second product
  with no barcode was refused since e8cd3ffa — blanks are skipped now. Checks: jest 57/57, smokes
  `accounting-engine.mjs` + new `accounting-hk-parity.mjs` all pass on a local backend. **To do on prod:** deploy
  backend, then `node scripts/upgradeBooks.js` (dry run) → `--apply`; `uniqueBarcodes.js` as before.
- 2026-12-16 **HP-04 transactions** (backend v3 + mint-accounting, **backend NOT deployed**). New
  `library/functions/accounting/transactions.ts` holds HK's rules, which `engine.ts` (`transactionRules` in `booksFor`) applies:
  - **Vouchers are typed** CP / BP / CR / BR / JV / CV. CP/BP/CR/BR name a cash or bank `account` and their lines take
    the HK account types for that kind. JV and CV must balance and drop `account`. Codes are per kind (CP-00001,
    BR-00001…: `BooksPlan.code` → `doc.$locals.code`). Old journal/payment/receipt become JV and contra becomes CV
    (upgradeBooks RETIRED).
  - **Transfers** follow the withdraw / deposit / transfer / cash-out group rules. A cash-out takes the mobile account's
    charge %, or its own `chargePercent`; charge = amount × % and posts to the Card/Mobile Banking Charge account.
  - **Expenses / incomes**: one record with item rows.
  - **Cheques come only from documents.** A sale's, purchase's or payment's cheque no. opens a cheque row (sourceType,
    source, sourceCode; `syncCheques`). It is cleared or cancelled on the row; a bounce reverses to the trader. A closed
    cheque and its source document are locked, and a hand-added cheque is refused.
  - **Published route copies follow the model**: new `syncPublishedCopies(def)` in `builder/models.controller.ts` runs
    from upgradeBooks. Before this, upgradeBooks changed only the ModelDefinition, so the published RouteSettings
    validator refused the new fields on existing stores ("chargePercent is not allowed"). This also repairs fields
    HP-01…03 added. upgradeBooks now also makes optional a field the blueprint no longer requires (cheque trader,
    voucher line accountName).
  - **Panel**: VoucherForm (`/voucher-new`, `/voucher-edit/<id>`), TransactionForms (`/transfer-*`, `/expense-*`,
    `/income-*`; cash-out summary), ChequeClear (`/cheque-clear/<id>`, from the cheque row's "Clear / Cancel"), and the
    shared `balanceGuard.tsx`. A list's Add opens its own page whenever ACCOUNTING_PAGES has `<route>/new` (also sales,
    purchases, quotations). The cheque list has no Add.
  - **Checks**: jest 87/87 (new `transactions.test.ts`); parity smoke (HP-04 section) and engine smoke pass; upgradeBooks
    dry run → apply → 0 to change; panel checked headless (cash-out 1,000 @1.85% → 18.5 charge, CP-00001, cheque
    cleared into a bank, expense with two rows, cash-out edit).
  - **Prod after the Heroku deploy**: run `node scripts/upgradeBooks.js` (dry run), then `--apply`. Then restart the
    dynos so the servers drop their cached route copies.
- 2026-12-16 **HP-03 account rules** (backend v3 + mint-accounting, **backend NOT deployed**). `engine.ts`: every route's
  account save meets HK's C16 — `accountShape` (group must belong to the type, worked out when none is sent; Mobile Bank
  needs a cashout charge 0–100, cleared on other groups; type, group, opening balance/date fixed after create) and
  `parentFor` (a sub-account takes its parent's type and group; refuses itself, a missing or inactive parent, another
  group, loops). Built-in accounts: `parent` added to the fixed fields (rename only). Delete: a used account (entries
  other than its own opening, sub-accounts, or payment methods depositing to it) is **marked inactive, not deleted** —
  booksFor returns `deactivate`, deleteDocument sets `isActive:false` and answers 200 `{deactivated:true, message}`;
  `PUT {isActive:true}` brings it back. booksFor may also return `set` (fields the books fill in), applied by the
  create/update/duplicate controllers. Payment methods: deposit account must be an active cash/bank/mobile bank account,
  charge 0–100. Blueprint v3: accounts `parent` (ref Account) + `cashoutCharge`; payment type `bank` labelled **Card**.
  `upgradeBooks.js` adds the fields and renames changed option labels. Validator fix (lib + library `buildValidator`):
  an optional record picker accepts `null`, so a parent can be cleared (before, `parent: null` was refused as "must be a
  string"). Panel: `accounting/AccountDialog.tsx` (HK's modal), chart tree + fold + Delete/Activate + Edit for every
  account (built-ins: name only), Payment Methods' Mobile Bank +Add/Edit open the modal, sale worksheet row says Card.
  Checks: jest 71/71 (new `accountRules.test.ts`), parity smoke 64 checks + engine smoke pass, upgradeBooks dry run →
  apply → 0 to change, panel checked headless. Prod after deploy: `node scripts/upgradeBooks.js` (dry run, then --apply).
- 2026-12-15 **HP-02 engine guards** (backend v3, **NOT deployed**). `engine.ts`: Settings › Account › *Allow negative
  account balance* is now obeyed — **off unless switched on** (as DiziCashier/HK): a save or edit that takes a Cash, Bank
  or Mobile Bank account (groups `cash`/`bank`/`mobile_bank`) below zero answers 400 `books_negative_balance` ("Petty
  Cash has 0.00; this takes 1,430.00. …") and saves nothing; the balance leaves out the document's own earlier lines;
  money coming in is never refused (`takenFrom`, `negativeBalance`, `guardBalances`). Stock: with negative stock off, a
  product with no stock record anywhere (nothing posted yet) is `known: false` and not refused (posting.ts `Level`);
  a known product short of stock still is. Customer/supplier balances were already kept from the journal; the smoke
  now checks them. Note for prod: stores whose cash went negative before will now be refused further cash-out until
  they top it up or switch the setting on. Checks: jest 62/62 (new `engineGuards.test.ts`), both smokes pass.
