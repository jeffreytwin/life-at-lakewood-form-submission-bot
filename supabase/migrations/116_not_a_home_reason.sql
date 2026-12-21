-- ============================================================
-- 116: no_bedrooms becomes not_a_home (Jeff, 2026-12-21)
--
-- Migration 115's no_bedrooms rule took out studios along with the boat
-- racks, and Jeff asked the same day for a rule that keeps them. The rule
-- now goes by what the listing is (classify.ts, notAHome): a boat rack or
-- a garage condo by its sub type, or anything else whose bedroom count the
-- MLS leaves blank. A studio, which the MLS files as 0, is shown.
--
-- The reason code is renamed to say what the rule now means. no_bedrooms
-- stays allowed so the code that was live for the hour between the two
-- could still write it; nothing writes it after this.
--
-- Applied to production through the Supabase MCP on 2026-12-21, before the
-- code that writes not_a_home was deployed.
-- ============================================================
ALTER TABLE ls_site_listings DROP CONSTRAINT IF EXISTS ls_site_listings_reason_code_check;
ALTER TABLE ls_site_listings ADD CONSTRAINT ls_site_listings_reason_code_check CHECK (reason_code IS NULL OR reason_code IN (
  'status_change', 'property_type', 'no_village', 'city_change',
  'mls_revoked', 'not_in_feed', 'new_construction',
  'fractional_ownership', 'not_a_home', 'no_bedrooms', 'garage_count',
  'manual_refresh'
));
