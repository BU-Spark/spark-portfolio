// The suggester's own list and Withdraw: scoped to the session email, one answer
// for every failure so another person's suggestion ids can't be probed.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const session = { current: { user: { email: " HWU@bu.edu " } } as { user: { email: string } } | null };
vi.mock("@/auth", () => ({ auth: async () => session.current }));
const db = {
  getProjectForViewer: vi.fn<Fn>(),
  createSuggestion: vi.fn<Fn>(),
  countPendingSuggestions: vi.fn<Fn>(),
  getGallerySettings: vi.fn<Fn>(),
  listOwnPendingSuggestions: vi.fn<Fn>(async () => [{ id: 3, createdAt: "2026-12-01", fields: ["blurb"] }]),
  withdrawSuggestion: vi.fn<Fn>(async () => true),
};
vi.mock("@/lib/db", () => db);

const { GET, DELETE } = await import("./route");
const del = (body: unknown) =>
  DELETE(new Request("https://atlas.test/api/suggest", { method: "DELETE", body: JSON.stringify(body) }));

describe("/api/suggest — your suggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.current = { user: { email: " HWU@bu.edu " } };
  });

  it("signed out: 401 on both, nothing read or written", async () => {
    session.current = null;
    expect((await GET(new Request("https://atlas.test/api/suggest?projectId=p1"))).status).toBe(401);
    expect((await del({ id: 3 })).status).toBe(401);
    expect(db.listOwnPendingSuggestions).not.toHaveBeenCalled();
    expect(db.withdrawSuggestion).not.toHaveBeenCalled();
  });

  it("GET lists only the session's own, by normalised email", async () => {
    const r = await (await GET(new Request("https://atlas.test/api/suggest?projectId=p1"))).json();
    expect(db.listOwnPendingSuggestions).toHaveBeenCalledWith("p1", "hwu@bu.edu");
    expect(r.suggestions).toEqual([{ id: 3, createdAt: "2026-12-01", fields: ["blurb"] }]);
  });

  it("DELETE withdraws as the session email, never one from the body", async () => {
    const res = await del({ id: 3, email: "someone-else@bu.edu" });
    expect(res.status).toBe(200);
    expect(db.withdrawSuggestion).toHaveBeenCalledWith(3, "hwu@bu.edu");
  });

  it("not yours / gone / already decided: the same 409", async () => {
    db.withdrawSuggestion.mockResolvedValueOnce(false);
    const res = await del({ id: 99 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/isn't waiting for review/);
  });

  it("a bad id is a 400", async () => {
    expect((await del({ id: "x" })).status).toBe(400);
    expect(db.withdrawSuggestion).not.toHaveBeenCalled();
  });
});
