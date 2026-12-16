# Mint Accounting ← HK panel parity (HP-01…HP-15)

Written 2026-12-15. The user's ask: "on mint accounting panels, take all the page/features calculations similar to hk
accounting panel, and the panel should have all the pages/features that we have on hk panel".

## Where HK is

| Part | Folder | Notes |
|---|---|---|
| HK panel | `~/Desktop/proj/e-mint/hk/hk-admin` (branch `accounting-panel`, pushed to main) | started as a copy of mint-accounting, then ~220 commits on top |
| HK backend | `~/Desktop/proj/e-mint/hk/hklifestyle-backend` | its own books engine: `lib/books/*` (posting, engine, adapt), `lib/accounting/*` (rules, reports, payments, pdf…) |
| HK audit | `hk-admin/docs/SYSTEM_AUDIT.md`, `ACCOUNTS_WORK_ORDERS.md` | a hand-checked scenario (T1–T16, 98 checks) and the bugs it found |

HK's posting rules (`lib/books/posting.ts`) are Mint's `library/functions/accounting/posting.ts` plus the audit's
fixes. HK is one company with HK's own models (items, Order); Mint is per project with blueprint models, so code is
ported by meaning, not copied.

## Decisions (2026-12-15, the user)

- **P1. No online-shop part.** HK's Online Orders, Pending Orders, Deliveries, Couriers, Coupons, Discounts, Custom
  Orders, the Website group and Website Settings stay out. Mint Commerce covers stores.
- **P2. Variants: yes.** Products get HK's variants (attributes such as Colour/Size from a Product Settings page), with
  stock, worksheet lines, stock reports and barcodes per variant.

## What Mint lacks today

### Calculations (backend)

| # | HK does | Mint today |
|---|---|---|
| C1 | `discountOf`: a sale/purchase discount is a percent of the subtotal when `discountType: 'percent'` | reads `discount` as taka everywhere (purchase stock valued at 99 instead of 90) |
| C2 | purchase: goods come in at unit price less their discount share; VAT goes to Tax Paid, never into stock cost | factor from the raw `discount` |
| C3 | sale/customer return: refund VAT comes back off Tax Collected, the rest off Sales; return line `unitCost` wins | all of it off Sales |
| C4 | purchase return: VAT back off Tax Paid; goods leave at price net of discount share | VAT into Purchases |
| C5 | exchange: each side's tax to/from Tax Collected; switches *Charge tax on exchanges* and *Returned items keep the sale's discount* (Settings › Return / Exchange); server rebuilds the exchange totals | no tax split, no switches |
| C6 | restocking fee on a return is kept as Sales income | ignored |
| C7 | payment method charge: a sale payment / receipt through a card or MFS method books `charge %` to **Card/Mobile Banking Charge** (new system account `card_charge`) and lands in the method's deposit account | no charge, no new account |
| C8 | cheque rows in Make Sale / Make Purchase payments go to Cheque on Clearing / Cheque Payable until Clearing Cheque | straight to the money account |
| C9 | refunds, expense/income accounts and transfers resolve a payment method to its deposit account | raw id |
| C10 | cash-out charge → Card/Mobile Banking Charge; other transfer charges → Miscellaneous | all Miscellaneous |
| C11 | per-line warehouse on sales, purchases, returns, exchanges, productions | header warehouse only |
| C12 | *Allow negative account balance* enforced: a save that takes Cash/Bank/Mobile Bank below zero is refused (400, "X has 700.00; this takes 5,000.00"); edits count their own lines back; money in never refused | switch saved, never read |
| C13 | customer/supplier **Balance** kept from the journal after every posting | stored, not kept |
| C14 | stock check skipped for a product with nothing posted yet (`known: false`) | refuses |
| C15 | voucher rules per type (CP/BP/CR/BR/JV/CV: which side must be cash/bank, balancing line) and transaction rules (Withdraw/Deposit/Transfer/Cash Out: account kinds) | generic |
| C16 | account rules: group required and matching type (worked out from type/category/name when missing), Mobile Bank needs a cashout charge, type/group/opening balance fixed after create, system accounts rename only, sub-accounts (`parent`, same group, no loops, no roll-up), delete → refused (system) / deleted (unused) / marked inactive (used) | none |
| C17 | payment allocations: a receipt/payment split over open sales/purchases, never more than due or than the amount | on account only |
| C18 | reports: tax register reads purchase VAT + returns; expense reports include debit vouchers and reversals; stock transfers read `transferQty`; dashboard = books | see HP-13 |

### Pages (panel)

| HK page | Address | Mint |
|---|---|---|
| Chart: Create/Edit Account modal, sub-account tree, Delete/Activate, Settings modal | `/chart-of-accounts` | full-page form, flat |
| Payment Method form (Card / Mobile Banking, Auto Deposit To, Charge %, Description) | `/paymentmethods/new` | wrong fields |
| Receive Payment / Give Payment (allocations, Save & Print receipt) | `/customerpayments/new`, `/supplierpayments/new` | generic form |
| Withdraw / Deposit / Transfer / Cash Out | `/transactions/new` | generic form |
| Pay Expense (rows), Incomes (rows) | `/expensetransactions/new`, `/incometransactions/new` | generic form |
| Vouchers new/edit | `/vouchers/new` | generic form |
| Clearing Cheque | `/cheques` | list only |
| Sale return by slip, Return customer product, Purchase return, Exchange by slip | `/sale-returns/new`, … | generic forms |
| Make / edit Purchase Order + Convert | `/purchase-orders/new` | generic form |
| Stock List (per product × variant × warehouse), Stock Adjustment, Stock Transfer | `/stocks`, `/adjustments/new`, `/stock-transfers/new` | generic |
| Product list with variant rows, product form with variants, product view, Product Settings (attributes) | `/products`, `/product-settings` | plain products |
| Customer / Supplier page (dues, documents, statement) | `/trader/customer/<id>` | generic record page |
| Sale page | `/sale/<id>` | generic record page |
| Accounting Settings (Invoice, Printer, Account, Inventory, Item, Trader, Purchase, Sale, Return/Exchange) | `/accounting-settings` | AC-17 not built |
| Print for every document: sale, purchase, quotation, returns, exchange, receipt, PO (A4 / 80 / 58 mm) | backend `pdf/:kind/:id` | sale + quotation only |
| Account Statement PDF / Excel | `/accounts/statement` | screen only |

## Work orders

Backend first (the panel pages post to it). Each WO: port HK's behaviour, add tests, commit + push both repos, update
`HANDOFF.md`. Run HK's audit scenario numbers against Mint in HP-15.

| WO | What | Done when | Status |
|---|---|---|---|
| HP-01 | **Posting calculations** C1–C11: `discount.ts`, posting rules, `card_charge` in the seeded chart + `upgradeBooks.js`, settings `return.exchangeTax` / `return.keepDiscount` | unit tests for each case; HK scenario figures (sale 7,250, return 1,430, COGS 2,880, stock 15,120) come out the same | done 2026-12-15 (not deployed; + built-in accounts locked, blank-barcode duplicate fix) |
| HP-02 | **Engine guards** C12–C14: `guardBalances`, trader balances, unknown stock | refused save writes nothing; balances = journal | done 2026-12-15 (not deployed; C13 was already kept — now checked) |
| HP-03 | **Accounts** C16 + chart modal, sub-accounts, delete/activate, chart Settings modal, Payment Method form, Mobile Bank +Add | WO-1…7 of HK's ACCOUNTS_WORK_ORDERS hold on Mint | done 2026-12-16 (backend not deployed) |
| HP-04 | **Transactions** C15: voucher + transaction rules; pages Vouchers, Withdraw/Deposit/Transfer/Cash Out, Pay Expense, Incomes, Clearing Cheque | each page saves and posts as HK's | done 2026-12-16 (backend not deployed) |
| HP-05 | **Payments** C17: Receive / Give Payment pages with allocations, receipt | receipt against two sales clears both dues | |
| HP-06 | **Returns + exchange** pages (by slip number) and backend exchange totals | HK T2/T12 figures | |
| HP-07 | **Purchase orders** worksheet + Convert to purchase | no books effect until converted | |
| HP-08 | **Stock** pages: list, adjustment, transfer | stock value = Resale Items | |
| HP-09 | **Variants** (P2): blueprint fields, attributes page, product form/list/view, stock per variant, worksheet variant picker, barcodes per variant | a variant sold drops that variant's stock only | |
| HP-10 | **Traders**: customer/supplier page, extra fields (contact person, BIN, shipping address, opening balance) | | |
| HP-11 | **Accounting Settings** page (AC-17's tabs as HK has them) + printer sizes | each switch changes behaviour | |
| HP-12 | **PDFs** for every document kind + Account Statement PDF/Excel | every Print button opens a PDF | |
| HP-13 | **Reports** C18 + dashboard check | tax register = ledger; expense report = P&L | |
| HP-14 | **Sale page, sidebar, Add New menu** as HK's (without P1's groups) | every sidebar link opens a page | |
| HP-15 | **Audit scenario** ported to Mint (`scripts/accounting/auditScenario.mjs`), docs + website | all checks pass | |
