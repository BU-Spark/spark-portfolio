// POST /api/closeout (the board's Send / Remind): the 24-hour gate and where a
// reminder goes. The pure rules are in lib/wrapups.test.ts.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const HOUR = 3_600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
const inDays = (d: number) => new Date(Date.now() + d * 24 * HOUR).toISOString();

const db = {
  getProjectsForList: vi.fn<Fn>(async () => [{ id: "p1", title: "Client: App", ownerOrg: "spark", runs: [{ term: "Fall 2026", pm: "Pat PM" }] }]),
  getPeopleMap: vi.fn<Fn>(async () => new Map([["pat pm", { id: 7, email: "pat@bu.edu" }]])),
  getProgramLeads: vi.fn<Fn>(async () => []),
  listCloseoutRequests: vi.fn<Fn>(async () => []),
  createCloseoutRequest: vi.fn<Fn>(async () => ({ token: "NEW", expiresAt: inDays(14) })),
  renewCloseoutRequest: vi.fn<Fn>(async () => ({ expiresAt: inDays(14) })),
  markUploadRequestEmailed: vi.fn<Fn>(async () => {}),
};
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => db);
const ADMIN = { id: 2, email: "admin@bu.edu", org: "spark", isSuper: false };
vi.mock("@/lib/actor", () => ({
  requireAdmin: async () => ({ ok: true, actor: ADMIN }),
  requireProjects: async () => ({ ok: true, actor: ADMIN }),
}));
const sendUploadInvites = vi.fn<Fn>(async (invites: unknown[]) => invites.map(() => ({ sent: true })));
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<object>()),
  emailConfigured: () => true,
  sendUploadInvites: (...a: unknown[]) => sendUploadInvites(...a),
}));

const { POST } = await import("./route");

const post = (remind: boolean) =>
  POST(new Request("https://atlas.test/api/closeout", { method: "POST", body: JSON.stringify({ term: "Fall 2026", projectIds: ["p1"], remind }) }));
const open = (over: object) => ({
  token: "LIVE", projectId: "p1", kind: "closeout", status: "open", expiresAt: inDays(7),
  emailedAt: null, emailedTo: null, startedBy: null, reviewedAt: null, ...over,
});

describe("POST /api/closeout", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a link emailed in the last 24 hours is skipped server-side, whatever the tab showed", async () => {
    db.listCloseoutRequests.mockResolvedValueOnce([open({ emailedAt: ago(2), emailedTo: "pat@bu.edu" })]);
    const d = await (await post(true)).json();
    expect(sendUploadInvites).toHaveBeenCalledWith([]);
    expect(d.results[0]).toMatchObject({ sent: false, reason: "emailed in the last 24 hours" });
  });

  it("after 24 hours the reminder goes where the last email went, with reminder wording", async () => {
    db.listCloseoutRequests.mockResolvedValueOnce([open({ emailedAt: ago(25), emailedTo: "other@bu.edu" })]);
    const d = await (await post(true)).json();
    expect(sendUploadInvites).toHaveBeenCalledOnce();
    expect(sendUploadInvites.mock.calls[0][0][0]).toMatchObject({ to: "other@bu.edu", reminder: true });
    expect(db.createCloseoutRequest).not.toHaveBeenCalled();
    expect(d.sent).toBe(1);
  });

  it("a PM-started link never emailed: the reminder goes to whoever started it", async () => {
    db.listCloseoutRequests.mockResolvedValueOnce([open({ startedBy: "starter@bu.edu", emailedAt: null })]);
    await post(true);
    expect(sendUploadInvites.mock.calls[0][0][0]).toMatchObject({ to: "starter@bu.edu" });
  });

  it("Resend on an expired link held by the PM on file renews the same row (draft kept)", async () => {
    db.listCloseoutRequests.mockResolvedValueOnce([open({ expiresAt: ago(1), emailedAt: ago(2), emailedTo: "Pat@bu.edu" })]);
    const d = await (await post(false)).json();
    expect(db.renewCloseoutRequest).toHaveBeenCalledWith("LIVE");
    expect(db.createCloseoutRequest).not.toHaveBeenCalled();
    expect(sendUploadInvites.mock.calls[0][0][0]).toMatchObject({ to: "pat@bu.edu", url: "https://atlas.test/contribute/LIVE", reminder: false });
    expect(d.sent).toBe(1);
  });

  it("Resend on an expired link held by an address no longer on file mints a fresh link to the current PM", async () => {
    db.listCloseoutRequests.mockResolvedValueOnce([open({ expiresAt: ago(1), emailedAt: ago(2), emailedTo: "old@bu.edu" })]);
    const d = await (await post(false)).json();
    expect(db.renewCloseoutRequest).not.toHaveBeenCalled();
    expect(db.createCloseoutRequest).toHaveBeenCalledWith("p1", "pat@bu.edu", "Fall 2026");
    expect(sendUploadInvites.mock.calls[0][0][0]).toMatchObject({ to: "pat@bu.edu", url: "https://atlas.test/contribute/NEW" });
    expect(d.sent).toBe(1);
  });

  it("an expired link that moved on before the renew (renewed, submitted, deleted) is not emailed", async () => {
    db.listCloseoutRequests.mockResolvedValueOnce([open({ expiresAt: ago(1), recipient: "pat@bu.edu" })]);
    db.renewCloseoutRequest.mockResolvedValueOnce(null);
    const d = await (await post(false)).json();
    expect(sendUploadInvites).toHaveBeenCalledWith([]);
    expect(db.createCloseoutRequest).not.toHaveBeenCalled();
    expect(d.results[0]).toMatchObject({ sent: false, reason: "it changed in the meantime; reload" });
  });

  it("a first send (no link yet) mints one and goes to the PM on file", async () => {
    await post(false);
    expect(db.createCloseoutRequest).toHaveBeenCalledWith("p1", "pat@bu.edu", "Fall 2026");
    expect(sendUploadInvites.mock.calls[0][0][0]).toMatchObject({ to: "pat@bu.edu", reminder: false });
  });
});
