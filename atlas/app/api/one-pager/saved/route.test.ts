// /api/one-pager/saved: admin-only, team-scoped, and a teammate's newer save is a 409.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const ACTOR = { email: "admin@bu.edu", org: "spark", isSuper: false };
const guard = vi.fn<Fn>(async () => ({ ok: true, actor: ACTOR }));
vi.mock("@/lib/actor", () => ({ requireAdmin: () => guard() }));
const ROW = { id: "7", topic: "Transit", projectIds: ["p1"], content: { intro: "", projects: {}, clients: {} }, updatedAt: "2026-12-10 12:00:00.123456+00" };
const db = {
  listOnePagers: vi.fn<Fn>(async () => [ROW]),
  getOnePager: vi.fn<Fn>(async () => ROW),
  createOnePager: vi.fn<Fn>(async () => ROW),
  updateOnePager: vi.fn<Fn>(async () => ROW),
  deleteOnePager: vi.fn<Fn>(async () => true),
};
vi.mock("@/lib/db", () => db);

const { GET, POST, DELETE } = await import("./route");
const url = (q = "") => `https://atlas.test/api/one-pager/saved${q}`;
const post = async (body: object) => {
  const r = await POST(new Request(url(), { method: "POST", body: JSON.stringify(body) }));
  return { status: r.status, j: await r.json() };
};
const BODY = { topic: "Transit", projectIds: ["p1"], content: { intro: "Hi", projects: { p1: "Text" }, clients: {} } };

describe("/api/one-pager/saved", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guard.mockResolvedValue({ ok: true, actor: ACTOR });
    db.getOnePager.mockResolvedValue(ROW);
    db.updateOnePager.mockResolvedValue(ROW);
    db.deleteOnePager.mockResolvedValue(true);
  });

  it("refuses anyone who is not an admin, and touches nothing", async () => {
    guard.mockResolvedValue({ ok: false, res: Response.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await GET(new Request(url()))).status).toBe(401);
    expect((await post(BODY)).status).toBe(401);
    expect((await DELETE(new Request(url("?id=7"), { method: "DELETE" }))).status).toBe(401);
    expect(db.createOnePager).not.toHaveBeenCalled();
    expect(db.deleteOnePager).not.toHaveBeenCalled();
  });

  it("lists and opens with the actor's scope; another team's id is a plain 404", async () => {
    await GET(new Request(url()));
    expect(db.listOnePagers).toHaveBeenCalledWith(ACTOR);
    db.getOnePager.mockResolvedValue(null);
    const r = await GET(new Request(url("?id=7")));
    expect(r.status).toBe(404);
    expect(db.getOnePager).toHaveBeenCalledWith(ACTOR, "7");
  });

  it("a non-numeric id never reaches the database", async () => {
    expect((await GET(new Request(url("?id=1;drop")))).status).toBe(404);
    expect((await DELETE(new Request(url("?id=abc"), { method: "DELETE" }))).status).toBe(404);
    expect(db.getOnePager).not.toHaveBeenCalled();
    expect(db.deleteOnePager).not.toHaveBeenCalled();
  });

  it("creates under the actor's team", async () => {
    const r = await post(BODY);
    expect(r.status).toBe(201);
    expect(db.createOnePager).toHaveBeenCalledWith(ACTOR, { topic: "Transit", projectIds: ["p1"], content: { intro: "Hi", projects: { p1: "Text" }, clients: {} } });
  });

  it("rejects a bad body before writing", async () => {
    expect((await post({ ...BODY, projectIds: [] })).status).toBe(400);
    expect(db.createOnePager).not.toHaveBeenCalled();
  });

  it("overwrites only with the version it opened: a teammate's newer save is a 409", async () => {
    db.updateOnePager.mockResolvedValue("stale");
    const r = await post({ ...BODY, id: "7", updatedAt: ROW.updatedAt });
    expect(r.status).toBe(409);
    expect(db.updateOnePager).toHaveBeenCalledWith(ACTOR, "7", ROW.updatedAt, expect.any(Object));
    db.updateOnePager.mockResolvedValue("missing");
    expect((await post({ ...BODY, id: "7", updatedAt: ROW.updatedAt })).status).toBe(404);
  });

  it("an overwrite without a usable updatedAt is a 400, not a cast error", async () => {
    expect((await post({ ...BODY, id: "7", updatedAt: "yesterday" })).status).toBe(400);
    expect((await post({ ...BODY, id: "7" })).status).toBe(400);
    expect(db.updateOnePager).not.toHaveBeenCalled();
  });

  it("delete of a gone or foreign record is a 404", async () => {
    db.deleteOnePager.mockResolvedValue(false);
    expect((await DELETE(new Request(url("?id=7"), { method: "DELETE" }))).status).toBe(404);
    expect(db.deleteOnePager).toHaveBeenCalledWith(ACTOR, "7");
  });
});
