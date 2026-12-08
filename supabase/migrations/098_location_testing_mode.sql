-- 098: Testing mode for a location (Jeff, 2026-12-08).
--
-- Trying out a site's forms end to end used to mean pausing routing for every
-- location or warning the agents first. With testing mode on, a location's
-- form submissions are still saved, with the status "test", but nothing is
-- routed and nobody is texted: not an agent, not an existing owner, not
-- frontlines. Other locations carry on as usual. The switch is on the
-- Locations page.
-- (Applied to production 2026-12-08 via MCP.)
ALTER TABLE locations
  ADD COLUMN IF NOT EXISTS testing_mode boolean NOT NULL DEFAULT false;

-- "test" joins the statuses a lead can have. It is not one of the active
-- statuses (pending, routing), so the one-active-lead-per-Salesforce-record
-- index leaves test leads alone and the same person can be submitted again
-- and again while testing.
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_routing_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_routing_status_check
  CHECK (routing_status IN (
    'pending', 'routing', 'accepted', 'owned_by_other',
    'failed', 'manual', 'bad_data', 'test'
  ));
