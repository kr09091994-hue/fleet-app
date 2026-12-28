-- A private link to one document (MVR / PSP from the Telegram docs bot): the ✅ button in the group opens it without a login.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS share_token text;
CREATE UNIQUE INDEX IF NOT EXISTS documents_share_token_uq ON documents (share_token) WHERE share_token IS NOT NULL;
