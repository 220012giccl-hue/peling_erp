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
- Each branch keeps its **own cash/bank**. Simple sales tax % per item. Print: thermal80 / A5 / A4.
- Discounts/credit/PO amounts have **role limits**; above the limit an **approval** is created (409 `NEEDS_APPROVAL` → manager approves → user resubmits with `approvals.{discount|belowCost|credit}`).
- Admin edits roles, rights and limits from the UI. Each warehouse has a **Head** (`warehouses.headUserId`, role `wh_manager`) who manages only staff of lower rank in their own warehouse.

## Setup / run
```
backend:  cp .env.example .env  (set JWT_SECRET)  → npm run db:setup → npm start   (port 5002)
frontend: npm run dev   (port 5173, proxies /api → 5002)
tests:    cd backend && npm test   (drops+rebuilds erp_paneling_test; 51 tests: tests/rbac, flow, coverage (every endpoint), rules (below-cost, overdue, price dates, report totals, import))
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
- Any new document table: `docNo` from `sequenceService`, `warehouseId`, list filtered by `scopeWhere(req)`.
- Add a jest test for every new money/stock rule (backend/tests/*.test.js) and a check in `ui-tests/full.js` for every new button/flow. Run both before saying something is done.
- MariaDB returns JSON columns as strings: `Setting.value` and `T.json(field)` parse on read; never read a JSON column raw.
- `ERP-Handbook.md` §12 lists what the tests cover; update it with every new test.
- Bulk import: `POST /api/catalog/products/import` (create or update by item code; stock only for new sizes), `POST /api/parties/{customers|suppliers}/import` (match by name). UI buttons via `components/erp/xlsx.jsx`.

## Still open
- UAT with the owner's real items/prices; real warehouse names/codes; Head + staff accounts.
- Old customer portal is switched off (LEGACY_PORTAL). A new online-order flow on `invoices` is future work.
- Deployment: `SERVE_FRONTEND=1` makes the API serve `frontend/dist`; README has the server/LAN steps (pm2, firewall, Caddy for HTTPS). Not yet installed on a real server.
- `vite.config.js` reads `API_PORT` (default 5002) so a second backend can be tested on another port.
- Push to GitHub once the owner grants access to the repo (or changes the remote).
