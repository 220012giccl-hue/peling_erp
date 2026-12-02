# Paneling ERP — project notes (read first)

Multi-warehouse ERP for the owner's **PVC wall paneling + hardware** business (wholesale + retail).
Built on the existing Node/Express/Sequelize/MySQL + React/Vite stack. The user communicates in Roman Urdu.

## Documents (in the parent folder `Desktop/erp system/`)
| File | What |
|---|---|
| `Multi-Warehouse-Plan.md` | **The final plan.** Owner decisions D1–D15, every scenario, phases, implementation status table |
| `Database-Schema.md` | Every table/column, permission catalogue, role ranks, Warehouse Head rules (§3.6) |
| `Comparison.md` | Old ERP vs the *Billing SaaS Complete Build Guide.docx* (a separate Vyapar-like SaaS idea, not being built) |
| `ERP-Handbook.md` | **User handbook**: hierarchy, rights/limits, every module scenario step by step, routines, rules. Update it when behaviour changes |

## Owner decisions that shape the code
- Items = PVC panels in fixed sizes (L × W) + hardware. Each **size is a variant**; stock kept in **pieces**, a **box = N pieces** (per size). Sold by box (wholesale) or piece (retail).
- One product list for all warehouses. **Common prices** + a branch may set its own (`price.branchEdit`); no quantity slabs.
- **Credit sale: stock goes down at once, revenue counts only when the receipt is posted** (D14). Dashboard shows Revenue received / Sales booked / Credit outstanding.
- Gate pass required for retail (auto with the bill, QR on slip), wholesale dispatch, transfers; purchase returns too.
- Freight/labour on purchases → separate **expense**, never item cost. Stock valued at **average cost per warehouse**.
- Each branch keeps its **own cash/bank**. Simple sales tax % per item. Print: thermal 58 / 80 mm, A5, A4 or custom width.
- Discounts/credit/PO amounts have **role limits**; above the limit an **approval** is created (409 `NEEDS_APPROVAL` → manager approves → user resubmits with `approvals.{discount|belowCost|credit}`).
- Admin edits roles, rights and limits from the UI. Each warehouse has a **Head** (`warehouses.headUserId`, role `wh_manager`) who manages only staff of lower rank in their own warehouse.

## Setup / run
```
backend:  cp .env.example .env  (set JWT_SECRET)  → npm run db:setup → npm start   (port 5002)
frontend: npm run dev   (port 5173, proxies /api → 5002)
tests:    cd backend && npm test   (drops+rebuilds erp_paneling_test; 104 tests: tests/rbac, flow, coverage (every endpoint), rules (sale floor, overdue, price dates, report totals, import), delivery (shopkeeper passes), purchase-returns (order to purchase, open returns, payment accounts), day-close (expected drawer cash), print-admin (print settings, owner hidden), import (Excel/CSV check + import of purchases, parties, items), site (public landing content, logo, big request body), attendance-reset (landing attendance, forgot password by email), purchase-bonus (bonus qty, sale prices from purchase, last rates, gate pass per invoice, duplicate messages, skip password, zero-stock import))
ui test:  ui-tests/full.js  (headless Chrome, every screen/button/flow for every demo role on its own DB erp_paneling_ui + backend 5012; see ui-tests/README.md)
check:    cd backend && npm run stock:check   (daily: stock = movements, dues = receipts; exit 1 on problems)
```
- DB: local XAMPP MariaDB 10.4, root/no password, database `erp_paneling`. Migrations: `backend/migrations/001–004` via Umzug (`db/migrator.js`). **Never** use `sequelize.sync({force})`; the old `seed`/`db:init` scripts were removed on purpose.
- Owner seeded by migration 002 (`owner@erp.local`, temp password printed once at setup; must change at first login).
- Sample items (9, `isSample=1`) come from migration 004; `npm run seed:demo` replaces them with full demo data (3 warehouses, 15 users, 43 sizes, transactions; logins at the end of README.md). Real items via the Excel template on the Items screen.
- Old single-store routes (`/api/sales, inventory, suppliers, returns, customers, public, rides, manager, expenses, reports, settings`) answer 410 unless `LEGACY_PORTAL=1`. Their frontend pages were removed from App.jsx (old URLs redirect). HR pages stay.
- `npm run seed:spread` moves today's demo documents over the last 30 days (seed:demo runs it at the end).
- Daily jobs: `npm run db:backup` (mysqldump → backend/backups, keeps 30), `npm run stock:check`; `scripts/windows-schedule.ps1` registers both in Task Scheduler.
- Sockets: server emits `erp:notify` on approval request/decision and gate pass issue; `NotificationCenter.jsx` listens and refreshes.
- Branch `feature/multi-warehouse-rbac` merged into `main` on 2026-11-06 (ade6352). Push to GitHub failed: the remote repo belongs to another account (403 for the local git user).

## Code map (backend)
- `rbac/catalog.js` permission catalogue + default roles/limits · `services/permissionService.js` effective rights, `canManageUser`, `canAssignRole` · `middleware/auth.js` (sessions, must-change-password), `warehouseScope.js` (header `X-Warehouse-Id`, `all` for owner/admin), `permit.js`
- `services/stockService.js` — **only** place stock changes (row lock + `stock_movements`) · `pricingService.js` branch→common→derived→retail fallback · `salesService.js` invoices/receipts/credit check · `ledgerService.js` party balances · `cashService.js` · `approvalService.js` · `sequenceService.js` doc numbers `CODE-TYPE-000001` · `gatePassService.js`
- Routes: `catalog, stock, parties, purchase, selling, transfers, gatepasses, cash, approvals, business, analytics, moreReports (31 reports, /api/analytics/reports/<key>), warehouses, roles, users, auth`. `services/stockCheckService.js` = consistency check. Legacy routes (`sales, inventory, suppliers, returns…`) stay for the old customer portal/HR only; old PO endpoints answer 410.
- `utils/money.js` paisa-safe math · `utils/docMath.js` line totals · `utils/http.js` `handle/tx/protect` (strips cost/profit fields without `cost.view`/`profit.view`).

## Code map (frontend)
- `context/AuthContext.jsx` → `can()`, `canAny()`, `access.warehouses`, `warehouseId`/`setWarehouse` (sidebar switcher). `PrivateRoute perm=`.
- `pages/erp/*`: Dashboard, Items, Stock, Purchases, Sell (RetailPOS + Wholesale), Invoices, Customers, Transfers, Gate, Cash, Approvals, ErpReports, BusinessSettings, PrintDoc (`/print/:docType/:id?layout=`). Shared: `components/erp/common.jsx` (Table, ItemPicker, ApprovalPrompt…), `LineEditor.jsx`, `SaleScreen.jsx`, `PartyLedger.jsx`. Admin: `pages/Warehouses.jsx`, `RolesPermissions.jsx`, `Users.jsx` + `components/users/*`.
- HR pages (attendance, leaves, payroll…) are untouched and still use the legacy `users.role`.
- Walk-in tutorial: `components/tour/Tour.jsx` (TourProvider wraps the authenticated app in App.jsx; spotlight overlay + bottom-right "Tour" button) and `tours.js` (steps per route, `sel` = `[data-tour="…"]` anchors on the screens, optional `perm`). Opens once per user per screen (`localStorage erp_tour_seen:<userId>:<key>`); `erp_tour_auto=off` disables auto-open (user checkbox; ui-tests set it in `session()` so overlays never block clicks). New screen → add a `TOURS['/path']` entry and `data-tour` anchors.
- Theme: `context/ThemeContext.jsx` = mode (light/dark/system) + accent, applied as CSS vars (`--bg-*`, `--text-*`, `--theme-*`, `--btn-bg/--btn-text`); panel in `components/Appearance.jsx` (sidebar button). Use the vars, never fixed colours, in new components.
- Responsive: `index.css` — sidebar becomes a drawer ≤1024px (`.erp-sidebar.open`, top bar with ☰ in App.jsx), pages use `.erp-page`, inline multi-column grids stack ≤768px (`[style*="grid-template-columns"]` rule), sale screen uses `.sale-grid`.

## Rules when changing things
- Read `Multi-Warehouse-Plan.md` status table and update it after finishing a task.
- Money in paisa, qty in pieces (DECIMAL 14,3); never trust totals from the browser.
- Sale returns never change `invoices.grandTotal`; use `returnedAmount/refundedAmount/returnedCost`. Reports show sales net of returns (`grandTotal - returnedAmount`).
- Shopkeeper delivery passes (`gate_passes.type = shop_delivery`, `services/deliveryPassService.js`, `routes/deliveryPasses.js`, page `ShopkeeperPasses.jsx`): only customers with `isDailyBilling`. Stock leaves on the pass; rate/total are stored on it but it never touches ledger, revenue or the Credit totals. The Credit page shows only the count. Quantity: up or down before the gate, only down after it (Returned), locked once billed; every change goes to `gate_pass_edits`. Selected verified passes become one invoice with no second stock move. Cancelling that invoice frees the passes. The unbilled value only feeds the credit limit check.
- A sale at or below average cost is refused for every role (`priceLines` -> `blocks`; users with `cost.view` read "Sale price Rs X per piece is at or below the purchase value of Rs Y per piece…", others "This price is at or below the purchase value. Sale is not allowed at or below the purchase value." without the cost). `sale.belowCost` and the below-cost approval are no longer used.
- A purchase order is only a document (`PUT /purchase/orders/:id`, no stock or ledger). `New purchase` opens any order by number any number of times (`GET /purchase/orders/lookup/:no`) and saves through the direct path of `POST /purchase/bills` with its own PB number; `purchaseOrderId` is only a reference. Stock and the supplier's account change on that save.
- Receipts go to the account of their method: cash to the cash account, everything else to the branch bank account (`cashService.accountFor`).
- Open return (`POST /selling/returns/open`, `invoiceId` null): stock back on receive, no ledger entry. Either `refundBy` (cash/bank/card, money out on receive) or `POST /credit/adjust-return` (`credit.adjust`, once, exact amount, no cash) settles it.
- Day close expected cash (`expectedCash` in routes/selling.js) = opening + the cash book entries on the branch's cash-type accounts made by that user inside the session window (in minus out: receipts they posted, refunds, expenses, supplier payments, reversals). Bank/card never counts.
- Returns default to a cash refund (invoice return box ticked, open return `Refund by` = Cash). On receive the API returns `settlement` + an English `message` ("Invoice X had a credit of Rs A. Rs B was deducted from it. Credit left: Rs C. Rs D refunded in cash."), shown on the Invoices screen.
- `catalogService.setPrice` stamps prices in whole seconds (DATETIME rounds .5 s up, which left no current price for a moment).
- Print settings are the settings `print.formats` (paper per document: invoice_retail, invoice_wholesale, gatepass, quotation, order, po) and `print.papers` (widthMm / fontPx / marginMm per paper: thermal58, thermal80, a5, a4, custom), checked in `routes/business.js`. The Owner saves the default for all branches; `settings.branch` (Admin, Head) saves the branch's own (`branch: true`) or drops it (`reset`). `PrintDoc.jsx` uses ?layout= for one print, else these. Width ≤ 90 mm prints each line on two rows (name, then qty × rate and amount) so values never overlap; wide papers use a table with wrapping names and unbroken numbers. The old per-user print preferences are no longer used.
- The owner account is invisible to everyone else: not in `/users`, `/users/:id*` answer 404, the `owner` role is not in `/roles`, owner actions are left out of the audit log report and user history, an owner set as head shows no head. Only the Owner can create an Admin (rank rule).
- Any new document table: `docNo` from `sequenceService`, `warehouseId`, list filtered by `scopeWhere(req)`.
- Add a jest test for every new money/stock rule (backend/tests/*.test.js) and a check in `ui-tests/full.js` for every new button/flow. Run both before saying something is done.
- MariaDB returns JSON columns as strings: `Setting.value` and `T.json(field)` parse on read; never read a JSON column raw.
- `ERP-Handbook.md` §12 lists what the tests cover; update it with every new test.
- Bulk import: `POST /api/catalog/products/import` (create or update by item code; stock only for new sizes), `POST /api/parties/{customers|suppliers}/import` (match by name), `POST /api/purchase/bills/import` (rows grouped by supplier + supplier bill no., each saved through `createBill` direct path; a bill already entered is refused). All take `{ rows, dryRun, fileName }`; rows carry `_row` (sheet row); `dryRun` runs the same code per record in a rolled-back transaction (`utils/importRun.js`) and returns `{ created, updated, errors:[{row, rows?, label, message}], notes, results }`. UI: `DataTools` in `components/erp/xlsx.jsx` (Template / Import / Export menus, review window, error report), column layouts and English help in `components/erp/dataColumns.js`; file headers may be labels or keys (`normKey`).

- Public landing (`pages/Landing.jsx`) and login (`pages/Login.jsx`) use the business's own name, logo and colour from `GET /api/business/public` (`utils/brand.js`): profile name/phone/email/address + setting `site.public` (tagline, about, brandColor, email, products, branches with contacts, socials), checked by `checkSite` in `routes/business.js` (plain text, length limits, links only http(s); global only, never per branch). Edited in Business settings > Website & login page (`components/erp/SiteSettings.jsx`, Owner / `settings.manage`). Logo: `PUT/DELETE /api/business/logo` (PNG/JPG/WebP ≤ 300 KB, the screen shrinks it to 600 px) stored as setting `brand.logo`, served publicly at `GET /api/business/logo`; `business_profile.logoUrl` points to it, so invoices print it too. With no content the pages fall back to name + initials.
- Landing attendance: `POST /api/attendance/kiosk {action: in|out, login, password}` (public, own rate limit 200/15 min, same 5-try lock as sign in, never makes a session). One open record (clockOut null) per employee: `409 ALREADY_IN` with `clockIn`, `409 NOT_IN`. Rows have `notes: 'Landing page'`. `ensureEmployee` makes/links the HR employee row (email fallback `<userId>@staff.local`). UI `components/AttendanceKiosk.jsx` (Attendance buttons on Landing). `api.js` never logs out on a 401 from kiosk/forgot/reset.
- Forgot password: `POST /api/auth/forgot-password {email}` (same answer for unknown emails; 503 if SMTP not set) emails a 6-digit code, bcrypt-hashed in `users.resetCodeHash`, valid 10 min (`resetCodeExpiresAt`). `POST /api/auth/reset-password {email, code, newPassword}` sets it, clears the lock, ends all sessions. Owner decision: no limit on wrong codes or on how many codes are asked for. Mail: `services/mailService.js` (nodemailer, env SMTP_HOST/PORT/SECURE/USER/PASS, MAIL_FROM, MAIL_FROM_NAME; in jest it keeps messages in memory). `User.toJSON` drops passwordHash and reset fields.
- Gate check (setting `gatepass.verifyAtGate`, global only, default **off**): off = a shopkeeper pass is billable as soon as it is issued (`deliveryPassService.verifyAtGate`, `/delivery-passes/shopkeepers` counts issued as ready), the `/gate` menu, dashboard gate alerts and the gate notification are hidden (route kept). On = old flow (gate keeper verifies on `/gate`). Owner switch in Business settings > Options; frontend reads it with `utils/gateCheck.js`. The shopkeeper pass menu/page is called **Gate pass**; the old gate screen is **Gate check**.
- Owner decision: only warehouses, no shops: the warehouse form has no Type (new ones are `warehouse`).
- Brand folder: `backend/brand/<name>/site.json` (+ `businessName`) and `logo.png`. `services/brandSeed.apply(dir)` fills profile name, logo and `site.public` only while neither site content nor logo exists (`force` for the demo). `app.js` runs it with env `BRAND_DIR` (hPanel: `BRAND_DIR=ghousia`); `seed:demo` always uses ghousia. Site content has `features` (Why choose us, ≤ 8).
- Landing / login / attendance window are light (white + warm off-white, gold only for buttons and marks).
- Sidebar: logo + name from `/business/public`; desktop collapse to icons (`erp_sidebar_mini`, body class `erp-mini`, main margin 112px). On a desktop the notification bell and the Tour button are portalled into the sidebar (`#erp-bell-slot`, `#erp-tour-slot`) so nothing floats over page buttons; on a phone the bell is in the top bar and Tour floats.
- Arabic is switched off: the sidebar button is commented out and `LanguageContext` always starts in English (one line to bring it back).
- `components/ThemeToggle.jsx`: one-click light/dark (sidebar next to Appearance, phone top bar).
- ui-tests `layoutFlows`: public pages + 23 screens at 390 / 820 / 1500 px; fails on any button/link/field covered by another element (`layoutIssues`, only inside an open window/drawer) or sideways scroll; plus real-backend attendance. `ONLY=a,b node full.js` runs chosen groups.
- UI wording: "Warehouse", never "Store" (role `store_keeper` is shown as *Warehouse Keeper*, migration 011 renames the default name).
- `express.json` limit is 5 MB (bulk import of up to 2000 rows was refused by the 100 KB default).
- Hostinger: `app.js` at the project root is the entry file (runs migrations, then `server.start()`); root `package.json` installs backend on `postinstall` and builds the frontend on `build`.

- Local-test feedback (2026-12): Purchases tabs = Purchase orders / Purchases / Returns / Suppliers (Goods received and Payments hidden; supplier payments live in Cash & expenses > Supplier payments, `components/erp/SupplierPayments.jsx`). Purchase list shows status only (no paid/unpaid).
- Purchase order is its own page (`pages/erp/PurchaseOrderForm.jsx`, `/purchases/orders/new`, `/purchases/orders/:id`): quantity only, rate from `GET /purchase/last-rates?variantIds=` (newest posted purchase line per piece, else stock lastPurchaseCost), shown locked; a never-bought item needs a typed rate. Estimated value shown.
- `LineEditor`: the same item+unit is never added twice (notice "already on line N", focus that line); optional `showBonus`, `salePrices`, `rateOf`, `rateLocked`. Bonus (migration 012 `bonusQty` on goods_receipt_items / purchase_bill_items): stock in = qty + bonus, supplier charged qty × rate, cost spread over all pieces. `retailPrice` / `wholesalePrice` on a direct purchase line set the common price for that unit (Owner / `price.manage`, must be above the line's unit cost).
- Every posted invoice (retail and wholesale) gets its gate pass on save (`routes/selling.js`); the response has `gatePass`. Sale screen prints at once; `PrintDoc` prints the invoice + a GATE PASS (OUT) sheet (`?pass=0` to leave it out). Invoice detail hides Dispatch when nothing is left and has a Gate pass print button. Sale lines show stock and block Save when the quantity is above it (unless the warehouse allows negative stock; `/auth/me/permissions` warehouses carry `allowNegativeStock`).
- Duplicate messages: `catalogService.assertFree` names the item that has the SKU / barcode; `utils/http.js duplicateMessage` names the field and value for any other unique key.
- First-login password change is optional: `POST /auth/skip-password-change` ("Skip for now"); password fields use `PasswordInput` (eye button) from `components/ui.jsx`.
- keynav: only Enter on the last row adds a row (Down arrow never does); the mouse wheel never changes a focused number field (`main.jsx`).
- Export: each section exports its own data; Items has "Zero-stock items only (Excel)" in the import layout; item import now also puts stock on an existing size where that warehouse has none. Stock page has its own Export.
- Local run: `backend/run-local.cmd` (DB erp_ghousia_local, log backend/local-run.log); UI tests: `ui-tests/run-vite-5176.cmd` + `ui-tests/run-groups.cmd <groups>`; new group `feedbackFlows`.

## Still open
- UAT with the owner's real items/prices; real warehouse names/codes; Head + staff accounts.
- Old customer portal is switched off (LEGACY_PORTAL). A new online-order flow on `invoices` is future work.
- Deployment: `SERVE_FRONTEND=1` makes the API serve `frontend/dist`; README has the server/LAN steps (pm2, firewall, Caddy for HTTPS). Not yet installed on a real server.
- `vite.config.js` reads `API_PORT` (default 5002) so a second backend can be tested on another port.
- Push to GitHub once the owner grants access to the repo (or changes the remote).
