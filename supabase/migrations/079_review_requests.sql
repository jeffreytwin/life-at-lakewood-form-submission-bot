-- (Applied to production 2026-12-04 via MCP.)
-- 079: review requests move into the Hub (Jeff, 2026-12-04).
--
-- Asking a client for a Google review used to be spread over a Salesforce
-- homepage prompt and ActiveCampaign, with the review link per location
-- buried in both. Now Salesforce tells the Hub which closings are coming
-- (the upcoming-closings webhook, at least daily), the Hub texts the agent
-- a Yes link and a No link three days before closing asking whether the client had a
-- 5-star experience, and on a yes it has Zapier tick the Salesforce
-- checkboxes ActiveCampaign waits for, then the day after closing texts the
-- agent a message to copy and paste to the client. A "no" is only kept here.

-- Each location's Google review link. A location with none is skipped and
-- flagged on the Reviews page rather than sent another location's link.
ALTER TABLE locations ADD COLUMN IF NOT EXISTS review_link text;

UPDATE locations SET review_link = 'https://g.page/r/CRTw0_fakvjWEB0/review'
  WHERE slug = 'lakewood' AND review_link IS NULL;
UPDATE locations SET review_link = 'https://g.page/r/CavDJ-MQeVrZEBM/review'
  WHERE slug = 'wellen-park' AND review_link IS NULL;
UPDATE locations SET review_link = 'https://g.page/r/CSNYXbLVasjpEBM/review'
  WHERE slug = 'parrish' AND review_link IS NULL;

-- Off until the frontlines team turns it on from the Reviews page; the three
-- texts the agent gets after closing can be reworded there (NULL = default).
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS reviews_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS review_instructions_text text;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS review_client_text text;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS review_phone_text text;

CREATE TABLE IF NOT EXISTS review_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salesforce_opportunity_id text NOT NULL UNIQUE,
  salesforce_contact_id text,
  client_first_name text,
  client_last_name text,
  -- Texted to the agent after closing in case they don't have it.
  client_phone text,
  closing_date date NOT NULL,
  lead_source text,
  location_id uuid REFERENCES locations(id) ON DELETE SET NULL,
  salesforce_owner_id text,
  salesforce_owner_name text,
  agent_id uuid REFERENCES agents(id) ON DELETE SET NULL,
  -- The secret in the agent's Yes and No links.
  token text NOT NULL UNIQUE,
  -- When Salesforce last reported this closing. A closing that stops being
  -- reported (cancelled, pushed far out) is left alone.
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  asked_at timestamptz,
  reminded_at timestamptz,
  answer text CHECK (answer IN ('yes', 'no')),
  answered_at timestamptz,
  -- When Zapier accepted the yes (the Salesforce checkboxes).
  salesforce_synced_at timestamptz,
  salesforce_sync_error text,
  -- When the agent was texted the message to copy and paste to the client.
  request_sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS review_requests_closing ON review_requests (closing_date DESC);

ALTER TABLE review_requests ENABLE ROW LEVEL SECURITY;
