# NCK Agro — Project Status

> Living document. Updated at every milestone. **If work is interrupted, the
> "Where we are / next step" section tells you exactly where to resume.**

Last updated: 2026-12-15 · Branch: `production-readiness` (a push deploys to the live site)

---

## 1. What this is

**NCK Agro** (`nitai.shop`) is a B2B ordering website for agricultural inputs
(pesticides, fertilizers, seeds, tools). Retailers/dealers log in with their
phone number, browse products by brand and category, buy in **boxes** with
**bulk-tier pricing**, and pay either **100% online (prepaid)** or a **10%
online advance with the rest on delivery (COD)** via Razorpay. The owner manages
products, brands, banners and orders in an admin panel.

**Goal of the current work:** take the codebase from "working demo" to a secure,
tested, deployable website the business can take real orders on.

## 2. Where we are / next step  (2026-12-10: LIVE soft launch)

**LIVE:** https://www.nitai.shop on Netlify (project nitai-shop-ixlj, branch production-readiness, APP_ENV=staging, OTP_PROVIDER=console, Razorpay TEST keys). Store status = **Closed** (browse only; customers order by WhatsApp/phone 8170947914). Force HTTPS on, certificate issued, domain removed from Vercel. Admin login code: read from Netlify function logs (`npx netlify-cli logs --source functions --function ___netlify-server-handler --since 10m`).
**Owner now:** product listing (photos, box prices, competitive prices; hide samples), business address in Settings, Google Business Profile. **Before reopening orders:** SMS/DLT (due), Razorpay live KYC, then set APP_ENV=production + live keys + OTP provider in Netlify and open the store.


**2026-12-18 — Play Store readiness:** customers can delete their account (Account → Delete my account;
public page `/delete-account`; orders are kept without the account for tax records; admins cannot delete themselves).
Payments inside the Android app use Razorpay's app mode (UPI apps, redirect back to `/api/payment/callback`). Optional
`REVIEW_LOGIN` for Google's reviewers. Privacy policy mentions the app and deletion. Android app 1.1, signed upload
key and listing kit: `D:\nck-android\PLAY_STORE.md` (branch `android-app`, local).
ADMIN_PIN set in Netlify on 2026-12-18 (value only in Netlify and in a file on the owner's computer).

**2026-12-18 — payments, stock, backups (needs `npm run db:migrate` on the live database BEFORE publishing):**
- A taken payment always becomes an order: safe capture, an hourly check with Razorpay for checkouts whose
  confirmation was lost (`recoverUnrecordedPayments` in `src/server/orders.ts`), and a note on likely duplicate
  payments (same customer, same amount, within 2 hours) so the owner can refund.
- Stock per pack size (`product_variants.stock_boxes`, NULL = no limit; migration `20261218000001_stock.sql`):
  checkouts hold boxes for the 30-minute payment window (`public.available_boxes()`), checkout locks the pack sizes
  so two customers cannot buy the last box, payment subtracts (`takeStock`), an admin cancel gives the boxes back
  (`returnStock`, only lines with `order_items.stock_taken`), sold out shows at 0, the admin home lists sold-out and
  low (≤5) pack sizes. Admin saves send stock only when it was changed, so a sale made while the form is open is kept.
- `npm run db:restore` (dry run unless `--yes`; safety backup first; one transaction) and photo backups in
  `npm run db:backup` (`images/` + `manifest.json`). Tested in `tests/backup-restore.test.ts`.
- Known limits: refunds are done by hand in the Razorpay dashboard; without the Razorpay webhook a lost confirmation
  is picked up by the hourly job (up to about 1.5 hours); general request limits are kept per server instance
  (no Upstash Redis set), while login-code limits are in the database and hold everywhere.

**2026-12-15 — search (SEO):** every public page has its own canonical address, title and description (`src/lib/seo.ts`); business details are in the HTML of home and contact; new `/faq` page; `/products` sends its list and heading in the first HTML. Search Console: sitemap submitted 2026-12-10, read 2026-12-14 (57 pages), pages are showing in Google.

**2026-12-16 — admin PIN:** with `ADMIN_PIN` (6-12 digits) set in Netlify, admins enter it after the phone code (`src/server/auth/admin-pin.ts`); 5 wrong tries lock it for an hour. Not set = phone code only. Changing it needs a new deploy. Also: green site icon, larger footer links, darker text, no dark-mode colours.

**2026-12-15 — a Netlify build failed** (commit 5391c57: the home page waited over 60 s for the database). The live site kept its previous version. Fixed: each database connection handles one request at a time (`src/server/db.ts`), and during a build pages give up on a silent database after 20 s and load their data in the browser (`src/server/storefront.ts`). After every push, check that the build succeeded; to read a failed build: `npx netlify-cli logs --source deploy --deploy-id <id> --since 6h`.

**2026-12-15 — speed and reliability:** public shop data and pages are cached near customers and cleared when an
admin saves (`src/server/catalog-cache.ts`); home, store, products and brand pages arrive with the products already in
them (`src/server/storefront.ts`); lists show "Try again" when a request fails (`src/lib/use-products.ts`); voice search
works where the browser supports it. Route-by-route authorization review done: no problems found. Android app: branch
`android-app`.
**Changes made directly in the database** (not in the admin panel) can show a few minutes late.

**Done:** database migrated + locked down; secure backend; storefront + admin rewired;
browser E2E tests (28, mobile + desktop) with 2 mobile bugs fixed; policy pages + footer +
404/error pages; security headers/CSP + production startup check + guards (no Razorpay
test keys / console OTP in production); real storage upload verified; **real Razorpay
test-mode payment verified end to end** (sandbox); deployment guide, .env.example,
README, vercel.json cron, GitHub CI, `npm run sandbox`, `npm run admin:*`.
Tests: 60 unit/API + 28 E2E passing, 0 lint errors, typecheck + build pass.
Branch `production-readiness` is **local only** (not pushed).

**Earlier plan (completed):**
6. Final production-readiness audit: route-by-route authorization review, banner link
   validation, health endpoint (optional), `npm audit`, review lint warnings, check
   README/DEPLOYMENT accuracy. Then **ask the owner** before pushing to GitHub (a push
   triggers CI) and before any production deploy. Branch pushed to GitHub 2026-11-26 (owner request); CI green.

## 3. Decisions

### Owner decisions (2026-11-25)
| Topic | Decision |
|---|---|
| Database | OK to apply migrations to the existing Supabase project and create/delete test users/orders. Back up first; never delete products/brands. |
| Login verification | Build phone-OTP login with pluggable providers; dev mode logs the code. **Owner picks the SMS/WhatsApp provider before launch.** |
| GST invoices | **Undecided** — open launch item. Checkout no longer promises GST invoices (says the GST number is saved with each order). |
| New-order alerts | Admin dashboard only, with a "new" badge. No email/WhatsApp. |
| Domain | `nitai.shop` (GoDaddy DNS; currently → Vercel, old version). |
| Hosting | **Netlify Free + Supabase Free** to start (owner choice 2026-11-26; ₹0 fixed cost). Netlify free = 300 credits/month, site pauses if exceeded; move to Pro when the shop grows. Render rejected (sleeps when idle). Vercel Hobby rejected (non-commercial only). |

### Engineering decisions (ADRs)
1. **Server-only database access with a direct Postgres connection** (`postgres`
   driver, `DATABASE_URL` = Supabase pooler). The browser never talks to the
   database. Reasons: real transactions (orders), efficient joins, no reliance on
   the public anon key, testable against a local Postgres. Supabase's REST API is
   locked down (RLS on, no write access for `anon`; read-only for public catalog).
2. **Custom phone-OTP auth with database sessions.** Random 256-bit session token
   in an httpOnly cookie, only its SHA-256 hash stored. OTP codes stored as HMACs,
   5 attempts, 10-minute expiry, DB-enforced send limits. Providers are pluggable
   (`console` for development; production adapters added when the owner picks one).
3. **Payments:** create a *pending order* before payment; confirm only after
   verifying the Razorpay signature **and** fetching the payment from Razorpay
   (amount + status); idempotent confirmation; webhook as a safety net; all money
   computed in integer paise. Razorpay called via its REST API (no SDK → fewer
   vulnerable transitive dependencies, easier to mock in tests).
4. **Migrations** live in `supabase/migrations/*.sql`, applied by
   `scripts/migrate.mjs`, tracked in `public.schema_migrations`. Old ad-hoc SQL
   scripts are kept for reference in `supabase/legacy/`.
5. **Testing:** Vitest for unit + integration tests (PGlite = real Postgres in
   WebAssembly, no Docker needed); Playwright for end-to-end tests against a
   production build with a local database and a mocked Razorpay.

## 4. Checklist

Legend: ✅ done · 🔄 in progress · ⬜ not started · ⏸ blocked on owner

- ✅ Phase 0 — snapshot, security upgrades, build fixed, env checker
- ✅ Phase 1 — migrations (applied to Supabase), server-only DB, OTP sessions, verified payments,
  server pricing, admin APIs, frontend rewired, fake data removed
- ✅ Phase 2 — OTP login UI, order numbers + NEW badge, store settings, /companies, policy pages,
  404/error pages, categories page, unpaid-order expiry + auth data cleanup (cron)
- ✅ Phase 3 — live DB backup + migrations; storage uploads with the secret key (`npm run storage:smoke`);
  Razorpay test mode verified via sandbox · ⏸ live payment check after deploy (owner)
- 🔄 Phase 4 — ✅ CSP/security headers · ✅ rate limits · ✅ upload signature check · ✅ safe redirects ·
  ✅ no PII/internal errors in responses · ✅ production config guard · ✅ final authorization review
- ✅ Phase 5 — 60 unit/API tests, 28 Playwright tests, lint 0 errors, typecheck, build
- 🔄 Phase 6 — ✅ product list in one query · ✅ error states · ⬜ health endpoint (optional)
- ✅ Phase 7 — .env.example, README, docs/DEPLOYMENT.md, vercel.json, CI, .gitattributes · ⬜ final audit

## 5. Owner to-do list

> ⏳ **Due work (postponed by owner):** SMS/DLT registration — see item 3. The site cannot go live for customers without it.

| # | Item | Needed for | Status |
|---|---|---|---|
| 1 | **Reset the database password** (it was pasted in chat), then put the **Transaction pooler** URI (port 6543) in `.env.local` as `DATABASE_URL` (`npm run check-env` currently reports a *direct* connection) | Launch | ⏸ |
| 2 | Confirm `SUPABASE_SECRET_KEY` is a new key and the one pasted in chat is deleted | Launch | ⏸ |
| 3 | **DUE — SMS login codes: DLT registration + MSG91** (steps in docs/DEPLOYMENT.md §0). Postponed by owner on 2026-11-26 (no budget yet; DLT fee ≈ ₹5,900/yr + ~₹0.25/SMS). **Blocks launch:** until it is done customers cannot receive login codes on the live site. Short-term alternative: Twilio Verify (no own DLT, ≈ ₹5–10 per code). | Launch | ⏳ **DUE** |
| 4 | Razorpay live-mode KYC | Launch | ⏸ (lead time: days) |
| 5 | Create the Netlify site and move the domain (docs/DEPLOYMENT.md steps 3–4) | Launch | ⏸ after audit |
| 6 | Fill Admin → Settings (business name, address, phone, email); **review the policy pages** (/terms, /privacy, /refund-policy, /shipping-policy) | Launch / KYC | ⏸ |
| 7 | Enter real products, prices and images; delete test products | Launch | ⏸ |
| 8 | Decide on GST invoices | Launch | ⏸ decision |
| 9 | Approve pushing the branch to GitHub and the production deploy (docs/DEPLOYMENT.md) | Launch | ⏸ |

Try the shop safely any time: `npm run sandbox` → http://localhost:3100 (admin login 9000000001).

2026-12-08: DATABASE_URL switched to the Transaction pooler (region ap-south-1, Mumbai). Added 9 JU/HPM products (4 with ESTIMATED prices: HPM 7 Star, Baadshah, Dollar, Dollar 4G) after a backup.

## 6. Known issues

- Most products have no photo yet (31 of 38 on 2026-12-15).
- The live site runs with `APP_ENV=staging`, so the admin "Dev Tools" page can still delete all orders. Setting
  `APP_ENV=production` (with live payment keys and an SMS provider) turns that off: do it before taking real orders.
- The server runs in the USA and the database in Mumbai: login, cart and checkout take about a second per step.
- 25 lint warnings (no errors), mostly React hook dependency hints in older pages.
- Vitest may fail to start from shells that report a lower-case drive letter (Windows); run
  from PowerShell/cmd.

## 7. Setup (development)

```bash
npm install
npm run check-env      # shows which variables are missing (never prints values)
npm run dev            # http://localhost:3000
npm run typecheck
npm run build
```
(Database, test and seed commands will be added in Phase 1/5.)

## 8. Deployment status

Live on Netlify since 2026-12-10. Every push to `production-readiness` that changes the site deploys it (15 of the
300 free credits per month each). Going live requires the owner's approval.
