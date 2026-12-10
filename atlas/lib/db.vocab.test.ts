// applyVocabChanges against a real Postgres. Skipped unless TEST_DATABASE_URL points
// at a throwaway database (see lib/db.closeout.test.ts for a local recipe).
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = `atlas_vocab_${process.pid}`;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));

describe.skipIf(!URL_)("vocabulary changes on projects (real Postgres)", () => {
  let admin: Client;
  let db: typeof import("./db");
  const run = (discipline: string, term: string) => ({ term, course: "", discipline });
  const lists = { disciplines: ["UX", "ML"], clientTypes: ["Nonprofit", "Gov"], topics: ["Health", "Other"] };

  beforeAll(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path = ${SCHEMA}`);
    await admin.query(`CREATE TABLE projects (id text PRIMARY KEY, client_type text NOT NULL, topics text[] NOT NULL DEFAULT '{}',
      runs jsonb NOT NULL DEFAULT '[]', visibility text NOT NULL, status text NOT NULL, owner_org text NOT NULL)`);
    await admin.query(`CREATE TABLE settings (key text PRIMARY KEY, data jsonb NOT NULL)`);
    await admin.query(`INSERT INTO settings VALUES ('gallery', $1)`, [JSON.stringify(lists)]);
    await admin.query(
      `INSERT INTO projects VALUES
         ('a', 'Startup', '{Climate,Health}', $1, 'public', 'active', 'spark'),
         ('b', 'Startup', '{Health,Climate}', $2, 'internal', 'complete', 'cds'),
         ('c', 'Gov', '{Health}', '[]', 'hidden', 'pending', 'spark')`,
      [JSON.stringify([run("SWE", "Fall 2025"), run("UX", "Spring 2026")]), JSON.stringify([run("UX", "Fall 2025")])]
    );
    const u = new URL(URL_!);
    u.searchParams.set("options", `-c search_path=${SCHEMA}`);
    process.env.DATABASE_URL = u.toString();
    db = await import("./db");
  });
  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });
  const rows = async () =>
    (await admin.query(`SELECT id, client_type, topics, runs, visibility, status, owner_org FROM projects ORDER BY id`)).rows;

  it("a value someone put back on the list (or a target taken off it) is refused, and nothing changes", async () => {
    const before = await rows();
    expect(await db.applyVocabChanges([
      { list: "topics", from: "Climate", to: null },
      { list: "topics", from: "Health", to: "Other" }, // Health is still on the list
    ])).toEqual({ ok: false, value: "Health" });
    expect(await db.applyVocabChanges([{ list: "topics", from: "Climate", to: "Space" }])).toMatchObject({ ok: false });
    expect(await rows()).toEqual(before);
  });

  it("replaces and removes in one go, touching only that field", async () => {
    const r = await db.applyVocabChanges([
      { list: "topics", from: "Climate", to: "Other" },
      { list: "clientTypes", from: "Startup", to: null },
      { list: "disciplines", from: "SWE", to: "ML" },
    ]);
    expect(r).toEqual({ ok: true, counts: [2, 2, 1], projects: 2 });
    const [a, b, c] = await rows();
    expect(a).toMatchObject({ client_type: "", topics: ["Other", "Health"], visibility: "public", status: "active", owner_org: "spark" });
    expect(a.runs.map((x: { discipline: string }) => x.discipline)).toEqual(["ML", "UX"]);
    expect(b).toMatchObject({ client_type: "", topics: ["Health", "Other"], visibility: "internal", owner_org: "cds" });
    expect(c).toMatchObject({ client_type: "Gov", topics: ["Health"] });
  });

  it("a project that already has the replacement keeps one copy; removal drops it; re-running changes nothing", async () => {
    await admin.query(`UPDATE settings SET data = $1`, [JSON.stringify({ ...lists, topics: ["Other"], disciplines: ["ML"] })]);
    expect(await db.applyVocabChanges([{ list: "topics", from: "Health", to: "Other" }])).toEqual({ ok: true, counts: [3], projects: 3 });
    expect((await rows()).map((p) => p.topics)).toEqual([["Other"], ["Other"], ["Other"]]);
    expect(await db.applyVocabChanges([{ list: "disciplines", from: "UX", to: null }])).toEqual({ ok: true, counts: [2], projects: 2 });
    expect((await rows())[0].runs.map((x: { discipline: string }) => x.discipline)).toEqual(["ML", ""]);
    expect(await db.applyVocabChanges([{ list: "disciplines", from: "UX", to: null }])).toEqual({ ok: true, counts: [0], projects: 0 });
  });
});
