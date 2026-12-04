-- Revert 010. FAILS (on SET NOT NULL) while any project-less close-out exists, on
-- purpose: such a row is a PM's unapproved close-out for a project that is not in
-- Atlas, and deleting it silently would lose it. Approve/attach or delete them by
-- hand first:  SELECT token, proposed, started_by FROM upload_requests WHERE project_id IS NULL;
--
-- Deploy code without 010 first: lib/db.ts would otherwise re-apply it lazily.
BEGIN;

DROP INDEX IF EXISTS idx_upload_requests_started_by;
ALTER TABLE upload_requests DROP CONSTRAINT IF EXISTS upload_requests_project_or_org_chk;
ALTER TABLE upload_requests ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS submitted_by;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS started_by;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS proposed;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS org;

COMMIT;
