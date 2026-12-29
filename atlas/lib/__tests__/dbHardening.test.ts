import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const cacheState = vi.hoisted(() => ({
  calls: [] as Array<{ fn: (...args: unknown[]) => Promise<unknown>; thrown?: unknown; value?: unknown }>,
}));

const s3Mock = vi.hoisted(() => ({
  deleteObject: vi.fn(async (_key: string) => {}),
}));

const pgState = vi.hoisted(() => ({
  poolQueries: [] as Array<{ sql: string; params?: unknown[] }>,
  clientQueries: [] as Array<{ sql: string; params?: unknown[] }>,
  poolQueryHandler: null as null | ((sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>),
  clientQueryHandler: null as null | ((sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>),
  poolOn: vi.fn(),
  poolOptions: null as Record<string, unknown> | null,
  release: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => {
    throw new Error("no cf context");
  },
}));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>) => {
    return async (...args: unknown[]) => {
      const rec: { fn: (...a: unknown[]) => Promise<unknown>; thrown?: unknown; value?: unknown } = { fn };
      cacheState.calls.push(rec);
      try {
        const res = await fn(...args);
        rec.value = res;
        return res;
      } catch (err) {
        rec.thrown = err;
        throw err;
      }
    };
  },
  revalidateTag: vi.fn(),
}));
vi.mock("../s3", () => s3Mock);
vi.mock("pg", () => {
  class MockPool {
    constructor(opts: Record<string, unknown>) {
      pgState.poolOptions = opts;
    }
    on = pgState.poolOn;
    async query(sql: string, params?: unknown[]) {
      pgState.poolQueries.push({ sql, params });
      if (pgState.poolQueryHandler) return pgState.poolQueryHandler(sql, params);
      return { rows: [], rowCount: 0 };
    }
    async connect() {
      return {
        query: async (sql: string, params?: unknown[]) => {
          pgState.clientQueries.push({ sql, params });
          if (pgState.clientQueryHandler) return pgState.clientQueryHandler(sql, params);
          return { rows: [], rowCount: 0 };
        },
        release: pgState.release,
      };
    }
  }
  class MockClient {
    on = vi.fn();
    async connect() {}
    async end() {}
    async query(sql: string, params?: unknown[]) {
      pgState.clientQueries.push({ sql, params });
      if (pgState.clientQueryHandler) return pgState.clientQueryHandler(sql, params);
      return { rows: [], rowCount: 0 };
    }
  }
  return { Pool: MockPool, Client: MockClient };
});

const sparkActor = { id: 1, email: "admin@bu.edu", org: "spark", isSuper: false };

async function loadFreshDb(env: { NODE_ENV?: string; AUTO_MIGRATE?: string }) {
  vi.resetModules();
  delete (globalThis as { sparkPool?: unknown }).sparkPool;
  process.env.DATABASE_URL = "postgres://postgres:pw@localhost:5432/atlas";
  if (env.NODE_ENV === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
  else (process.env as Record<string, string | undefined>).NODE_ENV = env.NODE_ENV;
  if (env.AUTO_MIGRATE === undefined) delete process.env.AUTO_MIGRATE;
  else process.env.AUTO_MIGRATE = env.AUTO_MIGRATE;
  return import("../db");
}

describe("db hardening regressions", () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origAutoMigrate = process.env.AUTO_MIGRATE;
  const origDbUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    cacheState.calls.length = 0;
    s3Mock.deleteObject.mockClear();
    pgState.poolQueries.length = 0;
    pgState.clientQueries.length = 0;
    pgState.poolQueryHandler = null;
    pgState.clientQueryHandler = null;
    pgState.poolOn.mockClear();
    pgState.poolOptions = null;
    pgState.release.mockClear();
  });

  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
    if (origAutoMigrate === undefined) delete process.env.AUTO_MIGRATE;
    else process.env.AUTO_MIGRATE = origAutoMigrate;
    if (origDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = origDbUrl;
    delete (globalThis as { sparkPool?: unknown }).sparkPool;
  });

  it("gates runtime DDL behind AUTO_MIGRATE=1 (or dev/test) and deduplicates concurrent cold starts", async () => {
    const dbProd = await loadFreshDb({ NODE_ENV: "production" });
    expect(dbProd.shouldAutoMigrate({ NODE_ENV: "production" } as NodeJS.ProcessEnv)).toBe(false);
    expect(dbProd.shouldAutoMigrate({ NODE_ENV: "production", AUTO_MIGRATE: "1" } as NodeJS.ProcessEnv)).toBe(true);
    expect(dbProd.shouldAutoMigrate({ NODE_ENV: "development" } as NodeJS.ProcessEnv)).toBe(true);
    expect(dbProd.shouldAutoMigrate({ NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(true);

    // Production without AUTO_MIGRATE=1 skips all DDL.
    await dbProd.ensureUploadRequestsTable();
    expect(pgState.clientQueries.length + pgState.poolQueries.length).toBe(0);

    // With AUTO_MIGRATE=1, concurrent callers share one single-flight DDL pass.
    const dbMigrate = await loadFreshDb({ NODE_ENV: "production", AUTO_MIGRATE: "1" });
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let ddlCalls = 0;
    pgState.clientQueryHandler = async (sql) => {
      if (/CREATE TABLE IF NOT EXISTS upload_requests/i.test(sql)) {
        ddlCalls++;
        await gate;
      }
      return { rows: [], rowCount: 0 };
    };

    const p1 = dbMigrate.ensureUploadRequestsTable();
    const p2 = dbMigrate.ensureUploadRequestsTable();
    const p3 = dbMigrate.ensureUploadRequestsTable();
    await new Promise((r) => setTimeout(r, 15));
    releaseFirst();
    await Promise.all([p1, p2, p3]);
    expect(ddlCalls).toBe(1);

    // Subsequent call after success is a no-op.
    await dbMigrate.ensureUploadRequestsTable();
    expect(ddlCalls).toBe(1);

    // Pool hardening: timeouts + error handler attached.
    expect(pgState.poolOptions?.connectionTimeoutMillis).toBe(10_000);
    expect(pgState.poolOptions?.statement_timeout).toBe(30_000);
    expect(pgState.poolOn).toHaveBeenCalledWith("error", expect.any(Function));
  });

  it("retries DDL after a failed ensure pass instead of caching a rejected promise", async () => {
    const db = await loadFreshDb({ NODE_ENV: "production", AUTO_MIGRATE: "1" });
    let attempts = 0;
    pgState.clientQueryHandler = async (sql) => {
      if (/CREATE TABLE IF NOT EXISTS upload_requests/i.test(sql)) {
        attempts++;
        if (attempts === 1) throw new Error("transient lock timeout");
      }
      return { rows: [], rowCount: 0 };
    };

    await expect(db.ensureUploadRequestsTable()).rejects.toThrow("transient lock timeout");
    await expect(db.ensureUploadRequestsTable()).resolves.toBeUndefined();
    expect(attempts).toBe(2);
  });

  it("approveUploadRequest runs transactionally with FOR UPDATE, deduplicates keys, and cleans up orphans post-commit", async () => {
    const db = await loadFreshDb({ NODE_ENV: "production" });
    const sqlLog: string[] = [];
    pgState.clientQueryHandler = async (sql) => {
      sqlLog.push(sql.replace(/\s+/g, " ").trim());
      if (sql.includes("SELECT project_id FROM upload_requests")) {
        return { rows: [{ project_id: "proj-1" }], rowCount: 1 };
      }
      if (sql.includes("SELECT images, owner_org FROM projects WHERE id = $1 FOR UPDATE")) {
        return { rows: [{ images: ["old-keep.png", "old-drop.png"], owner_org: "spark" }], rowCount: 1 };
      }
      if (sql.includes("UPDATE upload_requests u") && sql.includes("status = 'approved'")) {
        return { rows: [{ project_id: "proj-1", images: ["new-1.png", "new-drop.png"] }], rowCount: 1 };
      }
      if (sql.includes("FROM unnest($1::text[]) AS k")) {
        // Pretend no other row references the dropped keys.
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 1 };
    };

    const res = await db.approveUploadRequest(
      "tok-1",
      ["new-1.png", "new-1.png", "old-keep.png", "new-1.png"],
      sparkActor
    );
    expect(res).toEqual({ ok: true });

    const beginIdx = sqlLog.indexOf("BEGIN");
    const lockIdx = sqlLog.findIndex((s) => s.includes("SELECT images, owner_org FROM projects WHERE id = $1 FOR UPDATE"));
    const claimIdx = sqlLog.findIndex((s) => s.includes("UPDATE upload_requests u") && s.includes("status = 'submitted'"));
    const updateIdx = sqlLog.findIndex((s) => s.startsWith("UPDATE projects SET images = $1 WHERE id = $2"));
    const commitIdx = sqlLog.indexOf("COMMIT");

    expect(beginIdx).toBe(0);
    expect(lockIdx).toBeGreaterThan(beginIdx);
    // Projects locked BEFORE upload_requests to match mergeProjects lock order.
    expect(claimIdx).toBeGreaterThan(lockIdx);
    expect(updateIdx).toBeGreaterThan(claimIdx);
    expect(commitIdx).toBeGreaterThan(updateIdx);

    const updateCall = pgState.clientQueries.find((q) => q.sql.startsWith("UPDATE projects SET images = $1"));
    expect(updateCall?.params?.[0]).toEqual(["new-1.png", "old-keep.png"]);

    // Best-effort orphan cleanup ran for BOTH rejected pending + replaced project images.
    expect(s3Mock.deleteObject).toHaveBeenCalledWith("new-drop.png");
    expect(s3Mock.deleteObject).toHaveBeenCalledWith("old-drop.png");
    expect(s3Mock.deleteObject).not.toHaveBeenCalledWith("new-1.png");
    expect(s3Mock.deleteObject).not.toHaveBeenCalledWith("old-keep.png");
  });

  it("approveUploadRequest swallows ROLLBACK failure so the original DB error surfaces", async () => {
    const db = await loadFreshDb({ NODE_ENV: "production" });
    pgState.clientQueryHandler = async (sql) => {
      if (sql === "BEGIN") return { rows: [], rowCount: 0 };
      if (sql === "ROLLBACK") throw new Error("socket already closed");
      if (sql.includes("SELECT project_id FROM upload_requests")) throw new Error("db boom");
      return { rows: [], rowCount: 0 };
    };

    await expect(db.approveUploadRequest("tok-1", [], sparkActor)).rejects.toThrow("db boom");
    expect(pgState.release).toHaveBeenCalledTimes(1);
  });

  it("mergeProjects preserves and merges topics, datasets, client_url, client_desc, and code_private", async () => {
    const db = await loadFreshDb({ NODE_ENV: "production" });
    let capturedUpdateParams: unknown[] | undefined;
    let capturedUpdateSql = "";

    pgState.clientQueryHandler = async (sql, params) => {
      if (sql.includes("FROM projects WHERE id = ANY($1)") && sql.includes("FOR UPDATE")) {
        return {
          rows: [
            {
              id: "survivor",
              title: "Alpha",
              blurb: "Alpha blurb",
              blurb_term: "Fall 2025",
              blurb_locked: false,
              partner: "Org A",
              client_type: "Nonprofit",
              contact: null,
              contacts: [],
              tech: ["React"],
              images: [],
              repo_url: null,
              prod_url: null,
              drive_url: null,
              tech_note: null,
              featured: false,
              published: true,
              visibility: "public",
              runs: [],
              surfaces: ["spark"],
              owner_org: "spark",
              aliases: [],
              topics: ["Health", "Climate"],
              datasets: [{ label: "Census", url: "https://data.census.gov" }],
              client_url: null,
              client_desc: "Survivor desc",
              code_private: false,
            },
            {
              id: "absorbed",
              title: "Alpha Old",
              blurb: "",
              blurb_term: null,
              blurb_locked: false,
              partner: "Org A",
              client_type: "Nonprofit",
              contact: null,
              contacts: [],
              tech: ["Next.js"],
              images: [],
              repo_url: null,
              prod_url: null,
              drive_url: null,
              tech_note: null,
              featured: false,
              published: true,
              visibility: "internal",
              runs: [],
              surfaces: ["cds"],
              owner_org: "spark",
              aliases: [],
              topics: ["climate", "Education"],
              datasets: [
                { label: "census", url: "https://data.census.gov" },
                { label: "Boston 311", url: "https://data.boston.gov" },
              ],
              client_url: "https://orga.org",
              client_desc: "Absorbed desc",
              code_private: true,
            },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes("SELECT id, to_jsonb(p) AS row FROM projects p")) {
        return {
          rows: [
            { id: "survivor", row: { id: "survivor" } },
            { id: "absorbed", row: { id: "absorbed" } },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes("SELECT coalesce(jsonb_agg(to_jsonb(x))")) {
        return { rows: [{ r: [] }], rowCount: 1 };
      }
      if (sql.includes("SELECT person_id, term, role FROM person_roles")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith("UPDATE projects SET") && sql.includes("code_private=$26")) {
        capturedUpdateSql = sql;
        capturedUpdateParams = params;
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO project_trash")) {
        return { rows: [{ id: "42" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };

    const out = await db.mergeProjects("survivor", "absorbed", {}, sparkActor);
    expect(out).toEqual({ ok: true, undoId: 42 });
    expect(capturedUpdateSql).toContain("topics=$22");
    expect(capturedUpdateSql).toContain("datasets=$23::jsonb");
    expect(capturedUpdateSql).toContain("client_url=$24");
    expect(capturedUpdateSql).toContain("client_desc=$25");
    expect(capturedUpdateSql).toContain("code_private=$26");

    expect(capturedUpdateParams?.[21]).toEqual(["Health", "Climate", "Education"]);
    expect(JSON.parse(capturedUpdateParams?.[22] as string)).toEqual([
      { label: "Census", url: "https://data.census.gov" },
      { label: "Boston 311", url: "https://data.boston.gov" },
    ]);
    expect(capturedUpdateParams?.[23]).toBe("https://orga.org");
    expect(capturedUpdateParams?.[24]).toBe("Survivor desc");
    expect(capturedUpdateParams?.[25]).toBe(true);
  });

  it("getGallerySettings and countStudentExperiences throw inside unstable_cache and degrade outside", async () => {
    const db = await loadFreshDb({ NODE_ENV: "production" });
    pgState.clientQueryHandler = async () => {
      throw new Error("DB temporarily down");
    };

    const settings = await db.getGallerySettings();
    expect(settings.disciplines.length).toBeGreaterThan(0);
    expect(cacheState.calls[0]?.thrown).toBeInstanceOf(Error);
    expect((cacheState.calls[0]?.thrown as Error).message).toBe("DB temporarily down");

    const count = await db.countStudentExperiences(["public"]);
    expect(count).toBe(0);
    expect(cacheState.calls[1]?.thrown).toBeInstanceOf(Error);
    expect((cacheState.calls[1]?.thrown as Error).message).toBe("DB temporarily down");
  });

  it("rawImageKey decodes internal /api/img URLs and ignores external URLs", async () => {
    const db = await loadFreshDb({ NODE_ENV: "production" });
    expect(db.rawImageKey("/api/img/folder/my%20shot.png")).toBe("folder/my shot.png");
    expect(db.rawImageKey("folder/shot.png")).toBe("folder/shot.png");
    expect(db.rawImageKey("https://cdn.example.com/a.png")).toBeNull();
    expect(db.rawImageKey("")).toBeNull();
  });
});
