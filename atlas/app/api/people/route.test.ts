// POST /api/people merge + undo-merge: who may, input checks, and refusals passed through.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const deny = (status: number) => ({ ok: false, res: Response.json({ error: "no" }, { status }) });
const actor = {
  requireAdmin: vi.fn<Fn>(async () => ({ ok: true, actor: { email: "a@bu.edu" } })),
  requireSuper: vi.fn<Fn>(async () => ({ ok: true, actor: { email: "a@bu.edu" } })),
};
vi.mock("@/lib/actor", () => actor);
const db = {
  mergePeople: vi.fn<Fn>(async () => "7"),
  undoPersonMerge: vi.fn<Fn>(async () => ({ ok: true, sourceId: "3", sourceName: "Dan Oh", rolesBack: 2 })),
  listPeople: vi.fn(), updatePerson: vi.fn(), deletePerson: vi.fn(), getPersonTimeline: vi.fn(), addPerson: vi.fn(),
};
vi.mock("@/lib/db", () => db);

const { POST } = await import("./route");
const post = async (body: unknown) => {
  const res = await POST(new Request("https://atlas.test/x", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, j: await res.json() };
};

describe("POST /api/people merge / undo-merge", () => {
  beforeEach(() => vi.clearAllMocks());

  it("merge records who merged and returns the merge id for Undo", async () => {
    expect(await post({ action: "merge", sourceId: 3, targetId: 4 })).toEqual({ status: 200, j: { ok: true, mergeId: "7" } });
    expect(db.mergePeople).toHaveBeenCalledWith(3, 4, "a@bu.edu");
  });

  it("any admin may undo (same guard as merge)", async () => {
    const r = await post({ action: "undo-merge", mergeId: 7 });
    expect(r).toEqual({ status: 200, j: { ok: true, sourceId: "3", sourceName: "Dan Oh", rolesBack: 2 } });
    expect(db.undoPersonMerge).toHaveBeenCalledWith(7, "a@bu.edu");
  });

  it("a non-admin is refused and nothing is undone", async () => {
    actor.requireAdmin.mockResolvedValueOnce(deny(403));
    expect((await post({ action: "undo-merge", mergeId: 7 })).status).toBe(403);
    expect(db.undoPersonMerge).not.toHaveBeenCalled();
  });

  it("rejects a missing or bad merge id", async () => {
    for (const mergeId of [undefined, 0, -1, 1.5, "x"]) {
      expect((await post({ action: "undo-merge", mergeId })).status).toBe(400);
    }
    expect(db.undoPersonMerge).not.toHaveBeenCalled();
  });

  it("passes the db's 409/404 and its message through", async () => {
    db.undoPersonMerge.mockResolvedValueOnce({ ok: false, status: 409, error: "Dana's other names changed after the merge" });
    expect(await post({ action: "undo-merge", mergeId: 7 })).toEqual({ status: 409, j: { error: "Dana's other names changed after the merge" } });
    db.undoPersonMerge.mockResolvedValueOnce({ ok: false, status: 404, error: "That merge isn't in Atlas." });
    expect((await post({ action: "undo-merge", mergeId: 7 })).status).toBe(404);
  });
});
