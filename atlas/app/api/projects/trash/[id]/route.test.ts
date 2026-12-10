// Restore / undo merge / delete forever: admins only; the team checks live in the
// db functions (inside the transaction), the route maps their refusals.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const who = { email: "a@bu.edu", org: "spark", isSuper: false };
const actor = { requireAdmin: vi.fn<Fn>(async () => ({ ok: true, actor: who })) };
vi.mock("@/lib/actor", () => actor);
const db = { restoreFromTrash: vi.fn<Fn>(), deleteTrashForever: vi.fn<Fn>() };
vi.mock("@/lib/db", () => db);
const cache = { revalidateTag: vi.fn() };
vi.mock("next/cache", () => cache);

const { POST, DELETE } = await import("./route");
const call = async (fn: typeof POST, id = "7") => {
  const res = await fn(new Request("https://atlas.test/x", { method: "POST" }), { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};

describe("/api/projects/trash/[id]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("not signed in as an admin: refused before anything is looked up", async () => {
    actor.requireAdmin.mockResolvedValueOnce({ ok: false, res: Response.json({ error: "no" }, { status: 401 }) });
    expect((await call(POST)).status).toBe(401);
    actor.requireAdmin.mockResolvedValueOnce({ ok: false, res: Response.json({ error: "no" }, { status: 403 }) });
    expect((await call(DELETE)).status).toBe(403);
    expect(db.restoreFromTrash).not.toHaveBeenCalled();
    expect(db.deleteTrashForever).not.toHaveBeenCalled();
  });

  it("a non-numeric id is a 400", async () => {
    expect((await call(POST, "1 OR 1=1")).status).toBe(400);
    expect(db.restoreFromTrash).not.toHaveBeenCalled();
  });

  it("restores with the signed-in actor and refreshes the gallery cache", async () => {
    db.restoreFromTrash.mockResolvedValueOnce({ ok: true, kind: "delete", projectId: "p1", title: "T", survivorId: null });
    expect(await call(POST)).toEqual({ status: 200, body: { ok: true, kind: "delete", projectId: "p1", title: "T", survivorId: null } });
    expect(db.restoreFromTrash).toHaveBeenCalledWith(7, who);
    expect(cache.revalidateTag).toHaveBeenCalled();
  });

  it("maps refusals: another team 403, gone 404, taken/edited 409; cache untouched", async () => {
    for (const [reason, status] of [["forbidden", 403], ["missing", 404], ["taken", 409], ["edited", 409], ["survivor-gone", 409]] as const) {
      db.restoreFromTrash.mockResolvedValueOnce({ ok: false, reason, detail: reason === "taken" ? "x" : undefined });
      const r = await call(POST);
      expect(r.status).toBe(status);
      expect(r.body.error).toBeTruthy();
    }
    expect(cache.revalidateTag).not.toHaveBeenCalled();
  });

  it("delete forever: ok, another team 403, already gone 404", async () => {
    db.deleteTrashForever.mockResolvedValueOnce("ok").mockResolvedValueOnce("forbidden").mockResolvedValueOnce("missing");
    expect((await call(DELETE)).status).toBe(200);
    expect((await call(DELETE)).status).toBe(403);
    expect((await call(DELETE)).status).toBe(404);
    expect(db.deleteTrashForever).toHaveBeenCalledWith(7, who);
  });
});
