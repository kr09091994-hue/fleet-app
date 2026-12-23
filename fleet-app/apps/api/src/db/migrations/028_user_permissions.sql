-- Per-person access, set by the app's controller: for each section of the app, no access / view only / can edit.
-- No row for a section = the person's role decides.
CREATE TABLE IF NOT EXISTS user_permissions (
  user_id uuid NOT NULL REFERENCES users(id),
  section text NOT NULL,
  level text NOT NULL CHECK (level IN ('none', 'view', 'edit')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  PRIMARY KEY (user_id, section)
);
