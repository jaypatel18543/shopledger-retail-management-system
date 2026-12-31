# ShopLedger — Retail Management System

**[Live demo](https://jaypatel18543.github.io/shopledger-retail-management-system/)** · **Node.js 20+** · **49 automated tests**

Originally a modernization exercise from the GeeksforGeeks × OpenAI Build with Codex workshop, with a subsequent AI-assisted portfolio overhaul. The repository contains the revised, sanitized v1.0 implementation, not the original starter archive.

A responsive retail and wholesale point-of-sale workspace with inventory, tax invoice previews, coupons, customer credit (Khata), payment settlements, and reconciliation reports.

> **Portfolio demonstration only:** sample GST rules and fictitious customer accounts. No payment processing, real GSTIN, or real customer information is included. For business use, configure and validate the tax rules and business identity with a qualified accountant.

## Features
- Searchable and categorized product catalog, physical and reserved stock, and live basket pricing.
- Server-authoritative pricing, coupon minimums/caps, integer-paise discount allocation and GST split.
- Order history and date filters; pending fulfillment, cancellation and stock restoration.
- Credit-limit enforcement, payment settlement, outstanding balances.
- Printable invoice preview; order-vs-invoice reconciliation and inventory alerts.
- Responsive, keyboard-accessible UI with no external frontend dependencies.

## Quick start (Windows, macOS, Linux)

Install Node.js 20+ (tested on Node 24). Extract this ZIP, then open a terminal in the project directory.

```sh
npm test
npm run demo
```

Visit http://127.0.0.1:3000 . The demo uses a local JSON file initialized with sample data. Local demo export is disabled. The app has zero third-party runtime dependencies; you do not need npm install to run it.

### Static deployment / portfolio mode

```sh
npm run build:demo
```

The public demo is hosted on GitHub Pages from the `gh-pages` branch. Deploy the generated `dist/` directory to any static host. It uses the same shared calculation/validation engine as the server, with browser-local storage instead of a database. Each browser has independent sample records. Reset demo restores the synthetic seed. It has no actual server authorization or shared persistent storage, and must **never be used with real business information**.

## Private server mode
1. Copy `data/seed.json` (or a verified copy of your own compatible original data) outside the public project directory to a private writable path. Never commit live data.
2. Customize `config.js` with verified store identity and tax rates. These are demo settings by default.
3. Set `SHOPLEDGER_DATA` to the database path and `SHOPLEDGER_PASSWORD` to a unique password at least 16 characters long. Optionally set `SHOPLEDGER_USER` (default operator) and `PORT` (default 3000).
4. Run `npm start`. Open http://127.0.0.1:3000 and enter your operator credentials when prompted.

Example (PowerShell, set your own password via a secure prompt, not in a source file):

```powershell
Copy-Item data/seed.json "$env:USERPROFILE/shopledger-data.json"
$env:SHOPLEDGER_DATA = "$env:USERPROFILE/shopledger-data.json"
$env:SHOPLEDGER_USER = "operator"
$secure = Read-Host "Operator password (16+ characters)" -AsSecureString
$env:SHOPLEDGER_PASSWORD = [System.Net.NetworkCredential]::new("", $secure).Password
npm start
```

Example (Bash):

```bash
cp data/seed.json "$HOME/shopledger-data.json"
export SHOPLEDGER_DATA="$HOME/shopledger-data.json"
export SHOPLEDGER_USER=operator
read -rs -p "Operator password (16+ characters): " SHOPLEDGER_PASSWORD
echo
export SHOPLEDGER_PASSWORD
npm start
```

Default bind: loopback only. Do not expose Basic authentication over plaintext HTTP. For a private network deployment, terminate HTTPS using a trusted reverse proxy. Configure backups and restrictive file rights, and use a single Node process. Use a proper database with transactions and user-based roles before multi-operator production deployment. The current operator role can export data. Cancelled paid orders require a separate real-world refund or accounting adjustment; no money is moved by this app.

### Existing data migration
The original uploaded ZIP is not changed. Extract your original `data/db.json` separately into a secure folder and use a copy for migration testing. This release does not include original customer names, contact details, shop identity or historic transactions. Compare balances and inventory with your records before switching. Historic order figures are not rewritten; the revised invoice engine uses the stored discount and recalculates line tax, flagging discrepancies for review.

## Structure

| Path | Responsibility |
|---|---|
| `server.js` | HTTP, authorization, request restrictions, static assets |
| `lib/api.js` | Validated shared endpoint dispatcher |
| `lib/pricing.js`, `tax.js`, `coupons.js` | Tax and pricing calculations |
| `lib/inventory.js`, `orders.js`, `ledger.js` | Stock, order lifecycle, credit |
| `lib/store.js` | Atomic local JSON persistence |
| `lib/invoice.js`, `reports.js` | Printable invoice and reports |
| `public/` | Responsive HTML/CSS/JS |
| `scripts/build-demo.js` | Browser-local demo build |
| `tests/` | Automated domain and HTTP regression tests |

## Test and build
```sh
npm test
npm run build:demo
```

See SECURITY-REVIEW.md for scope, evidence, and limitations. PORTFOLIO.md contains descriptions suitable for a project listing. Original package metadata declared ISC; confirm ownership/licensing of the original source before publishing a public source repository. This release does not add third-party runtime code or assets.
