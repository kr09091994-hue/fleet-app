# Atlantic Union Fleet App

One place for the fleet team: **check-in/out, defects, work orders, PM and DOT inspections, yard checks, shop invoices, documents and expirations, and Samsara alerts**. It keeps a full audit trail, and records are never hard-deleted.

It's a mobile-first web app (drivers install it from the browser with "Add to Home Screen") with a Node.js + PostgreSQL backend.

---

## Try it on your computer (about 10 minutes)

**Option A: Docker (easiest)**
1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. In this folder: `cp .env.example .env`
3. `docker compose up --build`
4. In a second terminal, load the sample data: `docker compose exec app npm run seed:demo`
5. Open **http://localhost:4000**

**Option B: Node + Postgres**
1. Install Node.js 20+ and PostgreSQL 14+ (on a Mac: `brew install node postgresql@16 && brew services start postgresql@16`).
2. `createdb fleet` and then `cp .env.example .env` (edit `DATABASE_URL` if needed).
3. `npm install`
4. `npm run seed:demo` (creates the tables, the admin user, the standard PM schedules and checklists, and sample data)
5. `npm run dev`, then open **http://localhost:5173**

### Demo logins (sample data only)
| Who | Login | Password / PIN |
|---|---|---|
| Admin | admin@fleet.local | `ChangeMe-2026!` |
| Fleet manager | manager@fleet.local | `Demo-Pass-2026` |
| Dispatcher | dispatch@fleet.local | `Demo-Pass-2026` |
| Mechanic | shop@fleet.local | `Demo-Pass-2026` |
| Yard | yard@fleet.local | `Demo-Pass-2026` |
| Drivers ("Driver" tab) | phone 2145550101 … 2145550105 | PIN `482916` |

For real use, run `npm run seed` without `:demo`. It creates only the admin (taken from `ADMIN_EMAIL` and `ADMIN_PASSWORD`) and the standard PM schedules and checklists.

---

## What's in it

| Module | What it does |
|---|---|
| **Check in / out** | Drivers pick a truck on their phone. Odometer and fuel are pre-filled from Samsara. They answer the pre-/post-trip checklist and add problems with photos. **Blocked** if the unit is out of service, has a critical defect, is already out, or the driver's CDL/medical card has expired. Odometer can't go backwards, and big jumps are flagged. Works offline and syncs later. |
| **Defects** | Any problem (from check-ins, inspections, yard checks, Samsara DVIRs or fault codes) becomes a tracked defect. A **critical defect puts the unit Out of Service immediately** and alerts the shop. A defect can only be closed with a signed repair certification or a signed "no repair needed" (FMCSA §396.11). |
| **Work orders** | Parts, labor and cost per job. Starting one puts the unit "In shop". **Complete & sign** repairs the linked defects, returns the unit to service and locks the record. Only a manager can reopen it, and must give a reason. |
| **PM & inspections** | PM schedules for each equipment type, due by miles, days **or** engine hours (whichever comes first). The board is green/yellow/red. A checklist inspection with signature resets the schedule, and every failed item becomes a defect. Includes a DOT annual inspection checklist (Appendix G). |
| **Yard check** | Lists every unit that should be on site, with one-tap Here / Not found. Records trailer fields (loaded, seal #, doors, reefer temp and fuel). Missing units alert dispatch, and a reminder goes out if the daily check is missed. |
| **Shop invoices** | Photo or PDF upload, a **duplicate invoice check**, and Submitted → Approved → Paid. Amounts must add up. Exports to CSV for QuickBooks or Excel. |
| **Samsara** | Syncs vehicles, trailers and drivers; odometer, engine hours, fuel and location; engine fault codes; safety events; DVIR defects; and HOS violations. Takes webhooks for real-time alerts (signature-verified). Alerts can be reviewed, coached, dismissed, or turned into a work order. |
| **Documents** | Registration, IRP, IFTA, insurance, annual inspection, CDL, medical card and more. Reminders go out at 60/30/7 days; expired items show in red. |
| **Oil change + Telegram** | Oil change every **25,000 mi**, alert **3,000 mi** before, mileage live from Samsara. A private Telegram bot sends alerts and a morning list, and answers `/oil`, `/all`, `/unit 103`, `/done 103 [mileage] [note]`. Set `TELEGRAM_BOT_TOKEN`, then link chats from Settings → Telegram. |
| **Notifications** | In-app bell plus email for critical defects, PM overdue, expiring documents, invoices waiting for approval, high-severity alerts, missed yard checks, and units out too long. Managers also get a daily summary email. |
| **Reports** | Cost by unit, month and category; cost per mile; PM compliance; downtime; repeat defects; vendor spend; alerts by driver; check-in log. All export to CSV. **DOT audit pack** per unit (print or save as PDF). |
| **Audit & safety** | Every change is logged as who / when / old → new value. The audit log is append-only, and the **database blocks hard deletes**. Login lockout, httpOnly session cookies, CSRF protection, role-based permissions enforced on the server. |

Roles: Driver · Yard · Dispatcher · Mechanic · Manager · Admin. A person can have several roles. See `design.md §6` for the full permission matrix.

---

## Go live

**Railway (recommended — what Atlantic Union uses):**
1. Push this folder to a **private** GitHub repo.
2. Railway → **New Project → Deploy from GitHub repo** → pick the repo. Railway builds with the `Dockerfile` (settings in `railway.json`).
3. In the project: **+ New → Database → PostgreSQL**.
4. App service → **Variables** → add:
   `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `NODE_ENV=production`, `ADMIN_EMAIL=…`, `ADMIN_PASSWORD=…` (10+ characters), `COMPANY_TIMEZONE=America/Chicago`, `APP_URL=https://<your-app>.up.railway.app`
5. App service → right-click → **Attach Volume** → mount path `/data`. Photos and invoices are stored there automatically (no separate file storage account needed).
6. App service → **Settings → Networking → Generate Domain**. Put that address in `APP_URL`.
7. Postgres service → **Backups** → turn on scheduled backups. Do the same for the app's volume.
8. Open the address and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`. The admin and standard PM schedules are created on first start.

**Render (one-click):** put this folder in a private GitHub repo → Render dashboard → **New → Blueprint** → pick the repo. `render.yaml` creates the app and a paid Postgres database with backups (roughly $15–30 a month in total — check Render's current pricing). Render asks for the values below; the first admin is created automatically on first start from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Then continue at step 3.

Other hosts:
1. **Host** the app on any Node host: Railway, Fly.io or your own server (the Dockerfile works anywhere).
2. **Database**: use managed Postgres (Neon, Supabase, AWS RDS…) with **daily backups turned on**. Set `DATABASE_URL` and `DATABASE_SSL=true`.
3. **File storage**: create a **private** bucket on Cloudflare R2 (cheapest) or AWS S3. Set `STORAGE_DRIVER=s3` and the `S3_*` variables. Add a CORS rule on the bucket allowing `PUT` and `GET` from your app's URL. Don't use local disk in production, because most hosts wipe it on every deploy.
4. Set `NODE_ENV=production`, `APP_URL=https://fleet.yourcompany.com` and `ADMIN_EMAIL`/`ADMIN_PASSWORD`, then deploy. On first start the server creates the admin and the standard PM schedules and checklists. Sign in and change the password.
5. **Email** (optional but recommended): create a Resend account, verify your domain, and set `RESEND_API_KEY` and `EMAIL_FROM`.
6. **Samsara**:
   - Samsara → Settings → API Tokens → create a token with **read** access to Vehicles, Trailers, Drivers, Vehicle Statistics, Safety Events & Scores, DVIRs/Defects, and Hours of Service. Set `SAMSARA_API_TOKEN`.
   - Samsara → Settings → Webhooks → add `https://<your app>/api/integrations/samsara/webhook`, then copy its secret into `SAMSARA_WEBHOOK_SECRET`. Attach this webhook to the Samsara alerts you care about (harsh events, speeding, engine faults, geofence, HOS, unsafe DVIR).
   - In the app: Settings → Samsara → **Sync now**. Check the sync status there.
7. **Move your data in**: Settings → Import data. Ready-made CSV templates are in `docs/import-templates/`. Fill them in Excel, save as CSV, and always run **Test import** first.
8. Add real users (Settings → Users). Drivers sign in with their phone number and a 6-digit PIN.
9. **Train**: print the one-page guides in `docs/guides/` (driver, mechanic, dispatcher/yard, manager).
10. **Pilot** with 2–3 drivers, one mechanic and one dispatcher for 1–2 weeks, then roll out to everyone.

GitHub runs the tests on every change automatically (`.github/workflows/ci.yml`).

---

## Developer notes

```
apps/api   Node 22 + TypeScript (run with tsx). Small built-in router, no framework.
  src/db/migrations/*.sql   schema (plain SQL, applied in order by `npm run migrate` / on server start)
  src/services/             business rules: check-out guard, odometer guard, defect → OOS, work orders, PM due calc
  src/routes/               REST API (permission check on every route)
  src/integrations/samsara.ts
  src/jobs/scheduler.ts     PM recalc, reminders, daily digest, Samsara polling (Postgres advisory locks)
  test/api.test.ts          37 end-to-end tests (needs a throw-away TEST_DATABASE_URL)
apps/web   React 19 + Vite + Tailwind 4, installable PWA with offline queue
```

- `npm test` runs the API test suite against `TEST_DATABASE_URL`. **That database is wiped** at the start of every run.
- Schema changes: add a new file `src/db/migrations/002_xxx.sql`. Never edit a migration that has already run in production.
- Money is stored as integer cents, timestamps as UTC, and dates as `YYYY-MM-DD`. The display time zone is `COMPANY_TIMEZONE`.
- Samsara signature check: `X-Samsara-Signature = "v1=" + HMAC-SHA256(base64decode(secret), "v1:" + X-Samsara-Timestamp + ":" + raw body)`. After setting up the webhook, send a test event from Samsara and confirm it appears under Alerts.
