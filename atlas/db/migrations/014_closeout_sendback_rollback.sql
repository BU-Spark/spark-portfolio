-- Revert 014. Losing these only re-offers Discard on pulled-back wrap-ups and drops
-- the "changed by your lead" flags. Deploy code without 014 first: lib/db.ts would
-- otherwise re-apply it lazily.
BEGIN;

ALTER TABLE upload_requests DROP COLUMN IF EXISTS lead_edited;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS first_submitted_at;

COMMIT;
