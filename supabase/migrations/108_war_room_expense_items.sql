-- 108: The individual QuickBooks entries behind each War Room expense line
-- (Jeff, 2026-12-15), so a line can be opened to see what is in it. Written
-- by the same pull that brings the expenses
-- (POST /api/webhooks/war-room/expenses): a pull replaces every entry of
-- the months it covers. `line` is an expense category, or one of the
-- set-aside kinds (distributions, taxes, charity).
--
-- (Applied to production 2026-12-15 via MCP.)

CREATE TABLE IF NOT EXISTS wr_expense_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- "2026-03"
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  date DATE NOT NULL,
  line TEXT NOT NULL,
  payee TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  account TEXT NOT NULL DEFAULT '',
  -- Dollars; below zero for a refund or a credit
  amount NUMERIC NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wr_expense_items_month_line ON wr_expense_items (month, line);

ALTER TABLE wr_expense_items ENABLE ROW LEVEL SECURITY;
