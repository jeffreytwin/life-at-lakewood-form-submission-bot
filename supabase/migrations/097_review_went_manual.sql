-- 097: "Go manual" on an unanswered 5-star question (Jeff, 2026-12-04).
--
-- An agent who is handling a client's review outside the texts shouldn't be
-- asked again and again. The Reviews page's "Go manual" button sets this,
-- and while it is set the closing gets no more follow-ups, automatic or by
-- hand. Clearing it ("Resume follow-ups") picks the routine back up. The
-- agent's Yes and No links keep working either way.
ALTER TABLE review_requests ADD COLUMN IF NOT EXISTS went_manual_at timestamptz;
