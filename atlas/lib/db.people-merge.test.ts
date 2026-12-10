// Person merge + undo against a real Postgres. Skipped unless TEST_DATABASE_URL
// points at a throwaway database (see lib/db.closeout.test.ts for a local setup);
// everything happens in a temporary schema that is dropped afterwards.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = `atlas_test_pm_${process.pid}`;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));

describe.skipIf(!URL_)("person merge + undo (real Postgres)", () => {
  let admin: Client;
  let db: typeof import("./db");

  beforeAll(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`CREATE TABLE ${SCHEMA}.projects (id text PRIMARY KEY, title text, runs jsonb)`);
    const u = new URL(URL_!);
    u.searchParams.set("options", `-c search_path=${SCHEMA}`);
    process.env.DATABASE_URL = u.toString();
    db = await import("./db");
  });
  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  const person = async (name: string, extra: { email?: string; notes?: string; aliases?: string[] } = {}) => {
    const r = await db.addPerson({ name, ...extra });
    if ("error" in r) throw new Error(r.error);
    return Number(r.id);
  };
  const row = async (id: number) =>
    (await db.query<{ id: string; name: string; email: string | null; notes: string | null; aliases: string[] }>(
      `SELECT id, name, email, notes, aliases FROM people WHERE id = $1`, [id]))[0];
  const roles = async (id: number | string) =>
    (await db.query<{ k: string }>(
      `SELECT project_id || '/' || term || '/' || role AS k FROM person_roles WHERE person_id = $1 ORDER BY 1`, [id])).map((r) => r.k);
  const role = (name: string, project: string, r: string) => db.upsertPersonRole(name, project, "Fall 2026", r);

  it("undo brings the source back with its id, details and moved roles, and takes the alias off", async () => {
    const t = await person("Dana Lee", { aliases: ["D. Lee"] });
    const s = await person("Dan Lee", { email: "dan@bu.edu", notes: "dup" });
    await role("Dana Lee", "p1", "PM");
    await role("Dan Lee", "p1", "PM"); // shared: the survivor already had it
    await role("Dan Lee", "p2", "TPM"); // moves

    const mergeId = await db.mergePeople(s, t, "a@bu.edu");
    expect(mergeId).toBeTruthy();
    expect(await row(s)).toBeUndefined();
    expect((await row(t)).aliases).toEqual(["D. Lee", "Dan Lee"]);
    expect((await row(t)).email).toBe("dan@bu.edu"); // gap filled from the source
    expect(await roles(t)).toEqual(["p1/Fall 2026/PM", "p2/Fall 2026/TPM"]);
    expect((await db.listUndoableMerges(String(t))).map((m) => m.sourceName)).toEqual(["Dan Lee"]);

    const r = await db.undoPersonMerge(Number(mergeId), "a@bu.edu");
    expect(r).toMatchObject({ ok: true, sourceId: String(s), sourceName: "Dan Lee", rolesBack: 2 });
    expect(await row(s)).toMatchObject({ name: "Dan Lee", email: "dan@bu.edu", notes: "dup" });
    expect(await row(t)).toMatchObject({ aliases: ["D. Lee"], email: null, notes: null });
    expect(await roles(s)).toEqual(["p1/Fall 2026/PM", "p2/Fall 2026/TPM"]);
    expect(await roles(t)).toEqual(["p1/Fall 2026/PM"]); // the role it held before stays
    expect(await db.listUndoableMerges(String(t))).toEqual([]);

    // A second undo of the same merge is refused.
    expect(await db.undoPersonMerge(Number(mergeId))).toMatchObject({ ok: false, status: 409 });
  });

  it("a role taken off the survivor since stays off; only recorded roles move back", async () => {
    const t = await person("Ana Ruiz");
    const s = await person("Anna Ruiz");
    await role("Anna Ruiz", "p3", "PM");
    await role("Anna Ruiz", "p4", "PM");
    const mergeId = await db.mergePeople(s, t);
    await db.query(`DELETE FROM person_roles WHERE person_id = $1 AND project_id = 'p3'`, [t]);
    await role("Ana Ruiz", "p5", "TPM"); // added after the merge: stays on the survivor

    const r = await db.undoPersonMerge(Number(mergeId));
    expect(r).toMatchObject({ ok: true, rolesBack: 1 });
    expect(await roles(s)).toEqual(["p4/Fall 2026/PM"]);
    expect(await roles(t)).toEqual(["p5/Fall 2026/TPM"]);
  });

  it("refuses with 409 when the survivor was edited, and changes nothing", async () => {
    const t = await person("Omar Khan");
    const s = await person("Omar K");
    const mergeId = await db.mergePeople(s, t);
    await db.updatePerson(t, { notes: "edited" });
    const r = await db.undoPersonMerge(Number(mergeId));
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(!r.ok && r.error).toMatch(/internal note/);
    expect(await row(s)).toBeUndefined();
    expect((await row(t)).aliases).toEqual(["Omar K"]);
  });

  it("undoes stacked merges newest first; the older one is refused until then", async () => {
    const t = await person("Li Wei");
    const a = await person("Wei Li");
    const b = await person("L. Wei");
    const m1 = await db.mergePeople(a, t);
    const m2 = await db.mergePeople(b, t);
    expect(await db.undoPersonMerge(Number(m1))).toMatchObject({ ok: false, status: 409 });
    expect(await db.undoPersonMerge(Number(m2))).toMatchObject({ ok: true });
    expect(await db.undoPersonMerge(Number(m1))).toMatchObject({ ok: true });
    expect((await row(t)).aliases).toEqual([]);
  });

  it("refuses after 30 days, and when the source's name now belongs to someone else", async () => {
    const t = await person("Sam Roy");
    const s = await person("Samuel Roy");
    const old = await db.mergePeople(s, t);
    await db.query(`UPDATE people_merges SET merged_at = now() - interval '31 days' WHERE id = $1`, [old]);
    expect(await db.undoPersonMerge(Number(old))).toMatchObject({ ok: false, status: 409 });

    const t2 = await person("Kim Park");
    const s2 = await person("Kim P");
    const m = await db.mergePeople(s2, t2);
    await db.query(`UPDATE people SET aliases = array_append(aliases, 'Kim P') WHERE id = $1`, [t]); // someone else took it
    const r = await db.undoPersonMerge(Number(m));
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(!r.ok && r.error).toMatch(/belongs to Sam Roy/);
    expect((await row(t2)).aliases).toEqual(["Kim P"]); // rolled back
  });

  it("an unknown merge id is a 404", async () => {
    expect(await db.undoPersonMerge(999999)).toMatchObject({ ok: false, status: 404 });
  });
});
