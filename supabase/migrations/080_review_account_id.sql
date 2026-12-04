-- (Applied to production 2026-12-04 via MCP.)
-- 080: the review checkboxes live on the Salesforce Account (Jeff, 2026-12-04).
--
-- Ask_for_Review__c and Asked_About_Review__c are fields of the Account an
-- opportunity belongs to; Salesforce's own flows copy them down to the
-- Contact for ActiveCampaign. So the closings report carries the Account's
-- id, and it is what the Hub hands Zapier with an agent's answer.
ALTER TABLE review_requests ADD COLUMN IF NOT EXISTS salesforce_account_id text;
