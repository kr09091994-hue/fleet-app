-- Fleet App — initial schema
-- Conventions: UUID ids, audit columns on every business table, soft delete via deleted_at,
-- money in integer cents, timestamps in UTC (timestamptz).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ───────────── People & access ─────────────
CREATE TABLE terminals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  address text,
  timezone text NOT NULL DEFAULT 'America/Chicago',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text,
  phone text,
  password_hash text,
  pin_hash text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  notification_prefs jsonb NOT NULL DEFAULT '{"email":true,"inapp":true}',
  terminal_id uuid REFERENCES terminals(id),
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX users_phone_uq ON users (phone) WHERE phone IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('driver','yard','dispatcher','mechanic','manager','admin')),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ip text, user_agent text,
  revoked_at timestamptz
);

CREATE TABLE drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  name text NOT NULL,
  phone text,
  employee_id text,
  cdl_number text, cdl_state text, cdl_class text, endorsements text,
  cdl_expiry date, medical_expiry date, hire_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','terminated')),
  samsara_driver_id text UNIQUE,
  terminal_id uuid REFERENCES terminals(id),
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE UNIQUE INDEX drivers_user_uq ON drivers (user_id) WHERE user_id IS NOT NULL AND deleted_at IS NULL;

-- ───────────── Equipment ─────────────
CREATE TABLE equipment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_number text NOT NULL,
  type text NOT NULL CHECK (type IN ('tractor','straight_truck','trailer','reefer','other')),
  trailer_subtype text,
  year int, make text, model text,
  vin text,
  plate text, plate_state text,
  ownership text NOT NULL DEFAULT 'owned' CHECK (ownership IN ('owned','leased','owner_operator')),
  terminal_id uuid REFERENCES terminals(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','in_shop','oos','inactive','sold')),
  in_service_date date, out_of_service_date date,
  current_odometer int, current_engine_hours numeric(10,1), odometer_updated_at timestamptz,
  fuel_pct int, def_pct int, last_lat double precision, last_lng double precision, last_location text, location_updated_at timestamptz,
  samsara_vehicle_id text UNIQUE, samsara_asset_id text UNIQUE,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE UNIQUE INDEX equipment_unit_uq ON equipment (lower(unit_number)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX equipment_vin_uq ON equipment (upper(vin)) WHERE vin IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE odometer_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  reading int NOT NULL,
  source text NOT NULL CHECK (source IN ('samsara','checkin','manual','invoice','inspection','work_order','import')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid
);
CREATE INDEX odometer_eq_idx ON odometer_readings (equipment_id, recorded_at DESC);

CREATE TABLE vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text, email text, address text, notes text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE UNIQUE INDEX vendors_name_uq ON vendors (lower(name)) WHERE deleted_at IS NULL;

-- ───────────── Files ─────────────
CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','uploaded')),
  linked_type text, linked_id uuid,
  uploaded_by uuid, uploaded_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz, deleted_by uuid
);
CREATE INDEX files_linked_idx ON files (linked_type, linked_id);

-- ───────────── Work orders, defects, downtime ─────────────
CREATE SEQUENCE work_order_seq START 1001;

CREATE TABLE work_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wo_number int NOT NULL UNIQUE DEFAULT nextval('work_order_seq'),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('defect','pm','fault_code','manual','alert')),
  category text NOT NULL DEFAULT 'other',
  description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','waiting_parts','completed','cancelled')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent','high','normal','low')),
  assigned_to uuid REFERENCES users(id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  odometer int, engine_hours numeric(10,1),
  labor_hours numeric(6,2) NOT NULL DEFAULT 0,
  labor_rate_cents int NOT NULL DEFAULT 0,
  parts_cost_cents int NOT NULL DEFAULT 0,
  total_cost_cents int NOT NULL DEFAULT 0,
  invoice_id uuid,
  warranty boolean NOT NULL DEFAULT false,
  resolution text,
  signed_by uuid REFERENCES users(id), signed_at timestamptz, signature_file_id uuid REFERENCES files(id),
  locked_at timestamptz,
  client_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE INDEX wo_eq_idx ON work_orders (equipment_id, opened_at DESC);
CREATE INDEX wo_status_idx ON work_orders (status) WHERE deleted_at IS NULL;

CREATE TABLE work_order_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders(id),
  part_number text, description text NOT NULL,
  qty numeric(10,2) NOT NULL DEFAULT 1,
  unit_cost_cents int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);

CREATE TABLE defects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  source text NOT NULL CHECK (source IN ('checkout','checkin','yard','inspection','samsara_dvir','fault_code','manual','alert')),
  source_id uuid,
  category text NOT NULL DEFAULT 'other',
  description text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('critical','major','minor')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','in_repair','repaired','closed','no_repair_needed')),
  reported_by uuid REFERENCES users(id),
  reported_at timestamptz NOT NULL DEFAULT now(),
  assigned_to uuid REFERENCES users(id),
  work_order_id uuid REFERENCES work_orders(id),
  repaired_by uuid REFERENCES users(id), repaired_at timestamptz, repair_notes text,
  closed_by uuid REFERENCES users(id), closed_at timestamptz, close_reason text,
  samsara_defect_id text UNIQUE,
  client_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE INDEX defects_eq_idx ON defects (equipment_id, status);

CREATE TABLE downtime_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  status text NOT NULL CHECK (status IN ('in_shop','oos')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  reason text,
  work_order_id uuid REFERENCES work_orders(id),
  defect_id uuid REFERENCES defects(id),
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid
);
CREATE INDEX downtime_open_idx ON downtime_periods (equipment_id) WHERE ended_at IS NULL;

-- ───────────── Check in / out ─────────────
CREATE TABLE check_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  trailer_id uuid REFERENCES equipment(id),
  driver_id uuid NOT NULL REFERENCES drivers(id),
  type text NOT NULL CHECK (type IN ('out','in')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  odometer int,
  odometer_source text CHECK (odometer_source IN ('samsara','driver','samsara_corrected')),
  fuel_pct int, def_pct int,
  lat double precision, lng double precision,
  checklist jsonb NOT NULL DEFAULT '[]',
  notes text,
  linked_check_out_id uuid REFERENCES check_events(id),
  flagged_reasons jsonb NOT NULL DEFAULT '[]',
  client_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE INDEX check_events_eq_idx ON check_events (equipment_id, occurred_at DESC);
CREATE INDEX check_events_driver_idx ON check_events (driver_id, occurred_at DESC);
-- one open check-out per unit (an "out" with no matching "in")
CREATE TABLE open_trips (
  equipment_id uuid PRIMARY KEY REFERENCES equipment(id),
  check_out_id uuid NOT NULL UNIQUE REFERENCES check_events(id),
  driver_id uuid NOT NULL REFERENCES drivers(id),
  trailer_id uuid REFERENCES equipment(id),
  out_at timestamptz NOT NULL
);

-- ───────────── PM & inspections ─────────────
CREATE TABLE checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'pm' CHECK (kind IN ('pm','pretrip','posttrip','yard')),
  equipment_type text,
  version int NOT NULL DEFAULT 1,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);

CREATE TABLE checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES checklist_templates(id),
  section text NOT NULL DEFAULT 'General',
  label text NOT NULL,
  is_dot_item boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE pm_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  equipment_type text NOT NULL,
  interval_miles int, interval_days int, interval_engine_hours int,
  due_soon_miles int NOT NULL DEFAULT 1500,
  due_soon_days int NOT NULL DEFAULT 14,
  due_soon_hours int NOT NULL DEFAULT 50,
  checklist_template_id uuid REFERENCES checklist_templates(id),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid,
  CHECK (interval_miles IS NOT NULL OR interval_days IS NOT NULL OR interval_engine_hours IS NOT NULL)
);

CREATE TABLE equipment_pm_status (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  pm_schedule_id uuid NOT NULL REFERENCES pm_schedules(id),
  last_done_at timestamptz,
  last_done_odometer int,
  last_done_engine_hours numeric(10,1),
  next_due_date date,
  next_due_odometer int,
  next_due_engine_hours numeric(10,1),
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','due_soon','overdue','unknown')),
  last_inspection_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (equipment_id, pm_schedule_id)
);

CREATE TABLE inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  pm_schedule_id uuid REFERENCES pm_schedules(id),
  template_id uuid NOT NULL REFERENCES checklist_templates(id),
  template_version int NOT NULL,
  inspector_id uuid NOT NULL REFERENCES users(id),
  performed_at timestamptz NOT NULL DEFAULT now(),
  odometer int, engine_hours numeric(10,1),
  result text CHECK (result IN ('pass','fail')),
  notes text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','signed')),
  signature_name text,
  signature_file_id uuid REFERENCES files(id),
  signed_at timestamptz,
  locked_at timestamptz,
  work_order_id uuid REFERENCES work_orders(id),
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE INDEX inspections_eq_idx ON inspections (equipment_id, performed_at DESC);

CREATE TABLE inspection_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inspection_id uuid NOT NULL REFERENCES inspections(id),
  checklist_item_id uuid NOT NULL REFERENCES checklist_items(id),
  result text NOT NULL CHECK (result IN ('pass','fail','na')),
  note text,
  photo_ids uuid[] NOT NULL DEFAULT '{}',
  defect_id uuid REFERENCES defects(id),
  UNIQUE (inspection_id, checklist_item_id)
);

-- ───────────── Yard ─────────────
CREATE TABLE yard_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  terminal_id uuid REFERENCES terminals(id),
  performed_by uuid NOT NULL REFERENCES users(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  lat double precision, lng double precision,
  notes text,
  summary jsonb NOT NULL DEFAULT '{}',
  client_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);

CREATE TABLE yard_check_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  yard_check_id uuid NOT NULL REFERENCES yard_checks(id),
  equipment_id uuid REFERENCES equipment(id),
  unit_number_raw text,
  presence text NOT NULL CHECK (presence IN ('present','missing','unexpected')),
  spot text,
  condition text CHECK (condition IN ('good','damage','needs_attention')),
  tires_ok boolean,
  loaded boolean, seal_number text, doors_closed boolean,
  reefer_running boolean, reefer_temp numeric(5,1), reefer_fuel_pct int,
  notes text,
  photo_ids uuid[] NOT NULL DEFAULT '{}',
  defect_id uuid REFERENCES defects(id)
);

-- ───────────── Invoices ─────────────
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES vendors(id),
  invoice_number text NOT NULL,
  invoice_date date NOT NULL,
  equipment_id uuid REFERENCES equipment(id),
  odometer int,
  work_description text,
  parts_cents int NOT NULL DEFAULT 0,
  labor_cents int NOT NULL DEFAULT 0,
  tax_cents int NOT NULL DEFAULT 0,
  other_cents int NOT NULL DEFAULT 0,
  total_cents int NOT NULL,
  due_date date,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected','paid')),
  submitted_by uuid REFERENCES users(id),
  approved_by uuid REFERENCES users(id), approved_at timestamptz,
  rejected_by uuid REFERENCES users(id), rejected_at timestamptz, rejected_reason text,
  paid_by uuid REFERENCES users(id), paid_at timestamptz, payment_ref text,
  warranty_claim boolean NOT NULL DEFAULT false,
  work_order_id uuid REFERENCES work_orders(id),
  duplicate_override_reason text,
  exported_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE INDEX invoices_status_idx ON invoices (status) WHERE deleted_at IS NULL;
CREATE INDEX invoices_dupe_idx ON invoices (vendor_id, lower(invoice_number));
ALTER TABLE work_orders ADD CONSTRAINT wo_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id);

-- ───────────── Samsara ─────────────
CREATE TABLE samsara_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  samsara_event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  category text NOT NULL DEFAULT 'safety' CHECK (category IN ('safety','fault','geofence','hos','dvir','fuel','device','other')),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('high','medium','low')),
  driver_id uuid REFERENCES drivers(id),
  equipment_id uuid REFERENCES equipment(id),
  occurred_at timestamptz NOT NULL,
  lat double precision, lng double precision, address text,
  description text,
  video_url text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewed','actioned','dismissed')),
  reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz,
  action text CHECK (action IN ('coaching','work_order','dismissed','none')),
  action_note text,
  work_order_id uuid REFERENCES work_orders(id),
  defect_id uuid REFERENCES defects(id),
  raw jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX samsara_events_status_idx ON samsara_events (status, occurred_at DESC);

CREATE TABLE samsara_sync_state (
  resource text PRIMARY KEY,
  cursor text,
  last_success_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  consecutive_failures int NOT NULL DEFAULT 0
);

-- ───────────── Documents & notifications ─────────────
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type text NOT NULL CHECK (owner_type IN ('equipment','driver','company')),
  owner_id uuid,
  doc_type text NOT NULL,
  number text,
  issued_at date,
  expires_at date,
  file_id uuid REFERENCES files(id),
  reminder_days int[] NOT NULL DEFAULT '{60,30,7}',
  notes text,
  last_reminder_sent_for int,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz, deleted_by uuid
);
CREATE INDEX documents_owner_idx ON documents (owner_type, owner_id);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  dedupe_key text,
  emailed_at timestamptz,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX notifications_dedupe_uq ON notifications (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);

-- ───────────── Audit ─────────────
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  table_name text NOT NULL,
  record_id uuid,
  action text NOT NULL,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  ip text,
  reason text,
  before jsonb,
  after jsonb
);
CREATE INDEX audit_record_idx ON audit_log (table_name, record_id, changed_at DESC);
CREATE INDEX audit_user_idx ON audit_log (changed_by, changed_at DESC);
-- audit log is append-only
CREATE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- ───────────── Job locks ─────────────
CREATE TABLE job_runs (
  name text PRIMARY KEY,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_error text
);

-- ───────────── No hard deletes on business records ─────────────
-- Records are archived with deleted_at instead. This trigger blocks DELETE at the database level.
CREATE FUNCTION block_hard_delete() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'Hard delete is not allowed on %. Use soft delete (deleted_at).', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['terminals','users','drivers','equipment','odometer_readings','vendors','files','work_orders',
    'work_order_parts','defects','downtime_periods','check_events','checklist_templates','checklist_items','pm_schedules',
    'inspections','inspection_results','yard_checks','yard_check_entries','invoices','samsara_events','documents']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION block_hard_delete()', t || '_no_delete', t);
  END LOOP;
END $$;
