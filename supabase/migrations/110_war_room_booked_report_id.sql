-- 110: The War Room's Refresh button (Jeff, 2026-12-18). The hub asks the
-- report relay Zap for the Salesforce report "Booked Commission This Year -
-- Owner" by its id, which it keeps here from the report itself each time
-- one comes through (POST /api/webhooks/war-room/booked-revenue). Null
-- until the first send after this migration.
--
-- (Applied to production 2026-12-18 via MCP.)

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS wr_booked_report_id TEXT;
