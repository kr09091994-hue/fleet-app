-- Fleet assistant role + temporary passwords that must be changed at first sign-in.
ALTER TABLE user_roles DROP CONSTRAINT IF EXISTS user_roles_role_check;
ALTER TABLE user_roles ADD CONSTRAINT user_roles_role_check
  CHECK (role IN ('driver','yard','fleet_assistant','dispatcher','mechanic','manager','admin'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

-- Shop tracking: where a unit is while In shop / OOS, when it should be ready, and a log of updates.
ALTER TABLE downtime_periods
  ADD COLUMN IF NOT EXISTS shop_type text CHECK (shop_type IN ('own_shop','outside_shop','dealer','mobile','roadside','body_shop','tire_shop','other')),
  ADD COLUMN IF NOT EXISTS vendor_id uuid REFERENCES vendors(id),
  ADD COLUMN IF NOT EXISTS shop_name text,
  ADD COLUMN IF NOT EXISTS shop_address text,
  ADD COLUMN IF NOT EXISTS shop_phone text,
  ADD COLUMN IF NOT EXISTS shop_contact text,
  ADD COLUMN IF NOT EXISTS expected_ready date,
  ADD COLUMN IF NOT EXISTS shop_status text NOT NULL DEFAULT 'waiting_diagnosis'
    CHECK (shop_status IN ('waiting_diagnosis','diagnosing','waiting_approval','waiting_parts','in_repair','ready_for_pickup')),
  ADD COLUMN IF NOT EXISTS estimate_cents int,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS eta_reminded_for date;

CREATE TABLE IF NOT EXISTS shop_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  downtime_id uuid NOT NULL REFERENCES downtime_periods(id),
  note text NOT NULL,
  shop_status text,
  expected_ready date,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS shop_updates_dt_idx ON shop_updates (downtime_id, created_at DESC);

-- Email invitations: one-time link to set a password (valid 7 days).
CREATE TABLE IF NOT EXISTS user_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS user_invites_user_idx ON user_invites (user_id);
