-- Driver documents bot: licenses, MVR, PSP and medical cards posted in a Telegram group are read by AI and filed on the driver.
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS dob date;
CREATE TABLE IF NOT EXISTS tg_doc_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id bigint NOT NULL,
  message_id bigint NOT NULL,
  tg_file_id text NOT NULL,
  mime text,
  filename text,
  caption text,
  from_name text,
  status text NOT NULL DEFAULT 'new',   -- new | done | unmatched | skipped | failed
  kind text,                            -- license | mvr | psp | medical | other
  extracted jsonb,
  driver_id uuid REFERENCES drivers(id),
  document_id uuid,
  file_id uuid,
  reply_message_id bigint,
  error text,
  tries int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS tg_doc_inbox_reply_idx ON tg_doc_inbox (chat_id, reply_message_id);
