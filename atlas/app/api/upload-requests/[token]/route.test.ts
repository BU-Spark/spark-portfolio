// Cancelling a screenshot request: same team as the project, open requests only.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const deny = (status: number) => ({ ok: false, res: Response.json({ error: "no" }, { status }) });
const actor = {
  requireAdmin: vi.fn<Fn>(async () => ({ ok: true, actor: { email: "a@bu.edu" } })),
  requireProject: vi.fn<Fn>(async () => ({ ok: true, actor: { email: "a@bu.edu" } })),
};
vi.mock("@/lib/actor", () => actor);
const db = {
  getUploadRequest: vi.fn<Fn>(),
  deleteUploadRequest: vi.fn<Fn>(async () => true),
};
vi.mock("@/lib/db", () => db);

const { DELETE } = await import("./route");
const cancel = async () => {
  const res = await DELETE(new Request("https://atlas.test/x", { method: "DELETE" }), { params: Promise.resolve({ token: "T" }) });
  return { status: res.status, body: await res.json() };
};
const row = (r: Record<string, unknown> = {}) => ({ token: "T", kind: "screenshots", projectId: "p1", status: "open", ...r });

describe("DELETE /api/upload-requests/[token]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.getUploadRequest.mockResolvedValue(row());
  });

  it("cancels an open request after checking the project's team", async () => {
    expect(await cancel()).toEqual({ status: 200, body: { ok: true } });
    expect(actor.requireProject).toHaveBeenCalledWith("p1");
    expect(db.deleteUploadRequest).toHaveBeenCalledWith("T");
  });

  it("not signed in: refused before the token is looked up", async () => {
    actor.requireAdmin.mockResolvedValueOnce(deny(401));
    expect((await cancel()).status).toBe(401);
    expect(db.getUploadRequest).not.toHaveBeenCalled();
  });

  it("another team's project: refused, nothing deleted", async () => {
    actor.requireProject.mockResolvedValueOnce(deny(403));
    expect((await cancel()).status).toBe(403);
    expect(db.deleteUploadRequest).not.toHaveBeenCalled();
  });

  it("unknown token or a wrap-up: 404", async () => {
    db.getUploadRequest.mockResolvedValueOnce(null);
    expect((await cancel()).status).toBe(404);
    db.getUploadRequest.mockResolvedValueOnce(row({ kind: "closeout" }));
    expect((await cancel()).status).toBe(404);
    expect(db.deleteUploadRequest).not.toHaveBeenCalled();
  });

  it("submitted or approved: 409, nothing deleted", async () => {
    db.getUploadRequest.mockResolvedValueOnce(row({ status: "submitted" }));
    expect((await cancel()).status).toBe(409);
    db.getUploadRequest.mockResolvedValueOnce(row({ status: "approved" }));
    expect((await cancel()).status).toBe(409);
    expect(db.deleteUploadRequest).not.toHaveBeenCalled();
  });

  it("PM submitted in between: 409", async () => {
    db.deleteUploadRequest.mockResolvedValueOnce(false);
    expect((await cancel()).status).toBe(409);
  });
});
