-- (Applied to production 2026-12-04 via MCP.)
-- 082: owners whose closings are never asked about (Jeff, 2026-12-04).
--
-- The commission schedule carries everyone's closings, including Jeff's own
-- and his mother's, who are not agents to be texted. A closing whose owner
-- is not an agent in the Hub is flagged on the Reviews page so a missing
-- agent gets noticed; these are the names to leave out quietly instead.
-- Kept on the Reviews page.
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS review_skip_owners text[] NOT NULL DEFAULT '{}';

UPDATE system_settings SET review_skip_owners = ARRAY['Lynn Brown', 'Jeff Brown']
  WHERE id = 1 AND review_skip_owners = '{}';
