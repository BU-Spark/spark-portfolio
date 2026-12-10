// Change program lead: only to a listed lead, never after sign-off, and the new
// lead is told (best-effort) without a resubmit telling them again.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the routes are the typed side
type Fn = (...a: any[]) => any;
import { coerceDraft } from "@/lib/closeout";

const loadCloseout = vi.fn<Fn>();
vi.mock("@/lib/closeout-review", () => ({ loadCloseout: (t: string) => loadCloseout(t) }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { name: "Session Name" } }) }));
const db = {
  claimLeadNotice: vi.fn<Fn>(async () => true),
  getProgramLeads: vi.fn<Fn>(async () => [
    { name: "M. Chen", email: "mchen@bu.edu" },
    { name: "J. Okafor", email: "jo@bu.edu" },
  ]),
};
vi.mock("@/lib/db", () => db);
const setCloseoutLead = vi.fn<Fn>(async () => "submitted");
vi.mock("@/lib/queries/closeout-lead", () => ({ setCloseoutLead: (...a: unknown[]) => setCloseoutLead(...a) }));
const email = { emailConfigured: vi.fn<Fn>(() => true), sendWrapUpNotice: vi.fn<Fn>(async () => ({ sent: true })) };
vi.mock("@/lib/email", () => email);

const { POST } = await import("./route");
const change = async (body: unknown) => {
  const res = (await POST(new Request("https://atlas.test/x", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ token: "T" }),
  }))!;
  return { status: res.status, body: await res.json() };
};
const closeout = {
  actor: { email: "mchen@bu.edu" },
  request: { programLead: "old@bu.edu", term: "Fall 2026", recipient: "pm@bu.edu" },
  project: { title: "Fenway Cares: Volunteer Map", runs: [{ term: "Fall 2026", pm: "G. Mensah" }] },
  draft: coerceDraft({}),
};

describe("POST /api/closeout/[token]/lead", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadCloseout.mockResolvedValue(closeout);
    email.emailConfigured.mockReturnValue(true);
  });

  it("changes the lead and emails them that the wrap-up is waiting", async () => {
    const r = await change({ lead: " JO@bu.edu " });
    expect(r).toEqual({ status: 200, body: { ok: true, programLead: "jo@bu.edu", leadName: "J. Okafor", emailed: true, to: "jo@bu.edu" } });
    expect(setCloseoutLead).toHaveBeenCalledWith("T", "jo@bu.edu");
    expect(db.claimLeadNotice).toHaveBeenCalledWith("T");
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({
      kind: "leadChanged",
      to: "jo@bu.edu",
      url: "https://atlas.test/admin/closeout/T",
      toName: "J. Okafor",
      fromName: "M. Chen",
      pmName: "G. Mensah",
      waiting: true,
    });
  });

  it("refuses anyone not on the program-lead list", async () => {
    expect((await change({ lead: "rando@bu.edu" })).status).toBe(400);
    expect((await change({})).status).toBe(400);
    expect(setCloseoutLead).not.toHaveBeenCalled();
  });

  it("refuses after sign-off", async () => {
    setCloseoutLead.mockResolvedValueOnce(null);
    expect((await change({ lead: "jo@bu.edu" })).status).toBe(409);
    expect(email.sendWrapUpNotice).not.toHaveBeenCalled();
  });

  it("still with the PM: emails without claiming the notice (submit claims it)", async () => {
    setCloseoutLead.mockResolvedValueOnce("open");
    await change({ lead: "jo@bu.edu" });
    expect(db.claimLeadNotice).not.toHaveBeenCalled();
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({ waiting: false });
  });

  it("the same lead is a no-op; email off still changes it", async () => {
    expect((await change({ lead: "old@bu.edu" })).status).toBe(400); // not a listed lead
    loadCloseout.mockResolvedValue({ ...closeout, request: { ...closeout.request, programLead: "jo@bu.edu" } });
    expect((await change({ lead: "jo@bu.edu" })).body).toMatchObject({ unchanged: true, emailed: false });
    loadCloseout.mockResolvedValue(closeout);
    email.emailConfigured.mockReturnValue(false);
    expect((await change({ lead: "jo@bu.edu" })).body).toMatchObject({ ok: true, emailed: false, reason: "email is not configured" });
    expect(setCloseoutLead).toHaveBeenCalledTimes(1);
  });
});
