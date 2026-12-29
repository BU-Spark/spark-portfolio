// Recently deleted + undo merge, against a real Postgres. Skipped unless
// TEST_DATABASE_URL points at a throwaway database (see db.closeout.test.ts for a
// local recipe); everything happens in a temporary schema dropped afterwards.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = `atlas_trash_${process.pid}`;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));
const s3 = vi.hoisted(() => ({ deleteObject: vi.fn(async () => {}) }));
vi.mock("./s3", () => s3);

const spark = { id: 1, email: "lead@bu.edu", org: "spark", isSuper: false };
const cds = { id: 2, email: "cds@bu.edu", org: "cds", isSuper: false };

describe.skipIf(!URL_)("project trash (real Postgres)", () => {
  let admin: Client;
  let db: typeof import("./db");
  const q = (sql: string, p: unknown[] = []) => db.query<Record<string, unknown>>(sql, p);
  const count = async (sql: string, p: unknown[] = []) => Number((await q(`SELECT count(*)::int AS n FROM ${sql}`, p))[0].n);

  beforeAll(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`CREATE TABLE ${SCHEMA}.projects (
      id text PRIMARY KEY, title text NOT NULL, blurb text NOT NULL DEFAULT '', blurb_term text,
      blurb_locked boolean NOT NULL DEFAULT false, partner text NOT NULL DEFAULT '', client_type text NOT NULL DEFAULT '',
      contact text, contacts jsonb NOT NULL DEFAULT '[]', tech text[] NOT NULL DEFAULT '{}', images text[] NOT NULL DEFAULT '{}',
      repo_url text, prod_url text, drive_url text, tech_note text, featured boolean NOT NULL DEFAULT false,
      published boolean NOT NULL DEFAULT true, visibility text NOT NULL DEFAULT 'hidden', runs jsonb NOT NULL DEFAULT '[]',
      surfaces text[] NOT NULL DEFAULT '{spark}', owner_org text NOT NULL DEFAULT 'spark', aliases text[] NOT NULL DEFAULT '{}',
      topics text[] NOT NULL DEFAULT '{}', datasets jsonb NOT NULL DEFAULT '[]', client_url text, client_desc text,
      code_private boolean NOT NULL DEFAULT false,
      status text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now())`);
    const u = new URL(URL_!);
    u.searchParams.set("options", `-c search_path=${SCHEMA}`);
    process.env.DATABASE_URL = u.toString();
    db = await import("./db");
    // Creates every lazy table; then the cascading FKs prod has (schema.sql).
    expect(await db.removeProject("nope", "x")).toBe(false);
    for (const [t, c] of [["contributors", "project_id"], ["person_roles", "project_id"], ["project_aliases", "project_id"], ["project_redirects", "to_id"]]) {
      await q(`ALTER TABLE ${t} ADD FOREIGN KEY (${c}) REFERENCES projects(id) ON DELETE CASCADE`);
    }
  });
  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });
  beforeEach(async () => {
    s3.deleteObject.mockClear();
    await q(`TRUNCATE projects, project_trash, people, import_inbox CASCADE`);
  });

  let person = 0;
  async function seed(id: string, org = "spark", images: string[] = []) {
    await q(`INSERT INTO projects (id, title, owner_org, images, runs) VALUES ($1, $2, $3, $4, '[{"term":"Fall 2026","students":["S"]}]')`,
      [id, `Client: ${id}`, org, images]);
    await q(`INSERT INTO contributors (project_id, term, first_name, email) VALUES ($1, 'Fall 2026', 'Stu', $2)`, [id, `${id}@bu.edu`]);
    const p = await q(`INSERT INTO people (name_key, name) VALUES ($1, $1) RETURNING id`, [`pm${++person}`]);
    await q(`INSERT INTO person_roles (person_id, project_id, term, role) VALUES ($1, $2, 'Fall 2026', 'pm')`, [p[0].id, id]);
    await q(`INSERT INTO upload_requests (token, project_id, kind) VALUES ($1, $2, 'closeout')`, [`tok-${id}`, id]);
    await q(`INSERT INTO pd_completions (project_id, org, accepted) VALUES ($1, $2, true)`, [id, org]);
    await q(`INSERT INTO project_suggestions (project_id, submitted_by, payload) VALUES ($1, 'pm@bu.edu', '{}')`, [id]);
    await q(`INSERT INTO project_aliases (name_key, project_id) VALUES ($1, $2)`, [`old ${id}`, id]);
  }
  const children = async (id: string) => ({
    contributors: await count(`contributors WHERE project_id = $1`, [id]),
    roles: await count(`person_roles WHERE project_id = $1`, [id]),
    requests: await count(`upload_requests WHERE project_id = $1`, [id]),
    checks: await count(`pd_completions WHERE project_id = $1`, [id]),
    suggestions: await count(`project_suggestions WHERE project_id = $1`, [id]),
    aliases: await count(`project_aliases WHERE project_id = $1`, [id]),
  });
  const ONE_EACH = { contributors: 1, roles: 1, requests: 1, checks: 1, suggestions: 1, aliases: 1 };
  const NONE = { contributors: 0, roles: 0, requests: 0, checks: 0, suggestions: 0, aliases: 0 };

  it("delete goes to Recently deleted with every row, and Restore puts it all back", async () => {
    await seed("a", "spark", ["img/a"]);
    await seed("z");
    await q(`INSERT INTO project_redirects (from_id, to_id) VALUES ('old-a', 'a')`);
    const before = await q(`SELECT to_jsonb(p) AS r FROM projects p WHERE id = 'a'`);

    expect(await db.removeProject("a", "lead@bu.edu")).toBe(true);
    expect(await count(`projects WHERE id = 'a'`)).toBe(0);
    expect(await children("a")).toEqual(NONE);
    expect(await count(`project_redirects`)).toBe(0);
    expect(s3.deleteObject).not.toHaveBeenCalled(); // images wait for the purge

    const list = await db.listTrash(spark);
    expect(list).toMatchObject([{ projectId: "a", title: "Client: a", ownerOrg: "spark", deletedBy: "lead@bu.edu" }]);
    expect(Object.keys(list[0]).sort()).toEqual(["deletedAt", "deletedBy", "id", "ownerOrg", "projectId", "title", "visibility"]);
    expect(await db.listTrash(cds)).toEqual([]); // team-scoped
    expect(await db.restoreFromTrash(list[0].id, cds)).toEqual({ ok: false, reason: "forbidden", detail: undefined });

    expect(await db.restoreFromTrash(list[0].id, spark)).toMatchObject({ ok: true, kind: "delete", projectId: "a" });
    expect((await q(`SELECT to_jsonb(p) AS r FROM projects p WHERE id = 'a'`))[0].r).toEqual(before[0].r);
    expect(await children("a")).toEqual(ONE_EACH);
    expect(await count(`project_redirects WHERE from_id = 'old-a' AND to_id = 'a'`)).toBe(1);
    expect(await db.listTrash(spark)).toEqual([]);
    // Second click: already restored.
    expect(await db.restoreFromTrash(list[0].id, spark)).toMatchObject({ ok: false, reason: "missing" });
  });

  it("Restore refuses with nothing written when the id or an import name is taken again", async () => {
    await seed("a");
    await db.removeProject("a", "lead@bu.edu");
    const [{ id }] = await db.listTrash(spark);
    await q(`INSERT INTO projects (id, title) VALUES ('a', 'Someone else')`);
    expect(await db.restoreFromTrash(id, spark)).toMatchObject({ ok: false, reason: "taken" });
    await q(`DELETE FROM projects WHERE id = 'a'`);
    await q(`INSERT INTO projects (id, title) VALUES ('b', 'B')`);
    await q(`INSERT INTO project_aliases (name_key, project_id) VALUES ('old a', 'b')`);
    expect(await db.restoreFromTrash(id, spark)).toMatchObject({ ok: false, reason: "taken" });
    expect(await count(`contributors WHERE project_id = 'a'`)).toBe(0);
    expect(await db.listTrash(spark)).toHaveLength(1);
  });

  it("Delete forever and the 30-day purge remove the record and only images nothing else uses", async () => {
    await seed("a", "spark", ["img/a", "img/shared"]);
    await seed("b", "spark", ["img/shared"]);
    await db.removeProject("a", "lead@bu.edu");
    const [{ id }] = await db.listTrash(spark);
    expect(await db.deleteTrashForever(id, cds)).toBe("forbidden");
    expect(await db.deleteTrashForever(id, spark)).toBe("ok");
    expect(s3.deleteObject.mock.calls).toEqual([["img/a"]]);
    expect(await db.deleteTrashForever(id, spark)).toBe("missing");

    s3.deleteObject.mockClear();
    await q(`UPDATE projects SET images = '{img/b}' WHERE id = 'b'`);
    await db.removeProject("b", "lead@bu.edu");
    await q(`UPDATE project_trash SET deleted_at = now() - interval '31 days'`);
    expect(await db.listTrash(spark)).toEqual([]);
    expect(await count(`project_trash`)).toBe(0);
    expect(s3.deleteObject.mock.calls).toEqual([["img/b"]]);
  });

  it("Undo merge brings the absorbed project and its rows back and restores the survivor", async () => {
    await seed("a", "spark", ["img/a"]);
    await seed("b", "spark", ["img/b1", "img/b2", "img/b3", "img/b4"]);
    await q(`INSERT INTO project_redirects (from_id, to_id) VALUES ('older-b', 'b')`);
    const before = (await q(`SELECT to_jsonb(p) AS r FROM projects p WHERE id = 'a'`))[0].r;

    const m = await db.mergeProjects("a", "b", { title: "Merged" }, spark);
    expect(m.ok).toBe(true);
    const undoId = (m as { undoId: number }).undoId;
    expect(await count(`projects WHERE id = 'b'`)).toBe(0);
    expect(await count(`contributors WHERE project_id = 'a'`)).toBe(2);
    expect(await count(`project_redirects WHERE to_id = 'a'`)).toBe(2);
    expect(s3.deleteObject).not.toHaveBeenCalled(); // img/b4 was dropped but waits
    expect(await db.listTrash(spark)).toEqual([]); // merges are not in Recently deleted
    expect(await db.listProjectMerges("a")).toMatchObject([{ id: undoId, title: "Client: b", blocker: null }]);

    expect(await db.restoreFromTrash(undoId, cds)).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await db.restoreFromTrash(undoId, spark)).toMatchObject({ ok: true, kind: "merge", projectId: "b", survivorId: "a" });
    expect((await q(`SELECT to_jsonb(p) AS r FROM projects p WHERE id = 'a'`))[0].r).toEqual(before);
    expect(await children("a")).toEqual(ONE_EACH);
    expect(await children("b")).toEqual(ONE_EACH);
    expect((await q(`SELECT images FROM projects WHERE id = 'b'`))[0].images).toEqual(["img/b1", "img/b2", "img/b3", "img/b4"]);
    expect(await q(`SELECT from_id, to_id FROM project_redirects ORDER BY from_id`)).toEqual([{ from_id: "older-b", to_id: "b" }]);
    expect(await count(`project_aliases WHERE project_id = 'a' AND name_key LIKE 'client%'`)).toBe(0);
    expect(await db.listProjectMerges("a")).toEqual([]);
  });

  it("Undo merge refuses once the survivor is edited, deleted, or the absorbed id is reused", async () => {
    await seed("a");
    await seed("b");
    const m = (await db.mergeProjects("a", "b", {}, spark)) as { undoId: number };
    await q(`UPDATE projects SET blurb = 'edited after' WHERE id = 'a'`);
    expect(await db.listProjectMerges("a")).toMatchObject([{ blocker: "edited" }]);
    expect(await db.restoreFromTrash(m.undoId, spark)).toMatchObject({ ok: false, reason: "edited" });
    expect(await count(`projects WHERE id = 'b'`)).toBe(0);

    await seed("c");
    await seed("d");
    const m2 = (await db.mergeProjects("c", "d", {}, spark)) as { undoId: number };
    await q(`INSERT INTO projects (id, title) VALUES ('d', 'New D')`);
    expect(await db.listProjectMerges("c")).toMatchObject([{ blocker: "taken" }]);
    expect(await db.restoreFromTrash(m2.undoId, spark)).toMatchObject({ ok: false, reason: "taken" });
    await q(`DELETE FROM projects WHERE id = 'd'`);
    await db.removeProject("c", "lead@bu.edu");
    expect(await db.restoreFromTrash(m2.undoId, spark)).toMatchObject({ ok: false, reason: "survivor-gone" });
    // Restoring the survivor exactly as it was makes the undo possible again.
    const [{ id }] = await db.listTrash(spark);
    expect(await db.restoreFromTrash(id, spark)).toMatchObject({ ok: true });
    expect(await db.restoreFromTrash(m2.undoId, spark)).toMatchObject({ ok: true, projectId: "d" });
  });
  const pid = async (project: string) =>
    Number((await q(`SELECT person_id FROM person_roles WHERE project_id = $1 ORDER BY id LIMIT 1`, [project]))[0].person_id);
  const roleOwners = async (project: string) =>
    (await q(`SELECT person_id FROM person_roles WHERE project_id = $1 ORDER BY person_id`, [project])).map((r) => Number(r.person_id));
  const newPerson = async () => Number((await q(`INSERT INTO people (name_key, name) VALUES ($1, $1) RETURNING id`, [`p${++person}`]))[0].id);

  it("Undo merge finds contributors the edit form rewrote with new ids, and refuses when one is gone", async () => {
    await seed("a");
    await seed("b");
    const m = (await db.mergeProjects("a", "b", {}, spark)) as { undoId: number };
    // PUT /api/contributors: delete-all + insert, same people, new ids, projects row untouched.
    const form = (await q(`SELECT term, first_name, email FROM contributors WHERE project_id = 'a' ORDER BY id`))
      .map((r) => ({ term: r.term as string, firstName: r.first_name as string, email: ` ${r.email} ` }));
    await db.setProjectContributors("a", form);
    expect(await db.restoreFromTrash(m.undoId, spark)).toMatchObject({ ok: true });
    expect(await q(`SELECT project_id, email FROM contributors ORDER BY project_id`)).toEqual([
      { project_id: "a", email: "a@bu.edu" }, { project_id: "b", email: "b@bu.edu" },
    ]);

    await q(`TRUNCATE projects, project_trash, people CASCADE`);
    await seed("a");
    await seed("b");
    const m2 = (await db.mergeProjects("a", "b", {}, spark)) as { undoId: number };
    await db.setProjectContributors("a", [{ term: "Fall 2026", firstName: "Stu", email: "a@bu.edu" }]);
    const r = await db.restoreFromTrash(m2.undoId, spark);
    expect(r).toMatchObject({ ok: false, reason: "edited" });
    expect((r as { detail: string }).detail).toContain("b@bu.edu");
    expect(await count(`projects WHERE id = 'b'`)).toBe(0);
    expect(await count(`contributors WHERE project_id = 'a'`)).toBe(1);
  });

  it("Undo merge follows a person merged away since; the survivor's own copy of a role stays", async () => {
    await seed("a");
    await seed("b");
    const pa = await pid("a");
    const pb = await pid("b");
    // pa also had b's role before the merge: the merge added nothing for it, so undo keeps it on a.
    await q(`INSERT INTO person_roles (person_id, project_id, term, role) VALUES ($1, 'b', 'Fall 2026', 'pm')`, [pa]);
    const m = (await db.mergeProjects("a", "b", {}, spark)) as { undoId: number };
    expect(await roleOwners("a")).toEqual([pa, pb].sort((x, y) => x - y));
    const other = await newPerson();
    expect(await db.mergePeople(pb, other)).toBeTruthy(); // re-inserts pb's roles under new ids
    expect(await db.restoreFromTrash(m.undoId, spark)).toMatchObject({ ok: true });
    expect(await roleOwners("a")).toEqual([pa]);
    expect(await roleOwners("b")).toEqual([pa, other].sort((x, y) => x - y));
  });

  it("Restore gives a role whose person was merged away (twice) to whoever they became", async () => {
    await seed("a");
    const p1 = await pid("a");
    await db.removeProject("a", "lead@bu.edu");
    const p2 = await newPerson();
    const p3 = await newPerson();
    await db.mergePeople(p1, p2);
    await db.mergePeople(p2, p3);
    const [{ id }] = await db.listTrash(spark);
    expect(await db.restoreFromTrash(id, spark)).toMatchObject({ ok: true });
    expect(await roleOwners("a")).toEqual([p3]);
  });

  it("Undo merge ignores a projects column added since, and older records keep the whole-row hash", async () => {
    await seed("a");
    await seed("b");
    const m = (await db.mergeProjects("a", "b", {}, spark)) as { undoId: number };
    await q(`ALTER TABLE projects ADD COLUMN extra_col text DEFAULT 'x'`);
    try {
      expect(await db.listProjectMerges("a")).toMatchObject([{ blocker: null }]);
      expect(await db.restoreFromTrash(m.undoId, spark)).toMatchObject({ ok: true });
    } finally {
      await q(`ALTER TABLE projects DROP COLUMN extra_col`);
    }
    await seed("c");
    await seed("d");
    const m2 = (await db.mergeProjects("c", "d", {}, spark)) as { undoId: number };
    await q(`UPDATE project_trash SET snapshot = snapshot - 'survivorAfter' WHERE id = $1`, [m2.undoId]);
    expect(await db.listProjectMerges("c")).toMatchObject([{ blocker: null }]);
    await q(`UPDATE projects SET blurb = 'x' WHERE id = 'c'`);
    expect(await db.restoreFromTrash(m2.undoId, spark)).toMatchObject({ ok: false, reason: "edited" });
  });

  it("Undo person merge follows a project merged away since, and waits for a deleted one", async () => {
    await seed("a");
    await seed("b");
    const target = await newPerson();
    const src = await pid("b");
    const pm = Number(await db.mergePeople(src, target));
    await db.mergeProjects("a", "b", {}, spark); // target's role on b moves to a
    const r = await db.undoPersonMerge(pm);
    expect(r).toMatchObject({ ok: true, rolesBack: 1 });
    const back = Number((r as { sourceId: string }).sourceId);
    expect(await roleOwners("a")).toEqual([await pid("a"), back].sort((x, y) => x - y));

    await q(`TRUNCATE projects, project_trash, people CASCADE`);
    await seed("c");
    const t2 = await newPerson();
    const pm2 = Number(await db.mergePeople(await pid("c"), t2));
    await db.removeProject("c", "lead@bu.edu");
    expect(await db.undoPersonMerge(pm2)).toMatchObject({ ok: false, status: 409 });
    const [{ id }] = await db.listTrash(spark);
    await db.restoreFromTrash(id, spark);
    expect(await db.undoPersonMerge(pm2)).toMatchObject({ ok: true, rolesBack: 1 });
  });
});
