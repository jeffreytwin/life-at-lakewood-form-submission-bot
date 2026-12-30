-- (The section came off the War Room the same day, Jeff, 2026-12-29: nothing
-- reads or writes these tables any more. They are left as they were.)
--
-- 120: AI Recommendations in the War Room (Jeff, 2026-12-29): once a week,
-- and whenever someone presses the button, Claude reads the War Room's
-- numbers with the form submissions' and the emails', and writes a handful
-- of insights with something to do about each. Leadership keeps the ones
-- worth holding on to and removes the ones that aren't.
--
-- wr_recommendation_runs has a row for each time it ran, or tried to;
-- wr_recommendations the insights each run wrote. An insight is 'open'
-- until someone keeps or removes it, or until the next run's take its
-- place ('retired'). A kept one stays through every run. A removed one is
-- not deleted: it can be put back, and the next run is told of it so the
-- same point doesn't return.
--
-- Row level security with no policy, as the War Room's other tables: only
-- the hub's server can read them.
--
-- (Applied to production 2026-12-29 via MCP.)

CREATE TABLE IF NOT EXISTS wr_recommendation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The Monday job, or someone pressing the button
  trigger TEXT NOT NULL CHECK (trigger IN ('weekly', 'manual')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  -- What the commander opens with
  briefing TEXT,
  -- Why there was nothing to show, in words fit for the page
  error TEXT,
  model TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_wr_recommendation_runs_started ON wr_recommendation_runs (started_at DESC);

-- One at a time: a second press, or the Monday job during one, is refused.
CREATE UNIQUE INDEX IF NOT EXISTS idx_wr_recommendation_runs_one_running
  ON wr_recommendation_runs (status) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS wr_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES wr_recommendation_runs(id) ON DELETE CASCADE,
  -- The order the run gave them in, most important first
  position INTEGER NOT NULL,
  area TEXT NOT NULL,
  impact TEXT NOT NULL CHECK (impact IN ('high', 'medium', 'low')),
  headline TEXT NOT NULL,
  -- What the numbers say
  insight TEXT NOT NULL,
  -- What to do about it
  orders TEXT NOT NULL,
  -- What it is worth, or how to tell it worked
  payoff TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'kept', 'removed', 'retired')),
  status_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wr_recommendations_status ON wr_recommendations (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wr_recommendations_run ON wr_recommendations (run_id);

ALTER TABLE wr_recommendation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE wr_recommendations ENABLE ROW LEVEL SECURITY;
