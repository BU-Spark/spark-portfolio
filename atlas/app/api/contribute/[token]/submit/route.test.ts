// The "wrap-up waiting for you" email to the chosen program lead (2.07).
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the routes are the typed side
type Fn = (...a: any[]) => any;
import { coerceDraft } from "@/lib/closeout";

const db = {
  getUploadRequest: vi.fn<Fn>(async () => ({ kind: "closeout", projectId: "p1", term: "Fall 2026", images: ["k1", "k2"], recipient: "pm@bu.edu" })),
  submitCloseout: vi.fn<Fn>(async () => true),
  submitUploadRequest: vi.fn<Fn>(),
  getProjectAdmin: vi.fn<Fn>(async () => ({ title: "Client: App", blurb: "Old", runs: [{ term: "Fall 2026", pm: "A. Rivera" }] })),
  claimLeadNotice: vi.fn<Fn>(async () => true),
  releaseLeadNotice: vi.fn<Fn>(async () => {}),
  getProgramLeads: vi.fn<Fn>(async () => [{ name: "J. Okafor", email: "lead@bu.edu" }]),
  listContributors: vi.fn<Fn>(async () => []),
};
vi.mock("@/lib/db", () => db);
const readCloseoutBody = vi.fn<Fn>();
vi.mock("@/lib/closeout-server", () => ({ readCloseoutBody: (...a: unknown[]) => readCloseoutBody(...a), sessionEmail: async () => null }));
const email = {
  emailConfigured: vi.fn<Fn>(() => true),
  sendWrapUpNotice: vi.fn<Fn>(async () => ({ sent: true })),
  wrapUpSummary: vi.fn<Fn>(() => "SUMMARY"),
};
vi.mock("@/lib/email", () => email);

const { POST } = await import("./route");
const submit = async () => {
  const res = await POST(new Request("https://atlas.test/x", { method: "POST" }), { params: Promise.resolve({ token: "T" }) });
  return { status: res.status, body: await res.json() };
};

describe("POST /api/contribute/[token]/submit — lead email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    email.emailConfigured.mockReturnValue(true);
    readCloseoutBody.mockResolvedValue({ draft: coerceDraft({ title: "App", programLead: "lead@bu.edu" }), problems: [] });
  });

  it("emails the chosen lead a link to the review page; the response is only a yes/no", async () => {
    const { body } = await submit();
    expect(body).toEqual({ ok: true, problems: [], leadEmailed: true, receiptEmailed: true });
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({
      kind: "submitted",
      to: "lead@bu.edu",
      url: "https://atlas.test/admin/closeout/T",
      projectTitle: "Client: App",
      toName: "J. Okafor",
      fromName: "A. Rivera",
      summary: "SUMMARY",
    });
    // Counted from the same diff the review page shows: the description changed.
    expect(email.wrapUpSummary).toHaveBeenCalledWith({ fields: 1, added: 0, screenshots: 2, required: 0, headsUp: 0, newProject: false });
  });

  it("sends the PM a receipt naming the lead, linking back to their form", async () => {
    await submit();
    expect(email.sendWrapUpNotice.mock.calls[1][0]).toMatchObject({
      kind: "receipt",
      to: "pm@bu.edu",
      url: "https://atlas.test/contribute/T",
      toName: "A. Rivera",
      leadName: "J. Okafor",
      leadEmailed: true,
    });
  });

  it("a failed lookup costs a name, not the emails", async () => {
    db.getProgramLeads.mockRejectedValueOnce(new Error("db down"));
    db.getProjectAdmin.mockRejectedValueOnce(new Error("db down"));
    expect(await submit()).toMatchObject({ status: 200, body: { ok: true, leadEmailed: true, receiptEmailed: true } });
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({ toName: null, projectTitle: "App" });
  });

  it("a resubmit the lead was already told about does not email the lead again (the PM still gets a receipt)", async () => {
    db.claimLeadNotice.mockResolvedValueOnce(false);
    const { body } = await submit();
    expect(body).toMatchObject({ leadEmailed: false, receiptEmailed: true });
    expect(email.sendWrapUpNotice.mock.calls.map((c) => c[0].kind)).toEqual(["receipt"]);
  });

  it("email off, or a failed send, still submits", async () => {
    email.emailConfigured.mockReturnValue(false);
    expect(await submit()).toMatchObject({ status: 200, body: { ok: true, leadEmailed: false } });
    email.emailConfigured.mockReturnValue(true);
    email.sendWrapUpNotice.mockResolvedValueOnce({ sent: false });
    expect(await submit()).toMatchObject({ status: 200, body: { ok: true, leadEmailed: false } });
  });

  it("a failed submit emails nobody", async () => {
    db.submitCloseout.mockResolvedValueOnce(false);
    expect((await submit()).status).toBe(410);
    expect(db.claimLeadNotice).not.toHaveBeenCalled();
    expect(email.sendWrapUpNotice).not.toHaveBeenCalled();
  });
});
