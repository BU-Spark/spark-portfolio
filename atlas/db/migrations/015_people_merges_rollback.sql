-- Revert 015. Merges made before the rollback can no longer be undone from Atlas
-- (the people rows themselves are untouched). Deploy code without 015 first:
-- lib/db.ts would otherwise re-create the table lazily.
BEGIN;

DROP TABLE IF EXISTS people_merges;

COMMIT;
