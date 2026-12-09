-- The "wrap-up waiting for you" email to the program lead (submit route).
--
--   lead_notified_at  when the lead was last emailed for this close-out.
--   lead_notified_to  which lead that email went to.
--
-- A PM can reopen and resubmit on their own, so the email is claimed with these:
-- it goes again only when the lead changed or the lead sent it back since
-- (claimLeadNotice in lib/db.ts). lib/db.ts also applies this lazily.
BEGIN;

ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS lead_notified_at timestamptz;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS lead_notified_to text;

COMMIT;
