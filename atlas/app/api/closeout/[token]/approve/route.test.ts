// The "your wrap-up was approved" email to the PM: who it goes to, what it says
// about the page, and that it never blocks the approval.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the routes are the typed side
type Fn = (...a: any[]) => any;
import { coerceDraft } from "@/lib/closeout";

const loadCloseout = vi.fn<Fn>();
vi.mock("@/lib/closeout-review", () => ({ loadCloseout: (t: string) => loadCloseout(t) }));
vi.mock("@/lib/actor", () => ({ requireProject: async () => ({ ok: true }) }));
vi.mock("next/cache", () => ({ revalidateTag: () => {} }));
const db = {
  approveCloseout: vi.fn<Fn>(async () => ({ ok: true, projectId: "p9" })),
  getPeopleMap: vi.fn<Fn>(async () => new Map()),
  getProjectAdmin: vi.fn<Fn>(),
};
vi.mock("@/lib/db", () => db);
const email = { emailConfigured: vi.fn<Fn>(() => true), sendWrapUpNotice: vi.fn<Fn>(async () => ({ sent: true })) };
vi.mock("@/lib/email", () => email);

const { POST } = await import("./route");

const request = (r: Record<string, unknown> = {}) => ({
  status: "submitted",
  term: "Fall 2026",
  submittedBy: null,
  emailedTo: null,
  recipient: null,
  startedBy: null,
  ...r,
});
const closeout = (over: Record<string, unknown> = {}) => ({
  canApprove: true,
  problems: [],
  actor: { email: "lead@bu.edu" },
  draft: coerceDraft({ title: "App", partner: "Client" }),
  project: { id: "p9", title: "Client: App", visibility: "hidden" },
  request: request(),
  ...over,
});
const approve = async (body: object = {}) =>
  (await POST(new Request("https://atlas.test/x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ token: "T" }) }))!.json();

describe("POST /api/closeout/[token]/approve — PM email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    email.emailConfigured.mockReturnValue(true);
    email.sendWrapUpNotice.mockResolvedValue({ sent: true });
    db.getProjectAdmin.mockResolvedValue({ id: "p9", title: "Client: App", visibility: "hidden" });
  });

  it("goes to the submitter first, then the address it was emailed to, then the recipient", async () => {
    loadCloseout.mockResolvedValue(closeout({ request: request({ submittedBy: "s@bu.edu", emailedTo: "e@bu.edu", recipient: "r@bu.edu" }) }));
    expect(await approve()).toMatchObject({ ok: true, emailed: true, to: "s@bu.edu" });
    loadCloseout.mockResolvedValue(closeout({ request: request({ emailedTo: "e@bu.edu", recipient: "r@bu.edu" }) }));
    expect((await approve()).to).toBe("e@bu.edu");
    loadCloseout.mockResolvedValue(closeout({ request: request({ recipient: "r@bu.edu" }) }));
    expect((await approve()).to).toBe("r@bu.edu");
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({ kind: "approved", url: "https://atlas.test/contribute/T" });
  });

  it("sends nothing without an address or without email configured, and still approves", async () => {
    loadCloseout.mockResolvedValue(closeout());
    expect(await approve()).toEqual({ ok: true, projectId: "p9", emailed: false, to: null });
    loadCloseout.mockResolvedValue(closeout({ request: request({ recipient: "r@bu.edu" }) }));
    email.emailConfigured.mockReturnValue(false);
    expect(await approve()).toEqual({ ok: true, projectId: "p9", emailed: false, to: null });
    expect(email.sendWrapUpNotice).not.toHaveBeenCalled();
    expect(db.approveCloseout).toHaveBeenCalledTimes(2);
  });

  it("a failed send is reported, not an error", async () => {
    loadCloseout.mockResolvedValue(closeout({ request: request({ recipient: "r@bu.edu" }) }));
    email.sendWrapUpNotice.mockResolvedValue({ sent: false });
    expect(await approve()).toEqual({ ok: true, projectId: "p9", emailed: false, to: null });
  });

  it("a new wrap-up attached to a project names it as it stands after approval (reads the project after approval)", async () => {
    loadCloseout.mockResolvedValue(closeout({ project: null, request: request({ recipient: "r@bu.edu" }) }));
    db.getProjectAdmin.mockResolvedValue({ id: "p9", title: "Client: App", visibility: "internal" });
    await approve({ as: "attach", attachTo: "p9" });
    expect(db.getProjectAdmin).toHaveBeenCalledWith("p9");
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({ projectTitle: "Client: App" });
  });

  it("signs the email with the lead's name, never an address", async () => {
    loadCloseout.mockResolvedValue(closeout({ leadName: "M. Chen", request: request({ recipient: "r@bu.edu" }) }));
    await approve();
    expect(email.sendWrapUpNotice.mock.calls[0][0]).toMatchObject({ fromName: "M. Chen" });
    loadCloseout.mockResolvedValue(closeout({ leadName: "lead@bu.edu", request: request({ recipient: "r@bu.edu" }) }));
    await approve();
    expect(email.sendWrapUpNotice.mock.calls[1][0].fromName).toBeNull();
  });
});
