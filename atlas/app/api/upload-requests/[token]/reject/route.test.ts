// Screenshots sent back (2.03): the link reopens either way; the PM is emailed
// when possible, and the response says which happened.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the routes are the typed side
type Fn = (...a: any[]) => any;

vi.mock("@/lib/actor", () => ({ requireAdmin: async () => ({ ok: true, actor: { email: "a@bu.edu" } }) }));
const db = {
  rejectUploadRequest: vi.fn<Fn>(async () => true),
  getUploadRequest: vi.fn<Fn>(),
  getProjectAdmin: vi.fn<Fn>(async () => ({ title: "Client: App" })),
  markUploadRequestEmailed: vi.fn<Fn>(async () => {}),
};
vi.mock("@/lib/db", () => db);
const email = {
  emailConfigured: vi.fn<Fn>(() => true),
  sendUploadInvites: vi.fn<Fn>(async () => [{ sent: true }]),
  recordSends: vi.fn<Fn>(async (q: { to: string }[], s: { sent: boolean; error?: string }[]) => [{ sent: s[0].sent, reason: s[0].error }]),
};
vi.mock("@/lib/email", () => email);

const { POST } = await import("./route");
const reject = async (note?: string) => {
  const res = await POST(new Request("https://atlas.test/x", { method: "POST", body: JSON.stringify({ note }) }), { params: Promise.resolve({ token: "T" }) });
  return { status: res.status, body: await res.json() };
};
const row = (r: Record<string, unknown>) => ({ projectId: "p1", expiresAt: "2026-12-20", emailedTo: null, recipient: null, ...r });

describe("POST /api/upload-requests/[token]/reject", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    email.emailConfigured.mockReturnValue(true);
  });

  it("emails the last address the link went to, with the note, and returns it", async () => {
    db.getUploadRequest.mockResolvedValue(row({ emailedTo: "e@bu.edu", recipient: "r@bu.edu" }));
    const { body } = await reject("  crop the logo  ");
    expect(body).toMatchObject({ ok: true, emailed: true, to: "e@bu.edu", url: "https://atlas.test/contribute/T" });
    expect(email.sendUploadInvites.mock.calls[0][0][0]).toMatchObject({ to: "e@bu.edu", note: "crop the logo", sentBack: true });
  });

  it("falls back to the recipient", async () => {
    db.getUploadRequest.mockResolvedValue(row({ recipient: "r@bu.edu" }));
    expect((await reject()).body.to).toBe("r@bu.edu");
  });

  it("no address: reopened, not emailed, says why", async () => {
    db.getUploadRequest.mockResolvedValue(row({}));
    expect((await reject()).body).toEqual({ ok: true, emailed: false, url: "https://atlas.test/contribute/T", reason: "no PM email on file" });
    expect(email.sendUploadInvites).not.toHaveBeenCalled();
  });

  it("email off: reopened, not emailed, says why", async () => {
    db.getUploadRequest.mockResolvedValue(row({ recipient: "r@bu.edu" }));
    email.emailConfigured.mockReturnValue(false);
    expect((await reject()).body).toMatchObject({ ok: true, emailed: false, reason: "email is not configured" });
  });

  it("a failed send or a failed lookup after the reopen is never a 500", async () => {
    db.getUploadRequest.mockResolvedValue(row({ recipient: "r@bu.edu" }));
    email.sendUploadInvites.mockResolvedValueOnce([{ sent: false, error: "bounced" }]);
    expect((await reject()).body).toMatchObject({ ok: true, emailed: false, reason: "bounced" });
    db.getUploadRequest.mockRejectedValueOnce(new Error("db down"));
    expect(await reject()).toMatchObject({ status: 200, body: { ok: true, emailed: false } });
  });

  it("nothing to reject: 400 and no email", async () => {
    db.rejectUploadRequest.mockResolvedValueOnce(false);
    expect((await reject()).status).toBe(400);
    expect(email.sendUploadInvites).not.toHaveBeenCalled();
  });
});
