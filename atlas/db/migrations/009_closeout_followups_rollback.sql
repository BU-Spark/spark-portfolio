-- Revert 009. Loses only bookkeeping: a link still inside its last week may get a
-- second reminder, and dismissed Ready-to-publish prompts come back. No project or
-- PM data lives in these columns.
--
-- Deploy code without 009 first: lib/db.ts re-adds the columns lazily.
BEGIN;

ALTER TABLE upload_requests DROP COLUMN IF EXISTS publish_dismissed_at;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS reminded_at;

COMMIT;
