-- 096: Unapproving an approved email draft puts it "on hold".
--
-- unapproved_at is set when an approved draft is taken back to 'drafted':
-- frontlines has been texted not to send it and the draft has been pulled
-- from Gmail. While it is set the sync cron leaves the draft out of Gmail.
-- The next approval pushes the draft back and clears it.

ALTER TABLE email_drafts ADD COLUMN IF NOT EXISTS unapproved_at timestamptz;
