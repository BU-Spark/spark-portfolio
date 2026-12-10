// Not now / Put back and saved one-pagers, against a real Postgres. Skipped unless
// TEST_DATABASE_URL is set (see lib/db.closeout.test.ts for a local setup).
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = `atlas_test_op_${process.pid}`;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));

describe.skipIf(!URL_)("Put back + saved one-pagers (real Postgres)", () => {
  let admin: Client;
  let db: typeof import("./db");

  beforeAll(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`CREATE TABLE ${SCHEMA}.projects (id text PRIMARY KEY, owner_org text, title text)`);
    await admin.query(`INSERT INTO ${SCHEMA}.projects VALUES ('p1', 'spark', 'Client: App')`);
    const u = new URL(URL_!);
    u.searchParams.set("options", `-c search_path=${SCHEMA}`);
    process.env.DATABASE_URL = u.toString();
    db = await import("./db");
  });
  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  const stamp = async (token: string) =>
    (await db.query<{ d: string | null }>(`SELECT publish_dismissed_at AS d FROM upload_requests WHERE token = $1`, [token]))[0].d;

  it("Not now stamps the latest signed-off close-out; Put back clears it once; a newer close-out blocks it", async () => {
    const { token } = await db.createCloseoutRequest("p1", "pm@bu.edu", "Fall 2026");
    expect(await db.dismissPublishPrompt("p1")).toBe(false); // not signed off yet
    await db.query(`UPDATE upload_requests SET status = 'approved', reviewed_at = now() WHERE token = $1`, [token]);

    expect(await db.dismissPublishPrompt("p1")).toBe(true);
    expect(await stamp(token)).not.toBeNull();
    expect(await db.restorePublishPrompt("p1")).toBe(true);
    expect(await stamp(token)).toBeNull();
    expect(await db.restorePublishPrompt("p1")).toBe(false); // already back: the route's 409

    expect(await db.dismissPublishPrompt("p1")).toBe(true);
    await db.createCloseoutRequest("p1", "pm@bu.edu", "Spring 2027");
    expect(await db.restorePublishPrompt("p1")).toBe(false); // newer wrap-up under way
    expect(await stamp(token)).not.toBeNull();
  });

  const SPARK = { isSuper: false, org: "spark", email: "a@bu.edu" };
  const CDS = { isSuper: false, org: "cds", email: "c@bu.edu" };
  const input = (intro: string) => ({ topic: "Transit", projectIds: ["p1"], content: { intro, projects: { p1: "P" }, clients: {} } });

  it("saved one-pagers: team-scoped, exact wording back, a stale overwrite is refused", async () => {
    const s = await db.createOnePager(SPARK, input("First"));
    expect((await db.getOnePager(SPARK, s.id))?.content.intro).toBe("First");
    expect(await db.getOnePager(CDS, s.id)).toBeNull();
    expect((await db.getOnePager({ isSuper: true, org: "cds" }, s.id))?.id).toBe(s.id);
    expect((await db.listOnePagers(CDS)).map((x) => x.id)).not.toContain(s.id);

    const u = await db.updateOnePager(SPARK, s.id, s.updatedAt, input("Second"));
    expect(typeof u === "object" && u.content.intro).toBe("Second");
    // A teammate still holding the first version loses the race.
    expect(await db.updateOnePager(SPARK, s.id, s.updatedAt, input("Third"))).toBe("stale");
    expect(await db.updateOnePager(CDS, s.id, (u as { updatedAt: string }).updatedAt, input("X"))).toBe("missing");

    expect(await db.deleteOnePager(CDS, s.id)).toBe(false);
    expect(await db.deleteOnePager(SPARK, s.id)).toBe(true);
    expect(await db.getOnePager(SPARK, s.id)).toBeNull();
  });
});
