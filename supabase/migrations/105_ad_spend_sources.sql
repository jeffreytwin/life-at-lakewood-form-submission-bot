-- 105: Ad spend from Meta and Microsoft beside Google's (Jeff, 2026-12-15).
-- The War Room's Sites band shows what each site spends on ads across all
-- three platforms, so wr_ad_spend takes two more sources. The account is
-- still the site's name ("Life At Lakewood"), which is how a row is matched
-- to its site.
--
-- (Applied to production 2026-12-15 via MCP.)

ALTER TABLE wr_ad_spend DROP CONSTRAINT IF EXISTS wr_ad_spend_source_check;
ALTER TABLE wr_ad_spend ADD CONSTRAINT wr_ad_spend_source_check
  CHECK (source IN ('google_ads', 'meta_ads', 'microsoft_ads'));
