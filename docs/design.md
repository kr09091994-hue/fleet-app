# Fleet App — Design (v2)

> **v3 — as built.** See §12 for where the build differs from the plan below. Companion to `requirements.md`. **[Q#]** = depends on an open question there. Original v1 is in `_original_v1/`.

## 1. Tech Stack

| Layer | Choice | Reason / change from v1 |
|-------|--------|-------------------------|
| Frontend | **React + Vite + TypeScript + Tailwind CSS** | v1 said "Create React App" — CRA is deprecated; Vite is the current standard. TypeScript catches bugs across a large data model. |
| UI kit | shadcn/ui (Radix) + TanStack Table + React Hook Form + Zod | Accessible components, fast forms with shared validation |
| Data fetching | TanStack Query | Caching, auto-refresh, offline retry |
| Mobile | **PWA** (installable, offline form queue, camera) | Drivers use phones; no app-store needed |
| Backend | Node.js + Express + TypeScript | Same as v1 |
| ORM / migrations | **Prisma** (or Drizzle) | Versioned schema migrations — never hand-edit prod DB |
| Database | PostgreSQL (managed: Supabase / Neon / Railway / RDS) | Same as v1; managed = automatic backups |
| Background jobs | **pg-boss** (Postgres-backed queue) + cron | Samsara sync, PM due calc, reminders, daily email — no extra Redis needed |
| File storage | **S3-compatible (AWS S3 or Cloudflare R2)**, private bucket | v1 allowed "local disk" — most hosts wipe local disk on redeploy, so invoices would be lost. Removed. |
| Auth | Email+password (managers/office), phone OTP or PIN (drivers) **[Q15]**; session in **httpOnly secure cookie** with short-lived access + refresh token | v1 "JWT tokens" stored in browser storage are vulnerable to XSS theft |
| Email / SMS | Resend or SendGrid (email), Twilio (SMS, optional) **[Q12]** | Notifications |
| PDF generation | Server-side (e.g. Playwright/Puppeteer or pdf-lib) | DOT audit pack, inspection reports |
| Monitoring | Sentry (errors) + uptime ping | Know when something breaks before users do |
| Samsara | Samsara REST API (current version at api.samsara.com) + **Webhooks 2.0** | v1 referenced "Fleet API v1" endpoints which are legacy — see §8 |

---

## 2. Repository Structure

```
/fleet-app
  /apps
    /web                    # React PWA
      /src
        /pages
          Dashboard.tsx
          CheckInOut.tsx
          StatusBoard.tsx
          Equipment/  (List, Detail)
          Drivers/    (List, Detail)
          Defects/    (List, Detail)
          WorkOrders/ (List, Form, Detail)
          Inspections/ (PMBoard, Form, Detail)
          YardCheck/  (Start, Form, History)
          Invoices/   (List, Form, Detail)
          Alerts.tsx
          Documents.tsx
          Reports/
          Settings/   (Users, Vendors, PMSchedules, Checklists, Notifications, Integrations)
          Login.tsx
        /components   # Navbar, BottomTabs, StatusBadge, DataTable, FormField,
                      # PhotoCapture, SignaturePad, UnitPicker, AuditHistory, EmptyState
        /lib          # api client, auth, offline queue, formatters
    /api                    # Express server
      /src
        /routes       # one file per module
        /services     # business rules (checkout rules, PM due calc, defect workflow)
        /integrations/samsara  # client, webhook handler, sync jobs
        /jobs         # scheduled jobs
        /middleware   # auth, role check, audit logger, error handler, rate limit
        /db           # prisma schema, migrations, seed
  /packages/shared          # Zod schemas & types shared by web + api
```

---

## 3. Pages & Screens

### Dashboard (role-based)
- **Manager/Dispatcher:** cards — Units Out · In Shop/OOS · PM Due/Overdue · Open Defects · Unreviewed Alerts · Invoices to Approve · Expiring Docs (30d). Every card links to a filtered list. Below: today's activity, latest alerts, yard check status ("Not done today" in red).
- **Mechanic:** my assigned work orders, open defects by severity, PMs due this week.
- **Driver:** big buttons — *Check Out* / *Check In* / *Report a Problem*; my current unit and its status.

### Check In / Check Out (driver, phone)
1. Pick or scan unit (QR sticker on each unit — optional) → app shows unit status; blocks if OOS / critical defect / already out.
2. Odometer, fuel, DEF pre-filled from Samsara (editable; edits flagged).
3. Short checklist (Pass/Fail per item) → "Any defects?" → photos.
4. Submit. Target: under 60 seconds, 4–6 taps when no defects.

### Status Board
Grid/list of every unit with live status chip (In Yard / Out — driver & duration / In Shop / OOS) and filters by type/terminal.

### Equipment Detail (hub)
Header: unit #, type, status, driver, odometer, location (map link). Tabs: **Overview · Defects · Work Orders · PM & Inspections · Check-ins · Invoices & Cost · Documents · Alerts · Audit history**.

### Defects
List by severity and age; red if critical or older than SLA. Detail: source, photos, assigned mechanic, linked work order, sign-off.

### Work Orders
Kanban or list by status (Open / In Progress / Waiting on Parts / Completed). Form: unit, source, category, description, mechanic, parts lines, labor hours, linked invoice, close with signature.

### PM Board & Inspections
- Board: each unit with colored status per PM type (Green/Yellow/Red) + "next due" (miles and date).
- Inspection form from template: item rows with Pass/Fail/N/A, note, photo. Any Fail → creates defect. Signature at bottom. Locked once signed.

### Yard Check
Start → app lists units expected on-site → tap each to mark present + condition fields (trailer fields if applicable) → "Not found" button → "Add unit not on list". Submit captures time, GPS, user.

### Shop Invoices
List with status badges (Submitted / Approved / Rejected / Paid). Form: camera/PDF upload first, then fields (vendor dropdown with "add new"). Duplicate warning. Detail: attachment preview, approval buttons, linked work order, audit history.

### Alerts
Live feed (auto-refresh 30–60s) with type icon, severity, driver, unit, time, location, video link. Actions: Mark Reviewed · Create Work Order · Add Coaching Note · Dismiss (reason). Filters: type, severity, driver, unit, date, status. Nav badge = unreviewed count.

### Documents & Expirations
Table of all dated documents sorted by soonest expiry, color by days remaining. Upload + expiry date + reminder windows.

### Reports
Pre-built reports (see requirements §4.10) with date range + filters, chart + table, export CSV/Excel/PDF.

### Settings (Admin/Manager)
Users & roles, vendors, terminals, PM schedules, checklist templates, notification rules, thresholds, Samsara connection status.

---

## 4. UI Design Principles
- **Palette:** dark navy sidebar, white content, blue accents; status colors **Green** good · **Yellow** attention · **Red** urgent · **Gray** inactive. Always pair color with a text label/icon (color-blind users, sunlight glare).
- **Typography:** Inter / system font, 16px minimum on mobile inputs (prevents iOS zoom).
- **Forms:** one column, large tap targets (≥ 44px), sensible defaults, numeric keypad for numbers, autosave drafts.
- **Tables:** sticky header, zebra striping, inline status badges; on mobile collapse to cards.
- **Empty, loading and error states** on every screen.
- Works in bright outdoor light (high contrast).

### Navigation
Desktop sidebar:
```
🏠 Dashboard
🚛 Check In / Out
📍 Status Board
🚚 Equipment
👤 Drivers
❗ Defects        [badge]
🛠 Work Orders
🔧 PM & Inspections
📋 Yard Check
🧾 Invoices       [badge]
⚠️ Alerts         [badge]
📄 Documents      [badge]
📊 Reports
⚙️ Settings
```
Mobile bottom tab bar (role-based, max 5): Driver → Home · Check In/Out · Report Problem · My History. Others → Home · Board · Defects · Alerts · More.

---

## 5. Data Model

**Conventions on every table:** `id` (UUID), `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at` (soft delete), `deleted_by`. Money stored as **integer cents**. Distances in miles (store Samsara meters raw too). Timestamps in UTC (`timestamptz`).

### Core
```
users            id, name, email, phone, pin_hash/password_hash, status, last_login_at, notification_prefs (JSON)
user_roles       user_id, role (driver|yard|dispatcher|mechanic|manager|admin)
terminals        id, name, address, timezone                                   [Q2]
drivers          id, user_id, employee_id, cdl_number, cdl_state, cdl_class, endorsements,
                 cdl_expiry, medical_expiry, hire_date, status, samsara_driver_id, terminal_id
equipment        id, unit_number (unique), type (tractor|straight_truck|trailer|reefer|other),
                 trailer_subtype, year, make, model, vin (unique), plate, plate_state,
                 ownership (owned|leased|owner_operator), terminal_id, status
                 (active|in_shop|oos|inactive|sold), in_service_date, out_of_service_date,
                 current_odometer, current_engine_hours, odometer_updated_at,
                 samsara_vehicle_id, samsara_asset_id
odometer_readings id, equipment_id, reading, source (samsara|checkin|manual|invoice), recorded_at, recorded_by
vendors          id, name, phone, email, address, notes
```

### Operations
```
check_events     id, equipment_id, trailer_id (nullable), driver_id, type (out|in), occurred_at,
                 odometer, odometer_source, fuel_pct, def_pct, lat, lng, notes, checklist (JSON),
                 linked_check_out_id (for "in" events), flagged_reasons (JSON)
defects          id, equipment_id, source (checkout|checkin|yard|inspection|samsara_dvir|fault_code|manual),
                 source_id, category, description, severity (critical|major|minor), status
                 (open|assigned|in_repair|repaired|closed|no_repair_needed), reported_by, reported_at,
                 assigned_to, work_order_id, repaired_by, repaired_at, repair_signature, closed_by,
                 closed_at, close_reason, samsara_defect_id
work_orders      id, wo_number (sequential), equipment_id, source, category, description, status
                 (open|in_progress|waiting_parts|completed|cancelled), assigned_to, opened_at,
                 completed_at, odometer, engine_hours, labor_hours, labor_cost_cents, parts_cost_cents,
                 total_cost_cents, invoice_id, warranty, signed_by, signature_url, locked_at
work_order_parts id, work_order_id, part_number, description, qty, unit_cost_cents
downtime_periods id, equipment_id, status (in_shop|oos), started_at, ended_at, reason, work_order_id
```

### PM & Inspections
```
pm_schedules         id, name (PM-A, DOT Annual…), equipment_type, interval_miles, interval_days,
                     interval_engine_hours, due_soon_miles, due_soon_days, checklist_template_id, active
equipment_pm_status  id, equipment_id, pm_schedule_id, last_done_at, last_done_odometer,
                     last_done_engine_hours, next_due_date, next_due_odometer, status (ok|due_soon|overdue)
checklist_templates  id, name, equipment_type, version, active
checklist_items      id, template_id, section, label, is_dot_item, sort_order
inspections          id, equipment_id, pm_schedule_id, template_id, template_version, inspector_id,
                     performed_at, odometer, engine_hours, result (pass|fail), notes,
                     signature_url, signed_at, locked_at, work_order_id
inspection_results   id, inspection_id, checklist_item_id, result (pass|fail|na), note, photo_ids
```
> v1 stored inspection items and yard check entries as JSON blobs. They are now **rows** so you can report "how many brake fails on unit 104 this year" and link fails to defects.

### Yard
```
yard_checks          id, terminal_id, performed_by, started_at, submitted_at, lat, lng, notes
yard_check_entries   id, yard_check_id, equipment_id (nullable if unknown unit), unit_number_raw,
                     presence (present|missing|unexpected), spot, condition (good|damage|needs_attention),
                     tire_ok, loaded (bool), seal_number, doors_closed, reefer_running, reefer_temp,
                     reefer_fuel_pct, notes, photo_ids, defect_id
```

### Invoices
```
invoices         id, vendor_id, invoice_number, invoice_date, equipment_id, odometer, work_description,
                 parts_cents, labor_cents, tax_cents, total_cents, due_date, status
                 (submitted|approved|rejected|paid), submitted_by, approved_by, approved_at,
                 rejected_reason, paid_at, payment_ref, warranty_claim, work_order_id, exported_at
                 UNIQUE (vendor_id, invoice_number)
invoice_lines    id, invoice_id, type (part|labor|fee|tax), description, qty, amount_cents   (optional)
```

### Samsara, documents, notifications, audit
```
samsara_events   id, samsara_event_id (unique — dedupe), event_type, severity, driver_id, equipment_id,
                 occurred_at, lat, lng, address, video_url, status (new|reviewed|actioned|dismissed),
                 reviewed_by, reviewed_at, action (coaching|work_order|dismissed), action_note,
                 work_order_id, raw (JSONB)
samsara_sync_state  resource (vehicle_stats|safety|dvirs|defects|…), cursor, last_success_at, last_error
documents        id, owner_type (equipment|driver|company), owner_id, doc_type, number, issued_at,
                 expires_at, file_id, reminder_days (int[]), status (valid|expiring|expired)
files            id, storage_key, filename, mime_type, size_bytes, uploaded_by, uploaded_at,
                 linked_type, linked_id
notifications    id, user_id, type, title, body, link, channel, sent_at, read_at
audit_log        id, table_name, record_id, action (create|update|soft_delete|restore|status_change|sign),
                 changed_by, changed_at, ip, before (JSONB), after (JSONB)
```

---

## 6. Permission Matrix

| Module | Driver | Yard | Dispatcher | Mechanic | Manager | Admin |
|--------|:-----:|:----:|:----------:|:--------:|:-------:|:-----:|
| Check in/out | Own | — | View all | View | View all | All |
| Status board | Own unit | View | View | View | View | View |
| Equipment & drivers | — | View | View | View | Edit | Edit |
| Report defect | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Resolve/close defect | — | — | — | ✓ | ✓ | ✓ |
| Work orders | — | — | View | Edit | Edit | Edit |
| PM inspections | — | — | View | Edit/Sign | Edit/Reopen | All |
| Yard check | — | Submit | Submit | View | View | All |
| Invoices — enter | — | — | — | ✓ | ✓ | ✓ |
| Invoices — approve/pay | — | — | — | — | ✓ | ✓ |
| Cost data | — | — | **[Q6]** | ✓ | ✓ | ✓ |
| Samsara alerts | — | — | Review | Fault codes | Review | All |
| Documents | Own | — | View | View | Edit | Edit |
| Reports | — | — | Ops only | Maint only | All | All |
| Users & settings | — | — | — | — | Partial | All |

Permissions are enforced **on the server** for every API call (hiding a button in the UI is not security).

---

## 7. Key Business Rules (implemented in `/services`)
1. **Check-out guard:** reject if unit status ∈ {oos, in_shop, sold, inactive}, has open critical defect, is already checked out, or (optional) driver CDL/medical expired.
2. **Odometer guard:** new reading ≥ last reading; jump > threshold since last reading → flag for review.
3. **Critical defect → OOS:** setting a defect to critical sets the unit OOS, opens a downtime period and notifies shop + manager. Unit returns to Active only when all critical defects are closed.
4. **PM due calc:** nightly + on every odometer update: `next_due_odometer = last_done_odometer + interval_miles`, `next_due_date = last_done_at + interval_days`; status = worst of miles/days/hours.
5. **Inspection fail → defect** automatically, linked to the inspection item.
6. **Locking:** signed inspections, completed work orders and paid invoices are read-only; Manager can reopen with a reason (audited).
7. **Duplicate invoice:** block same vendor + invoice # (allow override with reason).
8. **Audit:** middleware writes `audit_log` for every create/update/delete with before/after values.

---

## 8. Samsara Integration (corrected)

**v1 issue:** it named "Fleet API v1" and `/fleet/drivers/safety`; those are legacy endpoints. Use the current REST API at `https://api.samsara.com` with a Bearer API token, plus Webhooks 2.0.

### What we pull from Samsara (so users don't type it)
| Data | Use in app | Method |
|------|-----------|--------|
| Vehicles, trailers/assets, drivers | Seed & keep equipment/driver lists in sync (match on Samsara ID, then VIN / unit #) | Nightly sync + on-demand "Sync now" |
| Vehicle stats — odometer (OBD, fall back to GPS), engine hours, fuel %, location, **fault codes** | Auto-fill check-in/out, PM due calc, fault → defect | Vehicle stats **feed** endpoint polled every 1–5 min (cursor-based) |
| Safety events (speeding, harsh events, collisions, camera events) | Alerts feed + coaching | Webhook (alert incident) + safety events polling as backfill |
| DVIRs & defects (if drivers use Samsara Driver app) **[Q4]** | Import as defects; optionally mark resolved back in Samsara when the work order closes | DVIR / defects stream endpoints |
| HOS violations **[Q10]** | Alerts | Poll / webhook |
| Driver–vehicle assignments | Who is in which truck | Poll |

### Webhooks
- Endpoint: `POST /api/integrations/samsara/webhook`.
- **Verify every request** using the webhook secret: Samsara sends `X-Samsara-Timestamp` and `X-Samsara-Signature` headers; recompute the HMAC-SHA256 signature over the raw body per Samsara's Webhooks 2.0 reference and reject mismatches or stale timestamps. Read the raw body *before* JSON parsing.
- Respond 200 quickly; push the payload onto the job queue for processing.
- **Idempotent:** dedupe on Samsara event ID (`samsara_events.samsara_event_id` unique).

### Polling safety net
- Webhooks can be missed (downtime, deploys). A job polls feeds with stored cursors (`samsara_sync_state`) so nothing is lost.
- Respect Samsara rate limits (several endpoints are limited to ~5 requests/sec): back off on HTTP 429, paginate.
- If a sync fails 3× in a row → notify Admin; dashboard banner shows "Samsara last synced …".

### API token scopes (least privilege)
Read: Vehicles, Drivers, Vehicle Statistics, Safety Events & Scores, DVIRs/Defects, HOS, Assignments. Write only if we resolve DVIR defects back in Samsara. Token stored in server env vars only; never sent to the browser.

> **Note:** available endpoints depend on your Samsara license (e.g. camera/safety events need a safety license; fault codes need diagnostics). Confirm in **[Q10]**.

---

## 9. Files & Photos
- Upload directly from browser to S3/R2 using a short-lived **pre-signed URL**; the app stores only the key.
- Images compressed client-side (max ~1600px, JPEG) to keep uploads fast on 4G.
- Files viewed through time-limited signed URLs; bucket is never public.
- Allowed types: JPG/PNG/HEIC/PDF, max 15 MB.

## 10. Offline (PWA) **[Q13]**
- Service worker caches the app shell and the user's unit/checklist lists.
- Check-in/out, defect reports and yard checks submitted offline are queued (IndexedDB) with photos and sent when online; user sees "Pending sync (2)".
- Server accepts a client-generated UUID so retries never create duplicates.

## 11. Environments, Backups & Ops
- Environments: **local → staging → production**, each with its own DB and Samsara token (staging can use a Samsara sandbox or read-only token).
- Daily automated DB backups (managed provider) + point-in-time recovery; quarterly restore test.
- Secrets in host env vars; `.env.example` committed, real `.env` never committed.
- HTTPS only, security headers (helmet), CORS restricted to the app domain, rate limiting on login and webhook routes.
- Logs & errors to Sentry; uptime monitor on `/health`.

## 12. As-built differences (v3)

The app was built to this design with these deliberate simplifications (fewer moving parts = fewer things to break or update):

| Planned | Built | Why |
|---|---|---|
| Express | Small built-in router (`apps/api/src/lib/http.ts`) | Same features (routing, JSON, cookies, errors, security headers, rate limits) with zero framework dependencies |
| Prisma ORM | Plain SQL migrations + `pg` driver | Schema is readable SQL; DB-level safety (no-hard-delete triggers, append-only audit log) |
| pg-boss queue | In-process scheduler with Postgres advisory locks | No extra queue tables; safe if more than one server runs |
| JWT access/refresh tokens | Opaque session token in httpOnly SameSite cookie, hashed in DB | Can be revoked instantly (deactivate user, change password) |
| shadcn/ui, TanStack Query/Table, React Hook Form | Hand-built Tailwind components + small hooks | Fewer dependencies; tables collapse to cards on phones |
| Playwright/Puppeteer PDF | Printable HTML "DOT audit pack" (browser → Save as PDF) | No headless browser on the server |
| AWS SDK | Built-in S3 Signature V4 pre-signing | Works with AWS S3, Cloudflare R2, Backblaze B2 |

**Extra safety added during build:** database triggers block DELETE on all business tables; the audit log rejects UPDATE/DELETE; a critical defect found on the pre-trip records the inspection but does **not** open the trip; CSV exports neutralise spreadsheet formula injection; every write requires an app header (CSRF protection).

**Tests:** `apps/api/test/api.test.ts` — 37 end-to-end tests (auth/lockout, permissions, check-out rules, odometer guard, defect → OOS → work order → back in service, PM due logic, inspection signing, invoices, audit/no-delete, yard check, reminders, Samsara sync + webhook signature, import, reports). Browser tests were run on phone and desktop sizes for every page and role.
