-- ============================================================
-- 115: three more reasons a site does not show a listing (Jeff, 2026-12-21)
--
-- Strange MLS data was reaching the sites, Life At Sarasota first:
--
--   fractional_ownership  a share of a home, not the home: six listings at
--                         The Residences on Siesta Key Beach, $20,000 to
--                         $80,000 for a sixteenth or an eighth (RESO
--                         Ownership = 'Fractional').
--   no_bedrooms           a Residential listing with no bedroom: boat racks
--                         ("Dock-Rackominium") and garage condos, which the
--                         MLS leaves blank, and studios, which it files as
--                         0. Land is not judged by this.
--   garage_count          a garage count the home could not hold: 33 spaces
--                         for a 1,284 sq ft condo at 770 Palm Avenue. Twelve
--                         at a 7,003 sq ft house is real and stays.
--
-- The rules are in src/lib/listings/classify.ts; this only lets
-- ls_site_listings carry the three reason codes.
--
-- Applied to production through the Supabase MCP on 2026-12-21, before the
-- code that writes them was deployed.
-- ============================================================
ALTER TABLE ls_site_listings DROP CONSTRAINT IF EXISTS ls_site_listings_reason_code_check;
ALTER TABLE ls_site_listings ADD CONSTRAINT ls_site_listings_reason_code_check CHECK (reason_code IS NULL OR reason_code IN (
  'status_change', 'property_type', 'no_village', 'city_change',
  'mls_revoked', 'not_in_feed', 'new_construction',
  'fractional_ownership', 'no_bedrooms', 'garage_count',
  'manual_refresh'
));
