# ShopLedger 1.0 — source review, security and regression audit
**Review date:** 31 December 2026 (IST)  
**Scope:** original uploaded v0.8.4 source archive, all 23 files; revised dependency-free Node.js 1.0 implementation; static browser-local demo. No external production target was penetration-tested.

## Executive summary

The most important findings were unauthenticated API access and a hardcoded export credential; inventory/credit integrity issues; and incompatible GST/invoice calculations. The release addresses these in the reviewed local backend. The public-facing demo is deliberately separate from private data and contains synthetic records only.

## Findings and remediation

| Severity | Original condition | Remediation |
|---|---|---|
| Critical | Customer, order, report and invoice endpoints unprotected | Private backend enforces operator authentication on every route. No default password. |
| High | Embedded administrative secret and query parameter used for export | Removed the secret and query-key mechanism; authenticated export in private backend only. Rotate the historical key if reused elsewhere. |
| High | Stored/DOM injection risk from customer names, settlement notes and order fields | Escaped dynamic markup; textContent for errors; removed inline event handlers; CSP restricts scripts. |
| High | Duplicate lines individually validated against stock | Grouped product IDs before stock validation and enforced positive integer quantities. |
| High | Cancellation modified reserved quantities instead of restoring physical inventory | Returns committed quantities to physical stock; preserves wholesale holds; prevents repeat cancellation. |
| High | Settlement accepted raw string and performed concatenation | Strict numeric parsing, two-decimal validation and amount/credit balance controls. |
| High | Arbitrary client order status/payment mode and unknown customer IDs | Strict allowlists, shape validation and customer existence checks. |
| High | Checkout vs invoice coupon/tax formulas differed | Shared integer-paise allocation and stored discounts, snapshot GST percentages, reconciliation and split. |
| Medium | Date strings compared lexicographically as DD/MM/YYYY | Strict normalized ISO date keys; deterministic newest-first sorting and date filtering. |
| Medium | Invalid quantities silently coerced to 1, preview diverged from checkout | Shared resolver, stock checks, quantity clamps and informative errors. |
| Medium | Concurrent or interrupted file writes could damage storage | Atomic temporary write, file flush, rename; one process only. |
| Medium | No request size/content type controls or CSRF barrier | 64 KiB JSON limit, explicit JSON and custom request header, cross-site rejection, timeouts. |
| Medium | Missing security headers and loose static access | Fixed public asset allowlist, CSP, frame protection, no-store cache, MIME security and same-origin resource policy. |
| Medium | Request races and repeated UI submissions | Stale pricing/search result protection and in-flight order/settlement guards. |
| Low | Last available unit erroneously blocked; status and pricing feedback unclear | Inclusive stock check, clearer alerts, robust responsive UI. |
| Low | Unmaintained third-party dependency burden | Replaced original Express/body-parser runtime with Node built-in HTTP. Zero npm runtime dependencies; no third-party dependency CVE claim is made. |

## Observed regression evidence

- Original engine against the original uploaded 8 active orders: 7 reconciliation mismatches, ₹612.01 aggregate absolute total variance.
- Revised engine against the identical 8 records: 0 mismatches, ₹0.00 aggregate absolute variance. Existing stored figures were not edited.
- Revised sample seed: 5 active orders, 0 reconciliation mismatches.
- Automated tests: 49 passed, 0 failed (Node 24). See TEST-RESULTS.txt.
- Browser QA on hosted-preview build: catalog load, coupon preview (₹640 gross, ₹64 discount, ₹28.80 GST, ₹604.80 total), creation and history, same-total printable invoice, cancellation, credit settlement (₹25.50), audit and demo reset checked.
- Original full server was not run because Express/body-parser packages could not be installed offline; original pure modules and seed data were inspected and evaluated directly. The revised HTTP server was exercised using real local HTTP integration tests.

## Remaining limitations and production requirements

- This is a bounded source review and regression audit, not a certification or comprehensive penetration test.
- Live portfolio demo uses browser localStorage; it is not a real multi-user backend, and sample records can be changed/reset by each viewer. No sensitive or live data should be entered there.
- Private backend is single-process JSON storage and single operator identity. It is not a transactional, multi-instance database; use a DB with ACID transactions, proper RBAC, authentication sessions, MFA, server-side idempotency, audit retention, TLS termination and tested disaster recovery before production.
- Authentication uses HTTP Basic; deploy only behind HTTPS, with appropriate proxy/rate-limit configuration. In-memory per-address rate limiting is a basic safeguard, not a distributed defense.
- Duplicate click guards are client-side; retrying a successfully committed request after a network interruption may create another order. Real deployments need idempotency keys.
- The stored HSN/GST assumptions are those of the original example; no current statutory rates or compliance certification are implied. Invoice preview is not a certified GST e-invoice.
- No payment gateway, actual refund, fiscal filing, barcode hardware, live multi-store synchronization, or inventory/restock editing was added.
- Original private data was not copied into this release or the site. Keep backups and verify historical stock and credit balances before migration.
