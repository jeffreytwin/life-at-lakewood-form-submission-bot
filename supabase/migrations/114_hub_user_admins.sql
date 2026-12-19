-- 114: Admins among the people with a Hub login of their own (Jeff,
-- 2026-12-19). Until now only the shared owner login could open Hub Access
-- to add people, remove them or send a new set-password link. An admin can
-- too, so that access to the Hub does not hang on one person.
--
-- False for everyone to begin with: who is an admin is set on the page.
--
-- (Applied to production 2026-12-19 via MCP.)

ALTER TABLE hub_users
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false;
