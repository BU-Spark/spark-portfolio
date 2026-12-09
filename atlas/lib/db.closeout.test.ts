// The close-out SQL run against a real Postgres. Skipped unless TEST_DATABASE_URL
// points at a throwaway database; everything happens in a temporary schema that is
// dropped afterwards. Locally:
//   initdb -D /tmp/pg -U postgres -A trust && pg_ctl -D /tmp/pg -o "-p 54329" start
//   TEST_DATABASE_URL=postgres://postgres@localhost:54329/postgres npx vitest run lib/db.closeout.test.ts
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = `atlas_test_${process.pid}`;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));

describe.skipIf(!URL_)("close-out SQL (real Postgres)", () => {
  let admin: Client;
  let db: typeof import("./db");

  beforeAll(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`CREATE TABLE ${SCHEMA}.projects (id text PRIMARY KEY, owner_org text)`);
    await admin.query(`INSERT INTO ${SCHEMA}.projects VALUES ('p1', 'spark')`);
    const u = new URL(URL_!);
    u.searchParams.set("options", `-c search_path=${SCHEMA}`);
    process.env.DATABASE_URL = u.toString();
    db = await import("./db");
  });
  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  const expire = (token: string) => db.query(`UPDATE upload_requests SET expires_at = now() - interval '1 day' WHERE token = $1`, [token]);
  const expiresAt = async (token: string) =>
    new Date((await db.query<{ e: string }>(`SELECT expires_at AS e FROM upload_requests WHERE token = $1`, [token]))[0].e).getTime();

  it("restarting an expired self-started row returns the same token with expires_at moved", async () => {
    const token = await db.createSelfStartedCloseout({ projectId: null, org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: { title: "Client: App", pdUrl: "" } });
    await expire(token);
    const found = await db.listExpiredSelfStarted("pm@bu.edu", "Fall 2026", "spark");
    expect(found.map((r) => r.token)).toEqual([token]);
    expect(found[0].proposed?.title).toBe("Client: App");

    const before = await expiresAt(token);
    expect(await db.reviveSelfStarted(token, "pm@bu.edu")).toBe(true);
    const after = await expiresAt(token);
    expect(after - Date.now()).toBeGreaterThan(13.9 * 86_400_000);
    expect(after).toBeGreaterThan(before);
    expect(await db.listExpiredSelfStarted("pm@bu.edu", "Fall 2026", "spark")).toEqual([]);
    // Live now: a second revive is a no-op.
    expect(await db.reviveSelfStarted(token, "pm@bu.edu")).toBe(false);
  });

  it("never revives a row someone else started", async () => {
    const token = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "other@bu.edu", proposed: null });
    await expire(token);
    expect(await db.reviveSelfStarted(token, "pm@bu.edu")).toBe(false);
    expect(await expiresAt(token)).toBeLessThan(Date.now());
  });

  it("the lead is emailed once per submission round, again only on a new lead or after a send-back", async () => {
    const token = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    expect(await db.claimLeadNotice(token)).toBe(false); // not submitted yet

    await db.submitCloseout(token, {}, "lead@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(true);
    expect(await db.claimLeadNotice(token)).toBe(false);

    // PM reopens and resubmits on their own: the lead already has the link.
    expect(await db.reopenUploadRequest(token)).toBe(true);
    await db.submitCloseout(token, {}, "lead@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(false);

    // Resubmitted to a different lead: that lead is told.
    await db.reopenUploadRequest(token);
    await db.submitCloseout(token, {}, "lead2@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(true);

    // The lead sends it back, the PM resubmits: told again.
    const lead = { id: 1, email: "lead2@bu.edu", org: "spark", isSuper: false };
    expect(await db.rejectUploadRequest(token, lead, "fix the blurb", "closeout")).toBe(true);
    await db.submitCloseout(token, {}, "lead2@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(true);
  });
});
