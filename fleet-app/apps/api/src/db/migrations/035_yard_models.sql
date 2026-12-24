-- 3D models for the yard map made with Meshy (dry van trailer, reefer trailer, ...).
-- status: pending → preview → refine → ready  (or failed). trk = the model in the app's own small format.
CREATE TABLE IF NOT EXISTS yard_models (
  kind            text PRIMARY KEY,
  prompt          text NOT NULL,
  status          text NOT NULL DEFAULT 'pending',
  preview_task_id text,
  refine_task_id  text,
  progress        int NOT NULL DEFAULT 0,
  error           text,
  thumbnail_url   text,
  credits         int NOT NULL DEFAULT 0,
  flip            boolean NOT NULL DEFAULT false,
  trk             bytea,
  trk_bytes       int,
  version         int NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
