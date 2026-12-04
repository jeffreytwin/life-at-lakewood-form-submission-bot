-- (Applied to production 2026-12-04 via MCP.)
-- 081: follow-ups on an unanswered 5-star question (Jeff, 2026-12-04).
--
-- An agent who hasn't answered is texted again, once a day and up to three
-- times, and the frontlines team can send one more by hand from the Reviews
-- page whenever they like. Every one of them is a row here, so the page can
-- show how many it took and who needs chasing. The one automatic follow-up
-- a day is held to by the index, which also keeps two overlapping runs from
-- both sending. (review_requests.reminded_at, the single reminder this
-- replaces, is no longer written.)
CREATE TABLE IF NOT EXISTS review_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_request_id uuid NOT NULL REFERENCES review_requests(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('auto', 'manual')),
  -- The Eastern date it went out on.
  sent_on date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS review_followups_request ON review_followups (review_request_id, sent_at);
CREATE UNIQUE INDEX IF NOT EXISTS review_followups_one_auto_a_day
  ON review_followups (review_request_id, sent_on) WHERE kind = 'auto';

ALTER TABLE review_followups ENABLE ROW LEVEL SECURITY;
