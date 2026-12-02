# ERP System (Backend + Frontend)

## Overview

This repository contains a full-stack Enterprise Resource Planning (ERP) system with a Node.js + Express backend and a React + Vite frontend. The backend exposes a REST API and real-time events via Socket.IO. The system covers sales, inventory, HR, payroll, attendance, leaves, pharmacy, rides, and reporting features.

## Key Services Provided

- Authentication & authorization (JWT)
- Sales & POS management
- Inventory and stock tracking
- Customer and supplier management
- Employee management, attendance, shifts
- Leaves and payroll processing
- Expenses and reporting
- Pharmacy/prescription management
- Real-time notifications via WebSockets (Socket.IO)
- Backup and seed scripts for DB initialization

## Tech Stack

- Backend: Node.js, Express, Sequelize ORM
- Database: MySQL / MariaDB (via `mysql2` + Sequelize)
- Real-time: Socket.IO
- Frontend: React, Vite, Tailwind CSS
- Auth: JSON Web Tokens (`jsonwebtoken`)
- Security & Middleware: `helmet`, `cors`, rate-limiting

## Repository Structure (top-level)

- `backend/` — Node.js API and server
  - `config/` — DB config (`database.js`)
  - `models/` — Sequelize models
  - `routes/` — Express route handlers
  - `scripts/` — helper scripts (`createDb.js`, `seed.js`, `verifySystem.js`)
- `frontend/` — React + Vite SPA
- `backups/` — SQL backups
- other docs and helper files

## Important Files

- `backend/server.js` — application entry (API + Socket.IO)
- `backend/config/database.js` — Sequelize DB connection (reads from `.env`)
- `backend/package.json` — backend scripts: `start`, `dev`, `seed`
- `frontend/package.json` — frontend scripts: `dev`, `build`, `preview`

## Environment Variables

Create a `.env` file in `backend/` and set the following variables (example values):

```
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173

DB_NAME=erp_db
DB_USER=root
DB_PASS=changeme
DB_HOST=localhost
DB_PORT=3306

JWT_SECRET=your_jwt_secret_here
```

The backend reads DB config from `process.env` and connects using Sequelize (dialect: `mysql`).

## Getting Started (Local Development)

Prerequisites:
- Node.js (>= 18 recommended)
- npm or pnpm
- MySQL / MariaDB server

Backend

1. Open a terminal and change to the backend folder:

```bash
cd backend
npm install
```

2. Create `.env` as described above.

3. Create the database (you can use the provided script or run MySQL manually):

```bash
# from repository root
node backend/scripts/createDb.js
```

4. Seed initial data (optional but recommended):

```bash
cd backend
npm run seed
```

5. Run the backend server:

```bash
# development with auto-reload
npm run dev

# or start (production)
npm start
```

Frontend

1. Open a terminal and change to the frontend folder:

```bash
cd frontend
npm install
npm run dev
```

2. The frontend default dev server is Vite (usually at `http://localhost:5173`). The backend accepts requests from `FRONTEND_URL` (default `http://localhost:5173`).

## API Routes Summary

The backend mounts a number of route groups under `/api` in `backend/server.js`. Major groups include:

- `/api/auth` — login, register, token endpoints
- `/api/users` — user management
- `/api/customers` — customer CRUD
- `/api/sales` — create and manage sales and receipts
- `/api/inventory` — products, stock, variations
- `/api/hr` — HR utilities
- `/api/employees` — employee records
- `/api/attendance` — attendance recording and reports
- `/api/leaves` — leave requests and balances
- `/api/payroll` — payroll runs and payslips
- `/api/expenses` — company expenses
- `/api/pharmacy` — prescriptions, drugs
- `/api/suppliers` — suppliers management
- `/api/reports` — aggregated reports
- `/api/rides` — ride-related endpoints

For full details, inspect route files under `backend/routes/`.

## Database & Backups

- The app uses Sequelize to manage models and migrations. The connection is configured in `backend/config/database.js`.
- Backups are stored in `backups/` as SQL files. Use your preferred MySQL tooling to import them.

## Scripts and Utilities

- `backend/scripts/createDb.js` — helper to create the database
- `backend/scripts/seed.js` — populates sample data (invoked with `npm run seed` from `backend`)
- `backend/scripts/verifySystem.js` — verification utilities

## Deployment Notes

- Set `NODE_ENV=production` in production and ensure `FRONTEND_URL` points to the public frontend origin.
- Use a process manager (PM2, systemd) or containerization (Docker) for reliability.
- Configure secure DB credentials and restrict DB access to the application host.
- If deploying behind a proxy, ensure proper proxy headers and CORS origins are configured.

## Observability & Security

- Rate limiting is enabled for login endpoints to mitigate brute-force attacks.
- Helmet is used to set HTTP security headers.
- Input sanitization middleware is present in `server.js` to strip basic XSS patterns.

## Troubleshooting

- "Unable to connect to the database": verify `.env` DB settings and that the DB server accepts connections.
- Port conflicts: change `PORT` in `.env`.
- Frontend CORS issues: ensure `FRONTEND_URL` is set to your dev frontend origin.

## Contributing

- Fork the repo and open a PR. Run linters and unit tests locally before submitting.

## License & Contacts

- This repository does not include a license file. Add a license if you plan to publish or share the code.

---

If you want, I can also add a Dockerfile, Docker Compose, or a detailed environment example for production — tell me which you'd prefer.

---

# Paneling ERP (multi-warehouse) — quick start and demo logins

The multi-warehouse modules (items with sizes and box/piece units, stock per warehouse, purchases,
retail/wholesale sales, credit, gate pass, transfers, cash, approvals, reports) replace the old
single-store screens. See `CLAUDE.md` for the code map and `../Multi-Warehouse-Plan.md` for the rules.

## Run

```
cd backend && npm install && cp .env.example .env     # set JWT_SECRET, DB_* (local XAMPP: root, no password)
npm run db:setup      # creates the database and runs migrations + system seed (prints the owner's temp password)
npm run seed:demo     # optional: demo warehouses, staff, items, stock and transactions (logins below)
npm start             # API on http://localhost:5002
cd ../frontend && npm install && npm run dev           # UI on http://localhost:5173
```

Daily jobs: `npm run db:backup` (backend/backups, keeps 30) and `npm run stock:check` (stock = movements,
dues = receipts). Register both as Windows scheduled tasks once (run as the Windows user that runs the ERP):

```
cd backend
powershell -ExecutionPolicy Bypass -File scripts\windows-schedule.ps1
```

## Run for all branches (one PC or server on the network)

1. On the server PC: install MySQL/MariaDB, Node 18+, copy this folder, run `npm install` in `backend` and `frontend`.
2. `backend/.env`: set `DB_*`, a long random `JWT_SECRET`, `PORT=5002`, `SERVE_FRONTEND=1`,
   `CORS_ORIGIN=http://<server-ip>:5002` (add `https://<domain>` if you put HTTPS in front), `NODE_ENV=production`.
3. Build the UI once: `cd frontend && npm run build` (creates `frontend/dist`; the API serves it).
4. `cd backend && npm run db:setup` (first time) then `npm start`. Open `http://<server-ip>:5002` from any branch PC
   on the same network/VPN. Allow port 5002 in Windows Firewall (inbound TCP).
5. Keep it running after reboots: `npm install -g pm2` then `pm2 start server.js --name erp && pm2 save`
   (and `pm2-startup`/NSSM to run as a service), or a scheduled task "At startup" that runs `npm start` in `backend`.
6. For HTTPS (recommended when branches connect over the internet): put Caddy or Nginx in front of port 5002
   (`reverse_proxy localhost:5002`) and set `CORS_ORIGIN` to the https address.
7. Schedule `windows-schedule.ps1` on the server too (daily backup + stock check), and copy `backend/backups` off the server regularly.

Rebuilding after a code update: `git pull`, `npm install` in both folders, `npm run build` in frontend, `npm run migrate` in backend, restart the API.

## Testing
```
cd backend && npm test        # 51 API tests on a fresh erp_paneling_test (RBAC, every endpoint, money/stock rules)
cd ui-tests && npm run reset && npm test   # every screen, button and flow in headless Chrome (see ui-tests/README.md)
```

## Live logins (https://erppeeling.lancerstech.com)

**Do not commit or share this section.** These are real passwords for the live site. The demo table below is only for a local `npm run seed:demo`.

| Role | Login | Password | Warehouse |
|---|---|---|---|
| Owner (everything) | `erpowner@gmail.com` | Temporary password on the server; set a new one at first login | all |
| Admin | `admin@erp.local` | `DxwXPrVNBjKPcBZ33K` | all |
| Auditor (read-only, sees cost/profit) | `auditor@erp.local` | `qEsSgdat9LrcaAZfKw` | all |
| Warehouse Head — Head Office | `usman.head@erp.local` | `Rr2VzBfUZqGRJBYNX2` | HO |
| Purchase Officer | `bilal.purchase@erp.local` | `5Z5tNu3Zf4ED4QEXZ7` | HO |
| Store Keeper | `kamran.store@erp.local` | `WDzUGQLY5EcFzWJUDU` | HO |
| Gate Keeper | `rashid.gate@erp.local` | `tUhLVLXFb9BcJfDkzV` | HO |
| Accountant | `nadia.accounts@erp.local` | `MWKQqSTZhZramv7pkW` | HO |
| Warehouse Head — Lahore Shop | `imran.head@erp.local` | `peJ3Wxs3gT7pa98CgC` | LHR |
| Cashier (retail counter) | `sana.cashier@erp.local` | `FQxGeuPgded2JGBvDF` | LHR |
| Salesman (wholesale) | `faisal.sales@erp.local` | `RPu2vGsnaPBYEZYqhY` | LHR |
| Gate Keeper | `akram.gate@erp.local` | `CCvgKBRC3hBPsrPuVD` | LHR |
| Warehouse Head — Faisalabad | `tariq.head@erp.local` | `jgARHGwSzv8NZkFGMS` | FSD |
| Cashier | `zain.cashier@erp.local` | `NHX2QeGzVFE6PBe4kT` | FSD |
| Store Keeper | `saeed.store@erp.local` | `mtbW2UApkZakTtHWP8` | FSD |

## Demo logins (after `npm run seed:demo`)

Login with email, phone or username. Everyone except the owner/admin sees only their own warehouse.

| Role | Login | Password | Warehouse |
|---|---|---|---|
| Owner (everything) | `owner@erp.local` | `Owner1234` | all |
| Admin | `admin@erp.local` | `Admin1234` | all |
| Auditor (read-only, sees cost/profit) | `auditor@erp.local` | `Demo1234` | all |
| Warehouse Head — Head Office | `usman.head@erp.local` | `Demo1234` | HO |
| Purchase Officer | `bilal.purchase@erp.local` | `Demo1234` | HO |
| Store Keeper | `kamran.store@erp.local` | `Demo1234` | HO |
| Gate Keeper | `rashid.gate@erp.local` | `Demo1234` | HO |
| Accountant | `nadia.accounts@erp.local` | `Demo1234` | HO |
| Warehouse Head — Lahore Shop | `imran.head@erp.local` | `Demo1234` | LHR |
| Cashier (retail counter) | `sana.cashier@erp.local` | `Demo1234` | LHR |
| Salesman (wholesale) | `faisal.sales@erp.local` | `Demo1234` | LHR |
| Gate Keeper | `akram.gate@erp.local` | `Demo1234` | LHR |
| Warehouse Head — Faisalabad | `tariq.head@erp.local` | `Demo1234` | FSD |
| Cashier | `zain.cashier@erp.local` | `Demo1234` | FSD |
| Store Keeper | `saeed.store@erp.local` | `Demo1234` | FSD |

Demo data includes: 3 warehouses (HO, LHR, FSD), 43 item sizes with opening stock, 4 suppliers, 9 customers
(6 wholesale with credit limits), 2 purchase orders → goods receipt → bill → bank payment, a direct cash
purchase, a stock transfer HO → LHR (2 pcs short), 4 retail sales (two verified at the gate), a sale return
with refund, 3 wholesale invoices (one on credit with a part receipt, one waiting at the gate), a quotation →
confirmed sale order, rent/electricity expenses, a damage adjustment, a day close, and **one discount request
waiting in Approvals** (log in as the LHR head to approve it).

Change these passwords before real use: Users → user → "Login & password".

## Bulk import / export (Excel)

| Screen | Buttons | Notes |
|---|---|---|
| Items | Template · Import Excel · Export | One row per size. `stock_<WAREHOUSE CODE>` columns = opening stock in pieces. Re-importing an existing item **updates prices, min stock and adds new sizes**; stock of existing sizes is never changed by import (use a stock adjustment). |
| Customers | Template · Import Excel · Export | Matched by name; existing customers are updated, new ones created. Opening balance only on create. |
| Purchases → Suppliers | Template · Import Excel · Export | Same rules as customers. |
| Reports | Excel | Every report exports the table shown. |

Import never deletes anything. Errors are listed per row; fix the rows and import the file again.
