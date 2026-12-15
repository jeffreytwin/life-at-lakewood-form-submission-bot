-- 107: Two more expense lines on the War Room (Jeff, 2026-12-15).
-- - Meals: food while working or travelling is its own line, not Travel.
--   QuickBooks' Meals account goes here, and so do restaurants filed under
--   Advertising & Marketing.
-- - Real estate services: what a brokerage's listing service charges.
--
-- (Applied to production 2026-12-15 via MCP.)

ALTER TABLE wr_expenses DROP CONSTRAINT IF EXISTS wr_expenses_category_check;
ALTER TABLE wr_expenses ADD CONSTRAINT wr_expenses_category_check CHECK (category IN (
  'marketing', 'software', 'contractors', 'payroll', 'travel', 'meals', 'gifts', 'charity', 'auto', 'recruitment',
  'real_estate', 'misc'
));
