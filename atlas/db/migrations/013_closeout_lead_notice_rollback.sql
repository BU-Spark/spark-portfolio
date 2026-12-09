-- Revert 013. Losing these only means a lead may be emailed again for a resubmit.
-- Deploy code without 013 first: lib/db.ts would otherwise re-apply it lazily.
BEGIN;

ALTER TABLE upload_requests DROP COLUMN IF EXISTS lead_notified_to;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS lead_notified_at;

COMMIT;
