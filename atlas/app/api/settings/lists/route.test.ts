// POST /api/settings/lists: who may change vocabulary on projects, input checks, races.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const actor = {
  requireAdmin: vi.fn<Fn>(async () => ({ ok: true })),
  requireSuper: vi.fn<Fn>(async () => ({ ok: true })),
};
vi.mock("@/lib/actor", () => actor);
const db = { applyVocabChanges: vi.fn<Fn>() };
vi.mock("@/lib/db", () => db);
vi.mock("@/lib/queries/settings", () => ({ vocabUsage: async () => ({}) }));
vi.mock("next/cache", () => ({ revalidateTag: () => {} }));

const { POST } = await import("./route");
const post = async (body: unknown) => {
  const res = await POST(new Request("https://atlas.test/x", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, j: await res.json() };
};
const deny = (status: number) => ({ ok: false, res: Response.json({ error: "no" }, { status }) });

describe("POST /api/settings/lists", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.applyVocabChanges.mockResolvedValue({ ok: true, counts: [3, 2], projects: 4 });
  });

  it("applies renames, replacements and removals together and reports the counts", async () => {
    const changes = [
      { list: "topics", from: "Health", to: "Healthcare" },
      { list: "clientTypes", from: "Startup", to: null },
    ];
    const r = await post({ changes });
    expect(r.status).toBe(200);
    expect(db.applyVocabChanges).toHaveBeenCalledWith(changes);
    expect(r.j).toEqual({ ok: true, changed: [{ ...changes[0], projects: 3 }, { ...changes[1], projects: 2 }], projects: 4 });
  });

  it("still accepts the old { renames } body", async () => {
    db.applyVocabChanges.mockResolvedValue({ ok: true, counts: [1], projects: 1 });
    expect((await post({ renames: [{ list: "topics", from: "A", to: "B" }] })).status).toBe(200);
  });

  it("only a super admin may, and nothing is written otherwise", async () => {
    actor.requireSuper.mockResolvedValueOnce(deny(403));
    expect((await post({ changes: [{ list: "topics", from: "A", to: null }] })).status).toBe(403);
    expect(db.applyVocabChanges).not.toHaveBeenCalled();
  });

  it("refuses unknown lists, blank or unchanged names, and the same value twice", async () => {
    for (const changes of [
      [{ list: "programs", from: "A", to: "B" }],
      [{ list: "topics", from: " ", to: "B" }],
      [{ list: "topics", from: "A", to: " " }],
      [{ list: "topics", from: "A", to: "A" }],
      [{ list: "topics", from: "A", to: "B" }, { list: "topics", from: "A", to: null }],
    ]) {
      expect((await post({ changes })).status).toBe(400);
    }
    expect(db.applyVocabChanges).not.toHaveBeenCalled();
  });

  it("a list changed by someone else meanwhile is a 409 and nothing changed", async () => {
    db.applyVocabChanges.mockResolvedValue({ ok: false, value: "Health" });
    const r = await post({ changes: [{ list: "topics", from: "Health", to: null }] });
    expect(r.status).toBe(409);
    expect(r.j.error).toMatch(/no projects were changed/);
  });
});
