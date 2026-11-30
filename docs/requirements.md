# Fleet App — Requirements (v2)

> **Status:** v3 — BUILT with the default answers in §8 below. Earlier: draft v2 — reviewed and expanded. Items marked **[Q#]** depend on an open question at the bottom of this file. Items marked **[NEW]** were added in this review. Original v1 is in `_original_v1/`.

## 1. Overview

A web-based (mobile-first) fleet management app for Atlantic Union's trucking operation. It replaces manual paper/spreadsheet processes so that **every truck, trailer, driver, inspection, repair, invoice and alert is recorded, assigned to someone, and impossible to overlook.**

### Goals (how we'll know it works)
1. **Nothing slips through** — every PM, expiring document, open defect and unreviewed alert is visible on the dashboard and pushes a notification before it becomes a problem.
2. **No double entry** — trucks, drivers, odometers, fuel, DVIRs and fault codes come from Samsara automatically wherever possible; people only type what Samsara can't know.
3. **Full traceability** — every record shows who created it, who changed it, when, and what changed (audit trail). Nothing is ever hard-deleted.
4. **DOT-audit ready** — inspection, repair and maintenance records can be pulled per unit and exported in minutes.
5. **Fast for drivers** — a driver can complete a check-out on a phone in under 60 seconds.

---

## 2. Users & Roles

| Role | Main tasks | Access |
|------|-----------|--------|
| **Driver** | Check in/out, report defects, upload photos | Own records only; read-only view of assigned truck status |
| **Yard / Shop Staff** [NEW] | Yard checks, trailer moves | Yard check, equipment status |
| **Dispatcher** | Monitor who's out, review Samsara alerts, assign equipment | View all operations; review alerts; no cost data **[Q6]** |
| **Mechanic** | Work orders, PM inspections, resolve defects, log parts/labor | Maintenance, inspections, defects; enter invoices |
| **Fleet Manager** | Approve invoices, manage schedules, reports | Full access except user/system admin |
| **Admin / Owner** [NEW] | Users, roles, settings, integrations | Everything |

- One person can hold more than one role (e.g. a dispatcher who also does yard checks).
- A full **permission matrix** lives in `design.md §6`.

---

## 3. Core Data (foundation for everything)

### 3.1 Equipment (trucks **and trailers**) [NEW] **[Q1]**
- Equipment types: Tractor, Straight Truck, Trailer (dry van / reefer / flatbed), Reefer Unit, Other.
- Fields: unit #, type, year/make/model, VIN, plate + state, owner (company / leased / owner-operator) **[Q3]**, terminal/location **[Q2]**, in-service date, status.
- **Statuses:** Active · In Shop · **Out of Service (OOS)** · Inactive · Sold. An OOS unit **cannot be checked out**.
- Odometer and engine hours auto-sync from Samsara; manual override allowed with reason (logged).
- Synced from Samsara vehicle list (no manual re-entry); app-only fields added on top.

### 3.2 People
- **Users** (anyone who logs in) are separate from **Drivers** (a driver profile is an extension of a user).
- Driver fields: name, phone, employee ID, CDL #, CDL state, CDL class/endorsements, CDL expiry, medical card expiry, hire date, status, Samsara driver ID.
- Synced from Samsara driver list where possible.

### 3.3 Truck Detail Page (the "one place" for each unit) [NEW]
One screen per unit showing: current status & location, current driver, odometer, open defects, open work orders, PM status, document expirations, check-in/out history, inspections, repairs, invoices & total cost, Samsara alerts.

---

## 4. Modules

### 4.1 Check In / Check Out
- Driver is identified by their login (no picking their name from a list); selects/scans truck # (and trailer #, if any) **[Q1]**.
- Odometer, fuel %, DEF % and location **auto-filled from Samsara**; driver confirms or corrects (corrections flagged).
- **Pre-trip (check-out):** quick checklist + "Any defects?" Yes/No. If yes → describe, pick severity, add photos.
- **Post-trip (check-in):** same checklist + post-trip notes + photos of any new damage.
- **Rules:**
  - Cannot check out a unit that is OOS or has an unresolved **critical** defect.
  - Cannot check out a unit already checked out by someone else.
  - Odometer cannot be lower than the last reading; large jumps (> configurable miles) are flagged.
  - A unit checked out for more than X hours without check-in raises a flag **[Q8]**.
- **Live status board:** every unit — In Yard / Out (driver, since when) / In Shop / OOS.
- **DVIR note:** if drivers already do pre/post-trip DVIRs in the **Samsara Driver app**, the app imports those instead of making drivers do it twice **[Q4]**.

### 4.2 Defects & Repair Workflow [NEW — critical]
The missing link between "driver reported a problem" and "it got fixed".
- A defect can come from: check-in/out, yard check, PM inspection, Samsara DVIR, Samsara fault code, or manual entry.
- Severity: **Critical (OOS)** · Major (fix before next trip / within 24h) · Minor (fix at next PM).
- Critical defects automatically set the unit to **Out of Service** and notify the shop + manager.
- Defect lifecycle: Open → Assigned → In Repair → Repaired (mechanic signs) → Verified/Closed.
- Each defect links to the work order that fixed it.
- No defect can be "closed" without a mechanic sign-off or a documented "No repair needed" reason (FMCSA §396.11 requires a certification of repair or that repair was unnecessary).

### 4.3 Work Orders & Maintenance Records (expanded)
- Every repair is a **Work Order** (internal shop) or links to an **Outside Shop Invoice**.
- Fields: unit, opened date, opened by, source (defect / PM / fault code / other), category (engine, brakes, tires, electrical, body, reefer, PM, DOT, etc.), description, assigned mechanic, status, odometer, engine hours, labor hours, parts used (part #, description, qty, cost), total cost, completed date, linked invoice, warranty flag.
- **Statuses:** Open · In Progress · Waiting on Parts · Completed · Cancelled.
- Tracks **downtime** (time unit was OOS / In Shop).
- Filter by unit, date range, category, status, mechanic.
- Full history on the Truck Detail page.

### 4.4 PM Schedules & Inspections
- **PM schedules per equipment type** (configurable), e.g.:
  - PM-A (oil & lube) every 15,000 mi or 90 days
  - PM-B (major service) every 45,000 mi or 180 days
  - **DOT Annual Inspection** every 12 months (FMCSA §396.17) — for trucks **and** trailers
  - Reefer unit service by engine hours
  - *(Exact intervals to be confirmed — **[Q5]**)*
- Due logic: whichever comes first — miles, days, or engine hours. Uses live Samsara odometer.
- Status colors: **Green** OK · **Yellow** due soon (within X mi / X days, configurable) · **Red** overdue.
- Inspection form: checklist template per PM type and equipment type; each item **Pass / Fail / N/A** + note + optional photo. Any "Fail" auto-creates a defect.
- Mechanic signs digitally; name, date, odometer captured automatically.
- Completing a PM resets the next-due date/mileage.
- Printable/exportable DOT annual inspection report per unit.

### 4.5 Yard Check
- Started from a list of units **expected on-site** (anything not checked out); staff tick each one.
- Per unit: location/spot or row, present/missing, condition, visible damage (photo), tire condition, **trailer-specific** fields: loaded/empty, seal #, doors open/closed, reefer running/temp/fuel **[Q1]**.
- **Missing units** (expected but not found) and **unknown units** (found but not expected) are flagged.
- Any damage found → create a defect from the same screen.
- Timestamp, GPS location and name of checker recorded automatically.
- Schedule: daily / per shift **[Q7]**; dashboard shows "Yard check not done today" if missed.

### 4.6 Shop Invoices (outside vendors)
- Upload photo/PDF (phone camera supported) and enter fields: vendor (pick from vendor list), invoice #, invoice date, unit, odometer, work performed, parts total, labor total, tax, total, payment terms/due date.
- **Duplicate check:** warn if same vendor + invoice # already exists.
- Link to the work order/defect it fixes.
- **Approval workflow:** Submitted → Approved / Rejected (with reason) → Paid (date, check/ref #). **[Q6]**
  - Optional rule: invoices over $X require manager approval **[Q6]**.
- Warranty flag; mark items to claim against warranty.
- Export approved invoices for accounting (CSV / QuickBooks) **[Q9]**.
- Filter by unit, vendor, date, status, amount.

### 4.7 Samsara Alerts & Events
- Pull from Samsara (webhooks first, polling as a safety net).
- Types: speeding, harsh braking/accel/turn, collision, distracted driving (camera), engine fault codes, geofence entry/exit, HOS violations, low fuel, DVIR submitted with defects, unit offline.
- Each alert: type, severity, driver, unit, time, location (map link), video link if available.
- Alert workflow: **New → Reviewed → Action taken** (coaching, work order created, dismissed with reason). Reviewer and time recorded.
- **Engine fault codes** can create a defect/work order in one click.
- Unreviewed count badge in navigation; high-severity alerts send a notification.
- Configurable which alert types are imported (to avoid noise) **[Q10]**.

### 4.8 Documents & Expirations [NEW — critical for "avoid overlook"]
Track any dated document so nothing expires unnoticed:
- **Equipment:** registration/plates, IRP cab card, IFTA decal, insurance card, annual DOT inspection, permits, lease agreement.
- **Drivers:** CDL, DOT medical card, (optional) MVR review, drug & alcohol clearinghouse query **[Q11]**.
- Upload a copy, enter expiry date, set reminder windows (e.g. 60 / 30 / 7 days).
- Expired equipment documents → unit flagged; expired CDL/medical → driver blocked from check-out (configurable).

### 4.9 Notifications [NEW]
- Channels: in-app, email, SMS (optional, small cost), push (PWA) **[Q12]**.
- Triggers: critical defect, unit OOS, PM due soon/overdue, document expiring/expired, invoice awaiting approval, high-severity Samsara alert, yard check missed, unit out too long.
- **Daily summary email** to managers (what's overdue, open, expiring).
- Each user can choose which notifications they receive.

### 4.10 Reports [NEW]
- Maintenance cost per unit / per month / per category; **cost per mile**.
- PM compliance % (on-time vs. overdue).
- Downtime per unit.
- Defects by unit & category (repeat problems).
- Vendor spend.
- Alerts by driver / type (safety coaching).
- Check-in/out log by driver/unit.
- **DOT audit pack:** all inspections, repairs and DVIRs for one unit over a date range (PDF).
- Every list and report exports to **CSV / Excel / PDF**.

### 4.11 Dashboard
Role-based home screen:
- Cards: Units Out · In Shop / OOS · PM Due / Overdue · Open Defects · Unreviewed Alerts · Invoices to Approve · Documents Expiring (30 days).
- Every card is clickable → filtered list.
- Today's check-in/out activity, latest alerts, yard check status.
- Driver dashboard is simpler: my truck, check out/in button, report a problem.

### 4.12 Admin & Settings
- Users & roles, invite/deactivate users.
- Equipment, drivers, vendors, terminals.
- PM schedules and inspection checklist templates.
- Notification rules and thresholds.
- Samsara connection status (last sync time, errors).

---

## 5. General / Non-Functional Requirements

### Usability
- Mobile-first, large tap targets; works on phones and a shared yard tablet.
- **Works with weak/no signal** in the yard — forms save offline and submit when back online (PWA) **[Q13]**.
- Photo capture from phone camera, compressed automatically.
- Search and filters on every list; English UI **[Q14: other languages?]**.

### Data integrity & audit
- **Audit trail on every record:** created by/at, updated by/at, and a change history (old value → new value).
- **Soft delete only** — "deleted" records are archived, restorable by Admin, and still appear in the audit log.
- Signed inspections and closed work orders are **locked**; changes require a manager "reopen" with a reason.
- All times stored in UTC, displayed in the company's local time zone (America/Chicago) **[Q2]**.

### Record retention (FMCSA minimums — the app keeps everything, but these must never be purged)
- Maintenance/inspection/repair records: while unit is in service + 6 months after it leaves (§396.3).
- Driver vehicle inspection reports (DVIRs): at least 3 months (§396.11).
- Annual inspection reports: 14 months (§396.21).
- *(We plan to keep everything indefinitely; listed here so retention is never configured shorter.)*

### Security
- Each user has their own login; drivers can use phone number + one-time code or a PIN (no complex passwords) **[Q15]**.
- Passwords hashed; sessions expire; account lockout after repeated failures.
- HTTPS everywhere; uploaded files private (time-limited links).
- Samsara API key and secrets stored only in server environment variables.
- Automated **daily database backups**, retained 30+ days, with a tested restore.

### Performance & reliability
- Pages load in < 2 seconds on 4G.
- Samsara alerts appear within 2 minutes of occurring.
- If Samsara is unreachable, the app still works; a banner shows "Samsara last synced at …".

### Data migration [NEW]
- Import existing data from current spreadsheets/paper (units, drivers, last PM dates, open repairs, invoices) via CSV templates **[Q16]**.

---

## 6. Out of Scope (for now)
- Payroll / HR management
- Route planning, dispatch optimization, load management
- Customer-facing portal
- Fuel card integration (manual entry only)
- IFTA mileage/tax reporting
- Parts inventory management (parts are recorded per repair, but stock levels are not tracked) **[Q17]**
- Tire-by-position lifecycle tracking (phase 2 candidate)
- Native iOS/Android apps (PWA "add to home screen" instead)

---

## 7. Open Questions (please answer before build)

| # | Question | Why it matters |
|---|----------|----------------|
| Q1 | Do you need to track **trailers** (and reefer units) as well as trucks? Roughly how many of each? | Changes data model, yard check and PM schedules |
| Q2 | How many **terminals/yards**? All in one time zone? | Multi-location filtering, permissions |
| Q3 | Any **owner-operators or leased** units? Do you maintain those or only record them? | Who pays, which records you keep |
| Q4 | Do drivers already do **DVIRs in the Samsara Driver app**? | If yes, we import them and keep check-in/out short |
| Q5 | What are your **PM intervals** today (miles/days/hours per service type)? | Configure due logic |
| Q6 | Who **approves invoices**? Any dollar threshold? Should dispatchers see costs? | Approval workflow & permissions |
| Q7 | How often is the **yard check** done (per shift, daily, weekly)? Who does it? | Scheduling & reminders |
| Q8 | How long can a unit be out before it's "too long" (multi-day trips)? | Flag rules |
| Q9 | What **accounting software** do you use (QuickBooks Online/Desktop, other)? | Invoice export format |
| Q10 | Which **Samsara plan/features** do you have (cameras/safety, maintenance, HOS)? Which alert types matter most? | Which APIs are available; avoiding alert noise |
| Q11 | Should driver compliance (CDL, medical card, MVR, clearinghouse) be in this app, or handled elsewhere? | Scope of Documents module |
| Q12 | Notifications: email only, or also **SMS/push**? Who gets what? | Cost & setup |
| Q13 | Is cell signal poor in your yard/shop? | Whether offline mode is phase 1 |
| Q14 | Do any drivers/staff need **Spanish** (or another language)? | Translations |
| Q15 | Do all drivers have **their own smartphone** and email? Or is there a shared tablet? | Login method |
| Q16 | What do you use today (Excel, paper, another system)? Can you share samples? | Data import & form design |
| Q17 | Do you keep a **parts inventory** in your own shop? | Whether inventory is in scope |
| Q18 | Rough user count (drivers + office + shop)? Budget for hosting (~$25–100/mo)? | Hosting plan |

---

## 8. Answers used for the build (defaults — change any time)

The open questions above were not answered before building, so these defaults were used. Each one can be changed in **Settings** without code changes unless noted.

| # | Default used | Where to change |
|---|---|---|
| Q1 | Trucks **and** trailers/reefers tracked (types: tractor, straight truck, trailer, reefer, other) | Equipment |
| Q2 | One terminal ("Main Yard"), time zone America/Chicago; more terminals can be added | Settings → Terminals; `COMPANY_TIMEZONE` |
| Q3 | Ownership field (owned / leased / owner-operator) recorded; all units maintained the same way | Equipment |
| Q4 | Both: drivers can check in/out in this app, **and** Samsara DVIR defects are imported automatically | Settings → Rules (Samsara types) |
| Q5 | PM-A 15,000 mi / 90 days; PM-B 45,000 mi / 180 days; DOT annual 365 days (all types); Trailer PM 180 days; Reefer service 1,500 engine hours | Settings → PM schedules |
| Q6 | Manager approves every invoice (auto-approve threshold = $0); dispatchers do **not** see costs | Settings → Rules; permission matrix |
| Q7 | Daily yard check, reminder if not done by 10:00 | Settings → Rules |
| Q8 | "Out too long" = 96 hours | Settings → Rules |
| Q9 | CSV export (QuickBooks bill-import / Excel compatible) | — |
| Q10 | Import safety, engine fault, HOS, DVIR and geofence events; high-severity ones notify dispatch | Settings → Rules |
| Q11 | CDL and medical card tracked; expired = **blocked from check-out**; other driver docs via Documents | Settings → Rules |
| Q12 | In-app + email (Resend). SMS not included | `RESEND_API_KEY` |
| Q13 | Offline queue included for check-in/out, defect reports, yard checks | — |
| Q14 | English only | — |
| Q15 | **Decided Nov 29: drivers do not use the app.** Office/yard staff record check-in/out for drivers; driver records come from Samsara (for history, alerts, CDL/medical). Office staff sign in with email + password. Driver phone+PIN sign-in can be switched on later | Settings → Rules |
| Q16 | CSV import for units, drivers, PM history, documents | Settings → Import data |
| Q17 | No parts inventory (parts recorded per work order) | — |
| Q18 | Single small server + managed Postgres + R2/S3 (~$25–50/month) | README → Go live |
