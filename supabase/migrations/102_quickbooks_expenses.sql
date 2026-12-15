-- 102: War Room expenses from QuickBooks (Jeff, 2026-12-15). QuickBooks'
-- Profit and Loss, by month, becomes the source for all expenses: a Zap
-- sends it to POST /api/webhooks/war-room/expenses, where each account is
-- sorted into a category (src/lib/war-room/parse-quickbooks-pnl.ts).
--
-- Two things the table didn't allow:
-- - Charitable contributions get their own category. "Gifts" is closing
--   gifts, which is a different thing.
-- - A month's amount can be below zero: QuickBooks shows a refund or a
--   corrected entry as a negative (vehicle insurance, utilities in 2026).
--
-- (Applied to production 2026-12-15 via MCP.)

ALTER TABLE wr_expenses DROP CONSTRAINT IF EXISTS wr_expenses_category_check;
ALTER TABLE wr_expenses ADD CONSTRAINT wr_expenses_category_check CHECK (category IN (
  'marketing', 'software', 'contractors', 'payroll', 'travel', 'gifts', 'charity', 'auto', 'recruitment', 'misc'
));

ALTER TABLE wr_expenses DROP CONSTRAINT IF EXISTS wr_expenses_amount_check;
