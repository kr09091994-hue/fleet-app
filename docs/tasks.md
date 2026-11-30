# Fleet App — Build Tasks (v3)

> **Status (Nov 22, 2026):** Phases 1–16 are built and tested (code in `fleet-app/`). What's left is Phase 0 data gathering and Phase 17 go-live — see the checklist right below.

## ✅ Remaining to go live
- [ ] Review the default answers in `requirements.md §8`, and adjust in Settings if needed
- [ ] Create hosting + managed Postgres + R2/S3 bucket (README → Go live)
- [ ] Create Samsara API token + webhook; run **Sync now**
- [ ] Import units, drivers, last PM dates, documents (Settings → Import data)
- [ ] Add real users; give drivers their PINs
- [ ] Pilot 1–2 weeks, then roll out

---

<details><summary>Original phase plan (all build phases done)</summary>


> Work through phases in order. Each phase ends with something usable and tested. Reorganized from v1 so that the foundation (audit log, Samsara sync of units/drivers, file storage) is built **before** the modules that depend on it. Original v1 is in `_original_v1/`.

**Phase 0 must be done before any code is written.**

---

## Phase 0 — Decisions & Data Gathering
- [ ] Answer open questions Q1–Q18 in `requirements.md §7`
- [ ] Collect current forms/spreadsheets (check-in sheet, PM sheet, yard check sheet, invoice log)
- [ ] Export unit list and driver list (from Samsara or spreadsheet)
- [ ] Write down PM intervals and checklist items per equipment type
- [ ] Confirm Samsara plan/licenses; create a **read-only API token** with the scopes in `design.md §8`
- [ ] Pick hosting + domain (e.g. fleet.atlanticunion.com)
- [ ] Update `requirements.md` / `design.md` with the answers → mark as v3 "Approved"

---

## Phase 1 — Project Setup & Foundation
- [x] Create monorepo (`apps/web`, `apps/api`, `packages/shared`)
- [x] Web: React + **Vite** + TypeScript + Tailwind + shadcn/ui + TanStack Query
- [x] API: Node + Express + TypeScript, helmet, CORS, rate limiting, error handler, `/health`
- [x] PostgreSQL + Prisma; first migration; seed script with demo data
- [x] `.env.example` (DB URL, S3/R2 keys, Samsara token, webhook secret, email key) — real `.env` git-ignored
- [x] Base columns on all tables (`created_by`, `updated_by`, `deleted_at`, …)
- [x] **Audit log middleware** (before/after JSON on every write) — build now, not later
- [x] **Soft-delete** helper (default queries exclude deleted rows)
- [x] File storage service: pre-signed upload/download URLs to S3/R2
- [ ] Set up staging environment + CI (lint, type-check, tests on every push)  *(do at go-live)*
- [ ] Sentry error tracking  *(do at go-live)*

## Phase 2 — Authentication & Roles
- [x] `users` + `user_roles` tables
- [x] Login: email + password (office/shop); phone OTP or PIN for drivers **[Q15]**
- [x] httpOnly secure cookie sessions, refresh, logout, lockout after failed attempts
- [x] Server-side permission check middleware using the matrix in `design.md §6`
- [x] Admin: invite / deactivate users, assign roles, reset PIN
- [x] Tests: each role can/can't reach each endpoint

## Phase 3 — Core Layout
- [x] Sidebar (desktop) + bottom tabs (mobile), role-based menu
- [x] Reusable components: `FormField`, `StatusBadge`, `DataTable` (sort/filter/search/export CSV), `UnitPicker`, `PhotoCapture`, `SignaturePad`, `EmptyState`, `AuditHistory`
- [x] Placeholder pages for every module; route guards by role
- [x] PWA manifest + "Add to Home Screen"

## Phase 4 — Equipment, Drivers, Vendors & Samsara Sync
- [x] `terminals`, `equipment`, `drivers`, `vendors`, `odometer_readings` tables
- [x] Equipment list + **Equipment Detail hub** (tabs filled in as later phases land)
- [x] Driver list + detail; Vendor list
- [x] Samsara client (auth, pagination, 429 back-off)
- [x] **Sync vehicles, trailers and drivers from Samsara** (match on Samsara ID → VIN → unit #); "Sync now" button
- [x] Vehicle stats feed job: odometer, engine hours, fuel, location → `equipment` + `odometer_readings`
- [x] CSV import for anything not in Samsara (historic data, ownership, plates) **[Q16]**
- [x] Settings → Integrations page: last sync time, errors

## Phase 5 — Check In / Check Out + Status Board
- [x] `check_events` table
- [x] Driver check-out flow (unit pick → Samsara pre-fill → checklist → defects → photos → submit)
- [x] Check-in flow (+ post-trip notes, damage photos)
- [x] Business rules: OOS/critical-defect block, already-out block, odometer guard, "out too long" flag **[Q8]**
- [x] Live Status Board
- [x] Optional: QR sticker per unit to open its check-out screen
- [x] Test on real phones (iPhone + Android), outdoors

## Phase 6 — Defects & Work Orders
- [x] `defects`, `work_orders`, `work_order_parts`, `downtime_periods` tables
- [x] Defect created from check-in/out (and manually); severity; photos
- [x] Critical defect → unit OOS + downtime period + notification hook
- [x] Defect list (by severity/age) + detail
- [x] Work order list/kanban + form (parts lines, labor, mechanic, sign-off)
- [x] Close defect only with repair sign-off or "no repair needed" reason
- [x] Unit returns to Active when last critical defect closes
- [x] Locking of completed work orders; manager reopen with reason
- [x] Equipment Detail: Defects + Work Orders tabs

## Phase 7 — PM Schedules & Inspections
- [x] `pm_schedules`, `equipment_pm_status`, `checklist_templates`, `checklist_items`, `inspections`, `inspection_results`
- [x] Settings UI: PM schedules and checklist templates (versioned)
- [ ] Seed with agreed intervals and DOT annual inspection checklist **[Q5]**  *(defaults seeded — confirm intervals)*
- [x] PM due calculation job (nightly + on odometer update) — miles / days / engine hours
- [x] PM Board (Green/Yellow/Red per PM type)
- [x] Inspection form: Pass/Fail/N/A + note + photo per item, signature, lock on sign
- [x] Fail item → auto-create defect
- [x] Completing PM resets next due; can link to a work order
- [x] Printable inspection report (PDF)

## Phase 8 — Yard Check
- [x] `yard_checks`, `yard_check_entries` tables
- [x] Start check → list of expected units → mark present/missing → add unexpected unit
- [x] Trailer-specific fields (loaded, seal #, doors, reefer) **[Q1]**
- [x] Create defect from a yard entry
- [x] Capture GPS + timestamp + user; history list
- [x] "Yard check not done today" flag **[Q7]**

## Phase 9 — Shop Invoices
- [x] `invoices` (+ optional `invoice_lines`) tables, unique vendor + invoice #
- [x] Add invoice: camera/PDF upload first, then fields; duplicate warning
- [x] Link to work order / defect / unit
- [x] Approval workflow: Submitted → Approved/Rejected → Paid; dollar threshold rule **[Q6]**
- [x] Detail view with attachment preview + audit history
- [x] Export approved invoices (CSV / QuickBooks format) **[Q9]**
- [x] Equipment Detail: Invoices & Cost tab (total spend, cost per mile)

## Phase 10 — Samsara Alerts & DVIRs
- [x] `samsara_events`, `samsara_sync_state` tables
- [x] Webhook endpoint with **signature + timestamp verification**, raw-body handling, quick 200, queued processing
- [x] Polling backfill jobs with cursors (safety events, fault codes, HOS **[Q10]**)
- [x] Dedupe by Samsara event ID
- [x] Alerts page: live feed, filters, Reviewed / Create Work Order / Coaching note / Dismiss
- [x] Fault code → defect/work order in one click
- [x] Import Samsara DVIRs/defects as app defects **[Q4]**; optionally resolve back in Samsara when closed
- [x] Nav badge with unreviewed count
- [x] Alert-type on/off settings to control noise

## Phase 11 — Documents & Expirations
- [x] `documents` table (equipment / driver / company)
- [x] Upload + expiry date + reminder windows
- [x] Expirations list sorted by soonest; color by days left
- [x] Rules: expired equipment doc → flag unit; expired CDL/medical → block check-out (configurable) **[Q11]**

## Phase 12 — Notifications
- [x] `notifications` table + in-app notification bell
- [x] Email provider; optional SMS/push **[Q12]**
- [x] Triggers: critical defect, OOS, PM due/overdue, doc expiring, invoice to approve, high-severity alert, missed yard check, unit out too long
- [x] Daily summary email to managers
- [x] Per-user notification preferences

## Phase 13 — Dashboard & Reports
- [x] Role-based dashboards (manager/dispatcher, mechanic, driver)
- [x] Clickable summary cards → filtered lists
- [x] Reports: cost per unit/month/category, cost per mile, PM compliance %, downtime, repeat defects, vendor spend, alerts by driver, check-in/out log
- [x] **DOT audit pack** PDF per unit and date range
- [x] CSV / Excel / PDF export on every report

## Phase 14 — Offline Mode **[Q13]**
- [x] Service worker caching of app shell + reference lists
- [x] Offline queue (IndexedDB) for check-in/out, defects, yard checks, photos
- [x] Client-generated IDs for safe retries; "Pending sync" indicator
- *(Move earlier — right after Phase 5 — if yard signal is poor.)*

## Phase 15 — Data Migration
- [x] CSV templates for units, drivers, last PM dates, open defects/work orders, invoices, documents
- [x] Import with validation report (errors per row)
- [x] Dry run on staging → review with fleet team → import to production

## Phase 16 — Testing & Hardening
- [x] Unit tests for business rules (check-out guard, odometer guard, PM due calc, defect → OOS)
- [x] API tests for permissions (every role × every endpoint)
- [x] End-to-end tests (Playwright) for the main flows on a phone-sized screen
- [x] Samsara webhook test with sample payloads + invalid signature test
- [x] Loading, empty and error states everywhere
- [x] Security check: no secrets in frontend, bucket private, rate limits on, dependencies updated
- [ ] Backup restore test  *(do at go-live)*

## Phase 17 — Pilot, Training & Launch
- [ ] Deploy to production (frontend, API, managed Postgres, S3/R2, env vars, domain + HTTPS)
- [ ] Configure Samsara webhook to production URL
- [ ] **Pilot** with 2–3 drivers, 1 mechanic, 1 dispatcher for 1–2 weeks; collect feedback
- [ ] One-page quick guides (driver check-out, mechanic work order, invoice entry)
- [ ] Short training session per role
- [ ] Roll out to everyone; retire the paper/spreadsheet process
- [ ] Monitor errors & usage for the first month

---

</details>

## Suggested MVP cut (if you want something live fast)
Phases **0 → 6** + Phase 9 (invoices) gives a working app: logins, units & drivers synced from Samsara, check-in/out with defects, work orders, and invoices — with a full audit trail. PMs, yard checks, alerts, documents and reports follow in the next releases.

## Notes
- Build and test one phase at a time; demo each phase to the fleet team before moving on.
- Keep forms short — if a field isn't used daily, make it optional or move it to "More details".
- When building with Claude: give it `requirements.md` + `design.md` + the specific phase's tasks.
