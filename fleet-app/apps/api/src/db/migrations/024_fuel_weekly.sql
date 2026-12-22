-- Weekly fuel per truck: gallons from Samsara (Fuel & Energy report), an optional typed-in number, and the diesel price per week.
CREATE TABLE IF NOT EXISTS fuel_weekly (
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  week_start date NOT NULL,
  samsara_gallons numeric(10,1),
  samsara_miles integer,
  idle_hours numeric(8,1),
  engine_hours numeric(8,1),
  manual_gallons numeric(10,1),
  manual_by uuid REFERENCES users(id),
  manual_at timestamptz,
  fetched_at timestamptz,
  PRIMARY KEY (equipment_id, week_start)
);
CREATE TABLE IF NOT EXISTS fuel_prices (
  week_start date PRIMARY KEY,
  price numeric(8,3) NOT NULL CHECK (price > 0 AND price < 50),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fuel_fetch_log (
  week_start date PRIMARY KEY,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  vehicles integer,
  error text
);
