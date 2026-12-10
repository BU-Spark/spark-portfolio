-- Revert 015. Deploy code without 015 first: lib/db.ts would otherwise re-add the
-- column lazily. Loses the "what an accept wrote" record. 'dismissed' rows go back
-- to 'rejected', which is how older code stored a dismiss. 'withdrawn' rows are left
-- as they are: older code ignores any status but 'pending', and rewriting them to
-- 'pending' would put suggestions their authors took back in front of reviewers.
BEGIN;

UPDATE project_suggestions SET status = 'rejected' WHERE status = 'dismissed';
ALTER TABLE project_suggestions DROP COLUMN IF EXISTS applied;

COMMIT;
