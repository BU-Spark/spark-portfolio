// POST /api/upload-requests/email: the 24-hour gate shots mode's Remind relies on.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const db = {
  listUploadRequests: vi.fn<Fn>(),
  getProjectAdmin: vi.fn<Fn>(async () => ({ id: "p1", title: "Client: App", pm: "Pat PM" })),
  getPeopleMap: vi.fn<Fn>(async () => new Map([["pat pm", { email: "pat@bu.edu" }]])),
  markUploadRequestEmailed: vi.fn<Fn>(async () => {}),
};
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => db);
vi.mock("@/lib/actor", () => ({
  requireAdmin: async () => ({ ok: true, actor: { id: 1, email: "a@bu.edu", org: "spark", isSuper: false } }),
  requireProject: async () => ({ ok: true }),
}));
const sendUploadInvite = vi.fn<Fn>(async () => ({ sent: true }));
const sendUploadInvites = vi.fn<Fn>(async (i: unknown[]) => i.map(() => ({ sent: true })));
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<object>()),
  emailConfigured: () => true,
  sendUploadInvite: (...a: unknown[]) => sendUploadInvite(...a),
  sendUploadInvites: (...a: unknown[]) => sendUploadInvites(...a),
}));

const { POST } = await import("./route");
const post = (body: object) =>
  POST(new Request("https://atlas.test/api/upload-requests/email", { method: "POST", body: JSON.stringify(body) }));
const link = (emailedAt: string | null, emailedTo: string | null = "pat@bu.edu") =>
  [{ token: "T", projectId: "p1", expiresAt: ago(-100), emailedAt, emailedTo }];

describe("POST /api/upload-requests/email — 24-hour gate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("single: the same address again inside 24 hours is refused", async () => {
    db.listUploadRequests.mockResolvedValue(link(ago(1)));
    expect((await post({ projectId: "p1", email: "PAT@bu.edu" })).status).toBe(429);
    expect(sendUploadInvite).not.toHaveBeenCalled();
  });

  it("single: a different address still goes (a corrected email)", async () => {
    db.listUploadRequests.mockResolvedValue(link(ago(1)));
    expect((await post({ projectId: "p1", email: "new@bu.edu" })).status).toBe(200);
    expect(sendUploadInvite).toHaveBeenCalledOnce();
  });

  it("single: after 24 hours the same address goes", async () => {
    db.listUploadRequests.mockResolvedValue(link(ago(25)));
    expect((await post({ projectId: "p1", email: "pat@bu.edu" })).status).toBe(200);
  });

  it("bulk: a link emailed inside 24 hours is skipped with a reason", async () => {
    db.listUploadRequests.mockResolvedValue(link(ago(1)));
    const d = await (await post({ projectIds: ["p1"] })).json();
    expect(sendUploadInvites).toHaveBeenCalledWith([]);
    expect(d.results[0]).toMatchObject({ sent: false, reason: "emailed in the last 24 hours" });
  });

  it("bulk: a never-emailed link goes to the PM on file", async () => {
    db.listUploadRequests.mockResolvedValue(link(null, null));
    const d = await (await post({ projectIds: ["p1"] })).json();
    expect(d.sent).toBe(1);
  });
});
