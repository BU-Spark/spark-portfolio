// POST /api/approvals: "Not now" and its Undo / Put back, behind the project's team check.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const requireProject = vi.fn<Fn>(async () => ({ ok: true, actor: {} }));
vi.mock("@/lib/actor", () => ({ requireAdmin: vi.fn(), requireProject: (id: string) => requireProject(id) }));
const db = { dismissPublishPrompt: vi.fn<Fn>(async () => true), restorePublishPrompt: vi.fn<Fn>(async () => true) };
vi.mock("@/lib/db", () => db);
vi.mock("@/lib/queries/home", () => ({ loadHome: vi.fn() }));

const { POST } = await import("./route");
const post = async (body: object) => {
  const r = await POST(new Request("https://atlas.test/api/approvals", { method: "POST", body: JSON.stringify(body) }));
  return { status: r.status, j: await r.json() };
};

describe("POST /api/approvals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireProject.mockResolvedValue({ ok: true, actor: {} });
    db.restorePublishPrompt.mockResolvedValue(true);
  });

  it("puts a skipped row back", async () => {
    expect(await post({ action: "restore-publish", projectId: "p1" })).toEqual({ status: 200, j: { ok: true } });
    expect(requireProject).toHaveBeenCalledWith("p1");
    expect(db.restorePublishPrompt).toHaveBeenCalledWith("p1");
    expect(db.dismissPublishPrompt).not.toHaveBeenCalled();
  });

  it("another team's project is refused before anything is written", async () => {
    requireProject.mockResolvedValue({ ok: false, res: Response.json({ error: "Owned by CDS" }, { status: 403 }) });
    expect((await post({ action: "restore-publish", projectId: "p1" })).status).toBe(403);
    expect(db.restorePublishPrompt).not.toHaveBeenCalled();
  });

  it("nothing to put back (a teammate did, or a newer wrap-up started) is a 409", async () => {
    db.restorePublishPrompt.mockResolvedValue(false);
    const r = await post({ action: "restore-publish", projectId: "p1" });
    expect(r.status).toBe(409);
    expect(r.j.error).toMatch(/Nothing to put back/);
  });

  it("an unknown action is a 400", async () => {
    expect((await post({ action: "publish", projectId: "p1" })).status).toBe(400);
    expect(requireProject).not.toHaveBeenCalled();
  });
});
