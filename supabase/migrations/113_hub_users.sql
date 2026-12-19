-- 113: A login of one's own for the Hub (Jeff, 2026-12-19). Until now the
-- team shared one login, kept in the server's settings (LOGIN_USERNAME and
-- LOGIN_PASSWORD); that one still works, and is the only one that can add
-- or remove people. Each row here is one more person who can sign in, with
-- their email and a password they choose themselves.
--
-- No password is ever stored or sent: password_hash is a salted scrypt
-- hash, and a new person gets a one-time link to a page where they set
-- their own (setup_token_hash is the SHA-256 of the link's token, so the
-- link can't be rebuilt from this table).
--
-- (Applied to production 2026-12-19 via MCP.)

CREATE TABLE IF NOT EXISTS hub_users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  -- What they sign in with, in lower case
  email TEXT NOT NULL CHECK (email = lower(btrim(email)) AND email <> ''),
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  -- Null until they have set a password: no sign-in until then
  password_hash TEXT,
  -- The one-time set-password link, while one is out
  setup_token_hash TEXT,
  setup_expires_at TIMESTAMPTZ,
  -- False: access removed. The row is kept so it can be given back.
  is_active BOOLEAN NOT NULL DEFAULT true,
  -- A session signed before this moment no longer counts: moved forward
  -- when the password is set anew or access is removed.
  sessions_valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Wrong passwords in a row, and until when sign-in is refused after too many
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hub_users_email ON hub_users (email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hub_users_setup_token ON hub_users (setup_token_hash) WHERE setup_token_hash IS NOT NULL;

-- Read and written only by the server, with the service role.
ALTER TABLE hub_users ENABLE ROW LEVEL SECURITY;
