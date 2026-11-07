# UI tests (A to Z)

`full.js` drives real Chrome (headless) through **every screen, tab, button, modal and flow** of the ERP,
logged in as every demo role, on a throw-away copy of the demo database. It reports JS errors, 5xx answers,
failed checks and buttons that did nothing, and writes screenshots + `shots-full/result.txt`.

## One-time setup
```
cd ui-tests && npm install           # puppeteer-core only; uses the Chrome at C:\Program Files\Google\Chrome
```
The backend `.env` must work (XAMPP MariaDB running). Nothing in the real `erp_paneling` database is touched:
the script uses its own database `erp_paneling_ui` and its own backend on port **5012**.

## Run
```
cd frontend && set API_PORT=5012 && npx vite --port 5176 --strictPort      # terminal 1 (test frontend)
cd ui-tests && npm run reset && npm test                                   # terminal 2 (reset DB + run, ~10 min)
```
`reset.sh` stops any backend on 5012, drops and re-seeds `erp_paneling_ui` (`npm run db:setup` + `npm run seed:demo`),
and starts a backend on 5012 with CORS for the test frontend. Run it before **every** `npm test`; the test creates
users, roles, items and documents and is not idempotent.

The last lines print `N checks passed, M problems`; `M` must be 0. Each check is listed in `shots-full/result.txt`.

## What it covers
Owner: dashboard, appearance (dark/accent), old URLs, settings (profile, tax rate, print preference, options, footer),
warehouses (add/edit/sequence/deactivate), roles (new/clone/rights/limits/details/owner read-only), users (create with
temp password, every editor tab, override, deactivate), items (add/edit/search/filter/branch diffs/template/export/import),
reports (all 31 + "by" variants, Excel, print, consistency check), approvals tabs, customers import/export, logout.
New user: forced password change on first login. HO staff: suppliers, PO → inbox approval → GRN → GRN approval → bill
from GRN → direct purchase → purchase return (approved) → supplier payment (+post), PO cancel; stock filter/low/ledger,
adjustment (reject + approve), stock count; transfers (own send auto-approved, request from another branch, dispatch
with gate pass, receive with damage → loss approval); gate (lookup, verify, reject with reason, unknown number, register
filters, two manual returnable passes, came back, cancel, print); cash (bank account, small/big expense, pay, cash book,
sessions); customers (add with opening balance, edit, statement, receipt, receipts tab, ageing, post, reverse).
LHR staff: POS (open counter, two lines, qty, delete, hold/resume, discount above limit → approval prompt → head
approves → continue, saved modal print buttons, open invoice, plain sale, new sale, print pages thermal/A5/A4, day
close), cashier scope; wholesale (customer by keyboard, change, extra charges, credit invoice, quotation → print → order,
new sale order, head confirm/invoice/cancel); invoices (filters, detail, dispatch gate pass, receive payment, sale return,
print, receive goods, cancel invoice), gate verify → delivered, branch price add/remove, head sees only own warehouse,
users and roles scope. Tours: walk-in tutorial opens once per screen, Next/Back/Skip/Done/keys, Tour button, auto checkbox, every screen 2+ steps, phone width
(`session(..., { tours: true })`; all other sessions set `erp_tour_auto=off` so the overlay never blocks a click).
Smoke: auditor/admin/FSD roles open every allowed page with no errors, auditor sees cost,
phone width (no horizontal scroll, drawer). Final: consistency check all good.
