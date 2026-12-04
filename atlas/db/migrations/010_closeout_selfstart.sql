-- PM-started close-outs (/closeout). A signed-in @bu.edu PM can start a close-out
-- themselves, including for a project that is not in Atlas yet. Such a request has
-- NO project until its program lead approves it (which creates the project) or
-- attaches it to an existing one.
--
--   project_id    now NULLABLE (FK + ON DELETE CASCADE kept). NULL only for a
--                 close-out, and then the request must carry its org — enforced by
--                 upload_requests_project_or_org_chk, so a screenshot link (and the
--                 screenshot queue) can never see a NULL project.
--   org           the team a project-less request belongs to (server config, never
--                 the request). Scopes it for admins the way owner_org does.
--   proposed      { title, pdUrl } typed on /closeout, for a project-less request.
--   started_by    session email of the PM who started it on /closeout.
--   submitted_by  session email at submit time, when the submitter was signed in.
--
-- All nullable, no defaults: metadata-only, no table rewrite. DROP NOT NULL and the
-- CHECK validate against existing rows, all of which have a project_id.
-- lib/db.ts ensureUploadRequestsTable() applies the same changes lazily; both are
-- idempotent, so either may run first.
--
-- Apply with: psql "$DATABASE_URL" -f atlas/db/migrations/010_closeout_selfstart.sql
BEGIN;

ALTER TABLE upload_requests ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS org text;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS proposed jsonb;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS started_by text;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS submitted_by text;
ALTER TABLE upload_requests DROP CONSTRAINT IF EXISTS upload_requests_project_or_org_chk;
ALTER TABLE upload_requests ADD CONSTRAINT upload_requests_project_or_org_chk
  CHECK (project_id IS NOT NULL OR (kind = 'closeout' AND org IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_upload_requests_started_by ON upload_requests (started_by);

COMMIT;
