-- Revert 015. This throws away every deleted project and merge still waiting in
-- Recently deleted: they can no longer be restored or undone, and their S3 images
-- are orphaned (nothing will purge them). Deploy code without 015 first: lib/db.ts
-- would otherwise recreate the table lazily.
BEGIN;

DROP TABLE IF EXISTS project_trash;

COMMIT;
