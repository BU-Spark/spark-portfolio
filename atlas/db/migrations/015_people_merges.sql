-- One row per person merge, so a merge can be undone (30 days, survivor unchanged).
--
--   source         the merged-away people row as it was (id, name, name_key, other
--                  names, email, note, created_at). ADMIN-ONLY: holds email + note.
--   target_before  the survivor's email, note and other names before the merge
--   target_after   what the merge wrote; undo refuses if the survivor differs from it
--   source_roles   the source's person_roles rows at merge time
--   moved_roles    the subset the merge added to the survivor (undo removes only these)
--   undone_at/by   set by undo; the row is kept as the record
--
-- lib/db.ts creates the same table lazily (ensurePeopleMergesTable).
BEGIN;

CREATE TABLE IF NOT EXISTS people_merges (
  id            bigserial PRIMARY KEY,
  source_id     bigint NOT NULL,
  target_id     bigint NOT NULL,
  source        jsonb NOT NULL,
  target_before jsonb NOT NULL,
  target_after  jsonb NOT NULL,
  source_roles  jsonb NOT NULL DEFAULT '[]',
  moved_roles   jsonb NOT NULL DEFAULT '[]',
  merged_by     text,
  merged_at     timestamptz NOT NULL DEFAULT now(),
  undone_at     timestamptz,
  undone_by     text
);
CREATE INDEX IF NOT EXISTS idx_people_merges_target ON people_merges (target_id);

COMMIT;
