-- Repair price check: every invoice line (part / labor / fee) with a category, and market price ranges to compare with.
CREATE TABLE IF NOT EXISTS invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  category text NOT NULL DEFAULT 'other',
  kind text NOT NULL DEFAULT 'part' CHECK (kind IN ('part','labor','fee','other')),
  description text NOT NULL,
  qty numeric(10,2) NOT NULL DEFAULT 1,
  unit_cents int,
  amount_cents int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invoice_items_inv_idx ON invoice_items (invoice_id);
CREATE INDEX IF NOT EXISTS invoice_items_cat_idx ON invoice_items (category);

CREATE TABLE IF NOT EXISTS price_benchmarks (
  category text PRIMARY KEY,
  label text NOT NULL,
  unit text NOT NULL,
  low_cents int NOT NULL,
  high_cents int NOT NULL,
  source text,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO price_benchmarks (category, label, unit, low_cents, high_cents, source) VALUES
  ('labor_shop',    'Shop labor',              'per hour',   12000, 16500, 'Fullbay 2026: median shop rate $149/h'),
  ('labor_road',    'Road service labor',      'per hour',   13500, 18500, 'Fullbay 2026: median mobile rate $160/h'),
  ('service_call',  'Road service call-out',   'per call',   15000, 40000, '2026 roadside guides: $150–$400 call-out'),
  ('oil_change',    'Oil change / PM service', 'per service',25000, 50000, '2026 guides: $250–$500 at a shop'),
  ('tire_steer',    'Steer tire',              'per tire',   38000, 65000, 'Market ~$420/tire (2026), steer runs higher'),
  ('tire_drive',    'Drive tire',              'per tire',   33000, 60000, 'Market ~$420/tire (2026)'),
  ('tire_trailer',  'Trailer tire',            'per tire',   25000, 45000, 'Estimate — change to your own'),
  ('tire',          'Tire (position unknown)', 'per tire',   30000, 65000, 'Market ~$420/tire (2026)'),
  ('tire_repair',   'Tire repair / mount',     'per tire',    4000, 12000, 'Estimate — change to your own'),
  ('battery',       'Battery',                 'per battery',15000, 30000, 'Estimate — change to your own'),
  ('alignment',     'Alignment',               'per job',    15000, 35000, 'Estimate — change to your own'),
  ('brake_chamber', 'Brake chamber',           'per part',    5000, 15000, 'Estimate — change to your own'),
  ('air_bag',       'Air bag (suspension)',    'per part',    8000, 25000, 'Estimate — change to your own'),
  ('dpf_clean',     'DPF cleaning',            'per job',    45000, 100000,'Estimate — change to your own'),
  ('tow',           'Tow',                     'per tow',    60000, 250000,'Estimate — local heavy tow; recovery costs more')
ON CONFLICT (category) DO NOTHING;
