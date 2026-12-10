// POST /api/closeout/lead: who may change a wrap-up's sign-off lead, the stale
// guard, creating a link for a not-started row, and the new lead's one email.
// setCloseoutLead's SQL is exercised against Postgres in lib/db.closeout.test.ts.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const ADMIN = { id: 2, email: "admin@bu.edu", org: "spark", isSuper: false };
const LEADS = [
  { name: "Lead One", email: "one@bu.edu" },
  { name: "Lead Two", email: "two@bu.edu" },
];

const db = {
  getProgramLeads: vi.fn<Fn>(async () => LEADS),
  getUploadRequest: vi.fn<Fn>(),
  getProjectAdmin: vi.fn<Fn>(async () => ({ id: "p1", title: "Client: App", runs: [{ term: "Fall 2026" }] })),
  listCloseoutRequests: vi.fn<Fn>(async () => []),
  createCloseoutRequest: vi.fn<Fn>(async () => ({ token: "NEW" })),
  claimLeadNotice: vi.fn<Fn>(async () => true),
};
vi.mock("@/lib/db", () => db);
const guard = { actor: ADMIN };
vi.mock("@/lib/actor", () => ({
  requireAdmin: async () => ({ ok: true, actor: guard.actor }),
  requireProject: async () => ({ ok: true, actor: guard.actor }),
}));
const setCloseoutLead = vi.fn<Fn>(async () => true);
vi.mock("@/lib/queries/wrapups", () => ({ setCloseoutLead: (...a: unknown[]) => setCloseoutLead(...a) }));
const sendWrapUpNotice = vi.fn<Fn>(async () => ({ sent: true }));
vi.mock("@/lib/email", () => ({ emailConfigured: () => true, sendWrapUpNotice: (...a: unknown[]) => sendWrapUpNotice(...a) }));

const { POST } = await import("./route");

const post = (body: object) =>
  POST(new Request("https://atlas.test/api/closeout/lead", { method: "POST", body: JSON.stringify(body) }));
const req = (over: object = {}) => ({ token: "T", kind: "closeout", projectId: "p1", status: "open", programLead: null, term: "Fall 2026", ...over });

describe("POST /api/closeout/lead", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guard.actor = ADMIN;
    setCloseoutLead.mockResolvedValue(true);
  });

  it("refuses a lead who is not on the Settings list", async () => {
    const res = await post({ token: "T", lead: "someone@bu.edu" });
    expect(res.status).toBe(400);
    expect(setCloseoutLead).not.toHaveBeenCalled();
  });

  it("an admin who is not the named lead cannot hand a submitted wrap-up on (403)", async () => {
    db.getUploadRequest.mockResolvedValue(req({ status: "submitted", programLead: "one@bu.edu" }));
    const res = await post({ token: "T", lead: "two@bu.edu" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("Lead One");
    expect(setCloseoutLead).not.toHaveBeenCalled();
    expect(sendWrapUpNotice).not.toHaveBeenCalled();
  });

  it("the named lead can hand it on; the new lead is emailed once", async () => {
    guard.actor = { ...ADMIN, email: "one@bu.edu" };
    db.getUploadRequest.mockResolvedValue(req({ status: "submitted", programLead: "one@bu.edu" }));
    const res = await post({ token: "T", lead: "two@bu.edu" });
    expect(res.status).toBe(200);
    expect(setCloseoutLead).toHaveBeenCalledWith("T", "two@bu.edu", "submitted");
    expect(sendWrapUpNotice).toHaveBeenCalledOnce();
    expect(sendWrapUpNotice.mock.calls[0][0]).toMatchObject({ kind: "submitted", to: "two@bu.edu" });
    expect((await res.json()).leadEmailed).toBe(true);
  });

  it("no second email when the notice was already claimed for this lead", async () => {
    guard.actor = { ...ADMIN, isSuper: true };
    db.getUploadRequest.mockResolvedValue(req({ status: "submitted", programLead: "one@bu.edu" }));
    db.claimLeadNotice.mockResolvedValueOnce(false);
    expect((await post({ token: "T", lead: "two@bu.edu" })).status).toBe(200);
    expect(sendWrapUpNotice).not.toHaveBeenCalled();
  });

  it("a submitted wrap-up can't be left with no lead", async () => {
    guard.actor = { ...ADMIN, isSuper: true };
    db.getUploadRequest.mockResolvedValue(req({ status: "submitted", programLead: "one@bu.edu" }));
    expect((await post({ token: "T", lead: "" })).status).toBe(400);
  });

  it("signed off: 409, nothing written", async () => {
    guard.actor = { ...ADMIN, isSuper: true };
    db.getUploadRequest.mockResolvedValue(req({ status: "approved" }));
    expect((await post({ token: "T", lead: "two@bu.edu" })).status).toBe(409);
    expect(setCloseoutLead).not.toHaveBeenCalled();
  });

  it("stale: the row moved on since the permission check, so 409 and no email", async () => {
    db.getUploadRequest.mockResolvedValue(req({ status: "open" }));
    setCloseoutLead.mockResolvedValue(false);
    expect((await post({ token: "T", lead: "two@bu.edu" })).status).toBe(409);
    expect(sendWrapUpNotice).not.toHaveBeenCalled();
  });

  it("an open wrap-up: any admin of the team may fix the PM's choice, nobody is emailed", async () => {
    db.getUploadRequest.mockResolvedValue(req({ status: "open" }));
    expect((await post({ token: "T", lead: "two@bu.edu" })).status).toBe(200);
    expect(setCloseoutLead).toHaveBeenCalledWith("T", "two@bu.edu", "open");
    expect(sendWrapUpNotice).not.toHaveBeenCalled();
  });

  it("a not-started row gets a link created (nobody emailed), then the lead set", async () => {
    db.getUploadRequest.mockResolvedValue(req({ token: "NEW", status: "open" }));
    const res = await post({ term: "Fall 2026", projectId: "p1", lead: "one@bu.edu" });
    expect(res.status).toBe(200);
    expect(db.createCloseoutRequest).toHaveBeenCalledWith("p1", null, "Fall 2026");
    expect(setCloseoutLead).toHaveBeenCalledWith("NEW", "one@bu.edu", "open");
    expect(sendWrapUpNotice).not.toHaveBeenCalled();
  });

  it("a not-started row reuses the semester's existing link instead of minting a second", async () => {
    db.listCloseoutRequests.mockResolvedValueOnce([{ projectId: "p1", token: "OLD" }]);
    db.getUploadRequest.mockResolvedValue(req({ token: "OLD", status: "open" }));
    expect((await post({ term: "Fall 2026", projectId: "p1", lead: "one@bu.edu" })).status).toBe(200);
    expect(db.createCloseoutRequest).not.toHaveBeenCalled();
    expect(setCloseoutLead).toHaveBeenCalledWith("OLD", "one@bu.edu", "open");
  });

  it("a project without that semester is refused", async () => {
    db.getProjectAdmin.mockResolvedValueOnce({ id: "p1", title: "x", runs: [{ term: "Spring 2026" }] });
    expect((await post({ term: "Fall 2026", projectId: "p1", lead: "one@bu.edu" })).status).toBe(400);
    expect(db.createCloseoutRequest).not.toHaveBeenCalled();
  });

  it("a PM-started row of another team is not found", async () => {
    db.getUploadRequest.mockResolvedValue(req({ projectId: null, org: "cds" }));
    expect((await post({ token: "T", lead: "one@bu.edu" })).status).toBe(404);
    expect(setCloseoutLead).not.toHaveBeenCalled();
  });
});
