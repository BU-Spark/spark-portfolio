-- Revert 017. Drops every saved one-pager's wording (the projects are untouched).
-- Deploy code without 017 first: lib/db.ts would otherwise re-create it lazily.
BEGIN;

DROP TABLE IF EXISTS one_pagers;

COMMIT;
