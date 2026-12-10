// POST /api/closeout/[token]/reopen: who may reopen a signed-off wrap-up, and the races.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const loadCloseout = vi.fn<Fn>();
vi.mock("@/lib/closeout-review", () => ({ loadCloseout: (t: string) => loadCloseout(t) }));
const db = { reopenApprovedCloseout: vi.fn<Fn>(async () => true) };
vi.mock("@/lib/db", () => db);

const { POST } = await import("./route");

const reopen = async () => {
  const res = (await POST(new Request("https://atlas.test/x", { method: "POST" }), { params: Promise.resolve({ token: "T" }) }))!;
  return { status: res.status, j: await res.json() };
};
const closeout = (over: Record<string, unknown> = {}) => ({ canApprove: true, leadName: "M. Chen", request: { status: "approved" }, ...over });

describe("POST /api/closeout/[token]/reopen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.reopenApprovedCloseout.mockResolvedValue(true);
  });

  it("the chosen lead (or a super) reopens a signed-off wrap-up", async () => {
    loadCloseout.mockResolvedValue(closeout());
    expect(await reopen()).toEqual({ status: 200, j: { ok: true } });
    expect(db.reopenApprovedCloseout).toHaveBeenCalledWith("T");
  });

  it("anyone else on the team is refused, and nothing is written", async () => {
    loadCloseout.mockResolvedValue(closeout({ canApprove: false }));
    const r = await reopen();
    expect(r.status).toBe(403);
    expect(r.j.error).toMatch(/M\. Chen/);
    expect(db.reopenApprovedCloseout).not.toHaveBeenCalled();
  });

  it("only a signed-off wrap-up can be reopened", async () => {
    loadCloseout.mockResolvedValue(closeout({ request: { status: "submitted" } }));
    expect((await reopen()).status).toBe(409);
    expect(db.reopenApprovedCloseout).not.toHaveBeenCalled();
  });

  it("a reopen or delete that lands first is a 409, not a success", async () => {
    loadCloseout.mockResolvedValue(closeout());
    db.reopenApprovedCloseout.mockResolvedValue(false);
    expect((await reopen()).status).toBe(409);
  });

  it("passes through loadCloseout's own refusal (wrong team, unknown token)", async () => {
    loadCloseout.mockResolvedValue({ res: Response.json({ error: "Close-out not found" }, { status: 404 }) });
    expect((await reopen()).status).toBe(404);
  });
});
