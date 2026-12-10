// Change program lead: who may be picked, the 400/409 answers, and the
// "You're now the program lead" email (claimed once, never blocking).
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

const loadCloseout = vi.fn<Fn>();
vi.mock("@/lib/closeout-review", () => ({ loadCloseout: (t: string) => loadCloseout(t) }));
const db = { claimLeadNotice: vi.fn<Fn>(async () => true) };
vi.mock("@/lib/db", () => db);
const q = { setWrapUpLead: vi.fn<Fn>(async () => true) };
vi.mock("@/lib/queries/review", () => q);
const email = { emailConfigured: vi.fn<Fn>(() => true), sendWrapUpNotice: vi.fn<Fn>(async () => ({ sent: true })) };
vi.mock("@/lib/email", () => email);

const { POST } = await import("./route");

const leads = [{ email: "old@bu.edu", name: "Old Lead" }, { email: "new@bu.edu", name: "New Lead" }, { email: "me@bu.edu", name: "Me Admin" }];
const closeout = () => ({
  actor: { email: "me@bu.edu" },
  leads,
  project: { title: "Client: App" },
  draft: { title: "App" },
  request: { programLead: "old@bu.edu", term: "Fall 2026", submittedBy: "pm@bu.edu", emailedTo: null, recipient: null },
});
const post = async (body: unknown) => {
  const res = (await POST(new Request("https://atlas.test/x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ token: "T" }) }))!;
  return { status: res.status, j: await res.json() };
};

describe("POST /api/closeout/[token]/lead", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadCloseout.mockResolvedValue(closeout());
    q.setWrapUpLead.mockResolvedValue(true);
    db.claimLeadNotice.mockResolvedValue(true);
    email.emailConfigured.mockReturnValue(true);
    email.sendWrapUpNotice.mockResolvedValue({ sent: true });
  });

  it("refuses someone not on the Settings list, and the current lead (400)", async () => {
    expect((await post({ lead: "stranger@bu.edu" })).status).toBe(400);
    expect((await post({ lead: " OLD@bu.edu " })).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect(q.setWrapUpLead).not.toHaveBeenCalled();
  });

  it("409 when the wrap-up is no longer waiting on sign-off", async () => {
    q.setWrapUpLead.mockResolvedValue(false);
    expect((await post({ lead: "new@bu.edu" })).status).toBe(409);
    expect(email.sendWrapUpNotice).not.toHaveBeenCalled();
  });

  it("emails the new lead the 'now the program lead' notice, naming who changed it", async () => {
    const { status, j } = await post({ lead: "new@bu.edu" });
    expect(status).toBe(200);
    expect(j).toMatchObject({ ok: true, emailed: true, lead: { name: "New Lead" }, url: "https://atlas.test/admin/closeout/T" });
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({ kind: "lead", to: "new@bu.edu", by: "Me Admin", pm: "pm@bu.edu" });
  });

  it("a second click finds the notice already claimed and does not email again", async () => {
    db.claimLeadNotice.mockResolvedValue(false);
    expect((await post({ lead: "new@bu.edu" })).j).toMatchObject({ ok: true, emailed: false });
    expect(email.sendWrapUpNotice).not.toHaveBeenCalled();
  });
});
