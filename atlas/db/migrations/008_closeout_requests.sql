-- End-of-semester PM close-out rides on upload_requests: same token/magic-link,
-- status (open → submitted → approved), expiry and review columns. A close-out
-- row carries the PM's whole form as a DRAFT; nothing touches the project until
-- the chosen program lead (or a super admin) approves it.
--
--   kind          'screenshots' (every existing row, via the default) | 'closeout'
--   term          the semester being closed out ("Fall 2026"); NULL for screenshots
--   program_lead  email of the lead the PM picked; only they (or a super) sign off
--   draft         the PM's form; validated server-side on every save and submit
--
-- NOT NULL DEFAULTs backfill existing rows in one step (constant defaults are
-- metadata-only in PG 11+), so existing screenshot links keep working unchanged.
-- lib/db.ts ensureUploadRequestsTable() adds the same columns lazily; both are
-- idempotent, so either may run first.
--
-- ORDERING: either order is safe — old code ignores the columns, and new code adds
-- them itself on first use.
--
-- Apply with: psql "$DATABASE_URL" -f atlas/db/migrations/008_closeout_requests.sql
BEGIN;

ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'screenshots';
ALTER TABLE upload_requests DROP CONSTRAINT IF EXISTS upload_requests_kind_chk;
ALTER TABLE upload_requests ADD CONSTRAINT upload_requests_kind_chk
  CHECK (kind IN ('screenshots', 'closeout'));
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS term text;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS program_lead text;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS draft jsonb NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_upload_requests_kind_term ON upload_requests (kind, term);

COMMIT;
