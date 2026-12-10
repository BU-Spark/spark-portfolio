// Suggestion history + withdraw SQL against a real Postgres. Skipped unless
// TEST_DATABASE_URL is set; see lib/db.closeout.test.ts for the local recipe.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = `atlas_sg_test_${process.pid}`;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));

describe.skipIf(!URL_)("suggestion SQL (real Postgres)", () => {
  let admin: Client;
  let db: typeof import("./db");

  beforeAll(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`CREATE TABLE ${SCHEMA}.projects (id text PRIMARY KEY, owner_org text, title text,
      blurb text, repo_url text, prod_url text, tech text[], topics text[], client_desc text)`);
    await admin.query(`INSERT INTO ${SCHEMA}.projects (id, owner_org, title) VALUES ('p1', 'spark', 'A'), ('p2', 'cds', 'B')`);
    const u = new URL(URL_!);
    u.searchParams.set("options", `-c search_path=${SCHEMA}`);
    process.env.DATABASE_URL = u.toString();
    db = await import("./db");
  });
  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  it("withdraw: only the author's own pending row, frees the cap, shows in history", async () => {
    const id = await db.createSuggestion({ projectId: "p1", submittedBy: "a@bu.edu", payload: { blurb: "x", note: "n" } });
    expect(await db.listOwnPendingSuggestions("p1", "A@bu.edu")).toMatchObject([{ id, fields: expect.arrayContaining(["blurb", "note"]) }]);
    expect(await db.listOwnPendingSuggestions("p1", "b@bu.edu")).toEqual([]);
    expect(await db.withdrawSuggestion(id, "b@bu.edu")).toBe(false);
    expect(await db.withdrawSuggestion(id, "A@BU.EDU")).toBe(true);
    expect(await db.withdrawSuggestion(id, "a@bu.edu")).toBe(false);
    expect(await db.countPendingSuggestions("p1", "a@bu.edu")).toBe(0);
    // ...and an admin can no longer decide it.
    expect(await db.reviewSuggestion(id, "accepted", "admin@bu.edu")).toBe(false);
    const hist = await db.listSuggestions("decided", { org: "spark", isSuper: false });
    expect(hist.find((s) => s.id === id)).toMatchObject({ status: "withdrawn", reviewedBy: "a@bu.edu" });
  });

  it("decided list is team-scoped and newest first; reopen only from declined/dismissed", async () => {
    const a = await db.createSuggestion({ projectId: "p1", submittedBy: "a@bu.edu", payload: { blurb: "1" } });
    const b = await db.createSuggestion({ projectId: "p1", submittedBy: "a@bu.edu", payload: { blurb: "2" } });
    const c = await db.createSuggestion({ projectId: "p2", submittedBy: "a@bu.edu", payload: { blurb: "3" } });
    await db.reviewSuggestion(a, "dismissed", "admin@bu.edu");
    await db.reviewSuggestion(b, "accepted", "admin@bu.edu");
    await db.recordSuggestionApplied(b, "admin@bu.edu", { blurb: null });
    await db.reviewSuggestion(c, "rejected", "cds@bu.edu", "no");
    const hist = await db.listSuggestions("decided", { org: "spark", isSuper: false });
    expect(hist.map((s) => s.id)).not.toContain(c);
    expect(hist.findIndex((s) => s.id === b)).toBeLessThan(hist.findIndex((s) => s.id === a));
    expect(hist.find((s) => s.id === b)?.applied).toEqual({ blurb: null });

    expect(await db.reopenDeclinedSuggestion(b)).toBe(false); // accepted
    expect(await db.reopenDeclinedSuggestion(a)).toBe(true);
    expect(await db.reopenDeclinedSuggestion(a)).toBe(false); // already pending
    expect(await db.getSuggestion(a)).toMatchObject({ status: "pending", reviewedBy: null });
    expect(await db.reopenDeclinedSuggestion(c)).toBe(true);
    expect(await db.getSuggestion(c)).toMatchObject({ status: "pending", reviewNote: null });
  });
});
