// The "wrap-up waiting for you" email to the chosen program lead (2.07).
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the routes are the typed side
type Fn = (...a: any[]) => any;
import { coerceDraft } from "@/lib/closeout";

const db = {
  getUploadRequest: vi.fn<Fn>(async () => ({ kind: "closeout", projectId: "p1", term: "Fall 2026" })),
  submitCloseout: vi.fn<Fn>(async () => true),
  submitUploadRequest: vi.fn<Fn>(),
  getProjectAdmin: vi.fn<Fn>(async () => ({ title: "Client: App" })),
  claimLeadNotice: vi.fn<Fn>(async () => true),
};
vi.mock("@/lib/db", () => db);
const readCloseoutBody = vi.fn<Fn>();
vi.mock("@/lib/closeout-server", () => ({ readCloseoutBody: (...a: unknown[]) => readCloseoutBody(...a), sessionEmail: async () => null }));
const email = { emailConfigured: vi.fn<Fn>(() => true), sendWrapUpNotice: vi.fn<Fn>(async () => ({ sent: true })) };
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
    expect(body).toEqual({ ok: true, problems: [], leadEmailed: true });
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({
      kind: "submitted",
      to: "lead@bu.edu",
      url: "https://atlas.test/admin/closeout/T",
      projectTitle: "Client: App",
    });
  });

  it("a resubmit the lead was already told about sends nothing", async () => {
    db.claimLeadNotice.mockResolvedValueOnce(false);
    expect((await submit()).body.leadEmailed).toBe(false);
    expect(email.sendWrapUpNotice).not.toHaveBeenCalled();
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
