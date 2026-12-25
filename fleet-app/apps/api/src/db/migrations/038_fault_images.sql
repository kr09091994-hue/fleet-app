-- Realistic AI photos for the fault-code explainer (made with Meshy text-to-image):
-- "<part>:where" = where the part is on a Cascadia, "<part>:what" = close-up of the problem.
CREATE TABLE IF NOT EXISTS fault_images (
  key        text PRIMARY KEY,
  prompt     text NOT NULL,
  status     text NOT NULL DEFAULT 'pending',   -- pending → working → ready | failed
  task_id    text,
  error      text,
  image      bytea,
  mime       text,
  bytes      int,
  credits    int NOT NULL DEFAULT 0,
  version    int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
