-- ============================================================
-- 093: Life At Sarasota onboarding (the site row)
--
-- The fifth listings site. Jeff, 2026-11-30: lifeatsarasota.com stays on
-- Wix and is onboarded the way Parrish and Wellen Park were. Its Wix site
-- is a duplicate of Life At Parrish made that day, so every per-site value
-- below is Parrish's, and the reasons are Parrish's:
--
--   target / live / neighborhoods collections   HousesforSale2 /
--       HousesforSale / HousesforSale-DynamicPages. The copy carries the
--       same collection ids as its original (docs/WIX_COLLECTIONS.md).
--       Shadow mode writes to HousesforSale2 and can never point at the
--       live collection (ls_sites_target_matches_mode).
--   property_types        Residential alone (migration 047).
--   show_new_construction false. The rule is a fact about the site, not
--       the listing (migration 061): a site with its own new-build section
--       would show a builder's home twice. Parrish has that section and so
--       does its copy. Worth knowing before the first shadow run: 92 of
--       the 250 Active Sarasota listings the 12 neighborhoods match today
--       are flagged new construction (Skye Ranch 54 of 83, Grand Park 20
--       of 30), so this one switch decides more than a third of the
--       site's inventory. It is one UPDATE to flip.
--   price_sort_style      shorthand: "$600s", "3M+" (migration 050), what
--       the copied page code filters on.
--   record_style          standard, and field_map empty (migrations 062,
--       063): only Life At Lakewood's older collection needs either.
--
-- THE MARKET. Sarasota and Nokomis, spelled as the MLS City field spells
-- them (the comparison is case-insensitive anyway: classify.ts). Sarasota
-- is already a market city of Life At Lakewood (migration 057), so its
-- Active listings are in ls_listings today and cost nothing more. Nokomis
-- is new to the engine: Talon Preserve, on Palmer Ranch, has a Nokomis
-- address, and no site pulled Nokomis before this one. As with every site
-- the city is only the first gate; a listing still has to match one of the
-- site's neighborhood terms (migration 094) to reach it. Expect ls_listings
-- to grow by Nokomis's Active listings once the site is switched on and
-- discovery has run.
--
-- THE ROW LANDS INACTIVE AND IN SHADOW MODE, and must stay that way until
-- Jeff switches it on. On 2026-11-30 the Wix site is unpublished, on the
-- free plan, and STILL HOLDS PARRISH'S CONTENT: its listings, floor plans,
-- neighborhoods and media folders. Nothing in the engine reads or writes an
-- inactive site: every run takes its sites from loadActiveSites
-- (src/lib/listings/db.ts), which filters on active. Before it is switched
-- on:
--   1. Parrish's content has to be cleared from the Wix copy, HousesforSale2
--      included (the engine's stale-row sweep only ever acts on rows it
--      does not own in the target collection, and only when asked);
--   2. the Media Manager folder below has to exist. On 2026-11-30 it does
--      NOT: no SarasotaListingPhotos folder has been created. A named
--      folder that does not resolve holds every photo import for the site
--      with a folder_missing error rather than scattering photos outside
--      it (migration 046);
--   3. the neighborhoods have to be seeded (migration 094), and their Wix
--      item ids filled in once the site's own neighborhood items exist;
--   4. the Palmer Ranch term list has to be completed and Talon Preserve's
--      term tested, which needs Nokomis pulled first (migration 094).
--
-- wix_site_id is the id Jeff gave on 2026-11-30 (the UUID in the site's
-- dashboard URL). It has not been verified against the Wix API from this
-- migration's session, which made no call to Wix or to production.
--
-- NOT applied anywhere by the change that added it. Jeff applies it.
-- ============================================================

INSERT INTO ls_sites (
  name, domain, wix_site_id,
  target_collection_id, live_collection_id, villages_collection_id,
  market_cities, property_types, show_new_construction,
  write_mode, price_sort_style, record_style, field_map,
  active, media_folder_name
)
VALUES (
  'Life At Sarasota', 'lifeatsarasota.com', '10c25891-bfdc-4f8e-9fb3-33ae860eaccc',
  'HousesforSale2', 'HousesforSale', 'HousesforSale-DynamicPages',
  ARRAY['Sarasota', 'Nokomis'], ARRAY['Residential'], false,
  'shadow', 'shorthand', 'standard', '{}'::jsonb,
  false, 'SarasotaListingPhotos'
)
ON CONFLICT (domain) DO NOTHING;
