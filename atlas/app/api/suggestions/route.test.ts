// The suggester hears back: accepted (what changed, what was kept) or declined
// (with the note). Best-effort: the decision never waits on the email.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the routes are the typed side
type Fn = (...a: any[]) => any;

vi.mock("@/auth", () => ({ auth: async () => ({ user: { name: "M. Chen" } }) }));
vi.mock("@/lib/actor", () => ({
  requireAdmin: async () => ({ ok: true, actor: { email: "admin@bu.edu", org: "spark", isSuper: false } }),
  requireProject: async () => ({ ok: true }),
}));
vi.mock("next/cache", () => ({ revalidateTag: () => {} }));
const suggestion = {
  id: 7,
  projectId: "p1",
  projectTitle: "Spare-It: Contamination",
  submittedBy: "hwu@bu.edu",
  status: "pending",
  payload: { blurb: "New summary", prodUrl: "https://demo.example", tech: ["React"], note: "hi" },
};
const db = {
  listSuggestions: vi.fn<Fn>(),
  getSuggestion: vi.fn<Fn>(async () => suggestion),
  reviewSuggestion: vi.fn<Fn>(async () => true),
  reopenSuggestion: vi.fn<Fn>(async () => {}),
  reopenDeclinedSuggestion: vi.fn<Fn>(async () => true),
  recordSuggestionApplied: vi.fn<Fn>(async () => {}),
  // blurb already set, so it is kept; prodUrl and tech are blank, so they are written.
  getProjectAdmin: vi.fn<Fn>(async () => ({ id: "p1", blurb: "Old summary", prodUrl: "", tech: [], topics: [], repoUrl: "", clientDesc: "" })),
  updateProject: vi.fn<Fn>(async () => {}),
};
vi.mock("@/lib/db", () => db);
const email = { emailConfigured: vi.fn<Fn>(() => true), sendSuggestionNotice: vi.fn<Fn>(async () => ({ sent: true })) };
vi.mock("@/lib/email", () => email);

const { POST, GET } = await import("./route");
const review = async (body: object) =>
  (await POST(new Request("https://atlas.test/api/suggestions", { method: "POST", body: JSON.stringify(body) }))).json();

describe("POST /api/suggestions — suggester email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    email.emailConfigured.mockReturnValue(true);
  });

  it("accepted: names what changed and what was kept, links the project page", async () => {
    const r = await review({ id: 7, verdict: "accepted" });
    expect(r).toMatchObject({ ok: true, emailed: true, to: "hwu@bu.edu" });
    expect(email.sendSuggestionNotice.mock.calls[0][0]).toMatchObject({
      verdict: "accepted",
      to: "hwu@bu.edu",
      url: "https://atlas.test/projects/p1",
      projectTitle: "Spare-It: Contamination",
      changed: ["Live site or demo", "Tech"],
      kept: ["Public summary"],
    });
  });

  it("fields (the review page's ticks) writes exactly those, blank or not", async () => {
    const r = await review({ id: 7, verdict: "accepted", fields: ["blurb", "tech"] });
    expect(r.applied.sort()).toEqual(["blurb", "tech"]);
    const written = db.updateProject.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(written).sort()).toEqual(["blurb", "tech"]);
  });

  it("declined: carries the note and the reviewer's name", async () => {
    const r = await review({ id: 7, verdict: "rejected", note: " Keep the old link. " });
    expect(r).toMatchObject({ ok: true, verdict: "rejected", emailed: true });
    expect(db.reviewSuggestion).toHaveBeenCalledWith(7, "rejected", "admin@bu.edu", "Keep the old link.");
    expect(email.sendSuggestionNotice.mock.calls[0][0]).toMatchObject({ verdict: "rejected", note: "Keep the old link.", fromName: "M. Chen" });
  });

  it("email off or a failed send still records the decision", async () => {
    email.emailConfigured.mockReturnValue(false);
    expect(await review({ id: 7, verdict: "rejected" })).toMatchObject({ ok: true, emailed: false, reason: "email is not configured" });
    email.emailConfigured.mockReturnValue(true);
    email.sendSuggestionNotice.mockResolvedValueOnce({ sent: false, error: "bounced" });
    expect(await review({ id: 7, verdict: "accepted" })).toMatchObject({ ok: true, emailed: false, to: null, reason: "bounced" });
    expect(db.reviewSuggestion).toHaveBeenCalledTimes(2);
  });

  it("dismiss (notify: false) records a decline and emails nobody", async () => {
    const r = await review({ id: 7, verdict: "rejected", notify: false });
    expect(r).toMatchObject({ ok: true, verdict: "rejected", emailed: false, to: null });
    expect(db.reviewSuggestion).toHaveBeenCalledWith(7, "dismissed", "admin@bu.edu", null);
    expect(email.sendSuggestionNotice).not.toHaveBeenCalled();
  });

  it("accept records what it wrote and what those fields held before", async () => {
    await review({ id: 7, verdict: "accepted" });
    expect(db.recordSuggestionApplied).toHaveBeenCalledWith(7, "admin@bu.edu", { prodUrl: "", tech: [] });
  });

  it("a failed history write doesn't fail an accept that landed", async () => {
    db.recordSuggestionApplied.mockRejectedValueOnce(new Error("db blip"));
    expect(await review({ id: 7, verdict: "accepted" })).toMatchObject({ ok: true, emailed: true });
  });

  it("a withdrawn suggestion can't be decided, and says why", async () => {
    db.getSuggestion.mockResolvedValueOnce({ ...suggestion, status: "withdrawn", reviewedBy: "hwu@bu.edu" });
    const res = await POST(new Request("https://atlas.test/api/suggestions", { method: "POST", body: JSON.stringify({ id: 7, verdict: "accepted" }) }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/withdrew/);
    expect(db.reviewSuggestion).not.toHaveBeenCalled();
  });
});

describe("POST /api/suggestions action=reopen", () => {
  beforeEach(() => vi.clearAllMocks());
  const reopen = (id = 7) =>
    POST(new Request("https://atlas.test/api/suggestions", { method: "POST", body: JSON.stringify({ id, action: "reopen" }) }));

  it.each(["rejected", "dismissed"])("reopens a %s one and emails nobody", async (status) => {
    db.getSuggestion.mockResolvedValueOnce({ ...suggestion, status });
    const res = await reopen();
    expect(res.status).toBe(200);
    expect(db.reopenDeclinedSuggestion).toHaveBeenCalledWith(7);
    expect(email.sendSuggestionNotice).not.toHaveBeenCalled();
  });

  it.each(["accepted", "withdrawn", "pending"])("refuses a %s one with 409", async (status) => {
    db.getSuggestion.mockResolvedValueOnce({ ...suggestion, status });
    expect((await reopen()).status).toBe(409);
    expect(db.reopenDeclinedSuggestion).not.toHaveBeenCalled();
  });

  it("409 when someone else reopened it first", async () => {
    db.getSuggestion.mockResolvedValueOnce({ ...suggestion, status: "rejected" });
    db.reopenDeclinedSuggestion.mockResolvedValueOnce(false);
    expect((await reopen()).status).toBe(409);
  });
});

describe("GET /api/suggestions", () => {
  beforeEach(() => vi.clearAllMocks());
  it("?id returns one suggestion in any status; 404 when missing", async () => {
    db.getSuggestion.mockResolvedValueOnce({ ...suggestion, status: "accepted" });
    const r = await (await GET(new Request("https://atlas.test/api/suggestions?id=7"))).json();
    expect(r.suggestion).toMatchObject({ id: 7, status: "accepted" });
    db.getSuggestion.mockResolvedValueOnce(null);
    expect((await GET(new Request("https://atlas.test/api/suggestions?id=8"))).status).toBe(404);
  });
  it("?status=decided asks for the history, team-scoped", async () => {
    db.listSuggestions.mockResolvedValueOnce([]);
    await GET(new Request("https://atlas.test/api/suggestions?status=decided"));
    expect(db.listSuggestions).toHaveBeenCalledWith("decided", { email: "admin@bu.edu", org: "spark", isSuper: false });
  });
});

describe("POST /api/suggestions — continued", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    email.emailConfigured.mockReturnValue(true);
  });

  it("a failed project write puts the suggestion back to pending and emails nobody", async () => {
    db.updateProject.mockRejectedValueOnce(new Error("db down"));
    const res = await POST(new Request("https://atlas.test/api/suggestions", { method: "POST", body: JSON.stringify({ id: 7, verdict: "accepted" }) }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/still waiting for review/);
    expect(db.reopenSuggestion).toHaveBeenCalledWith(7, "admin@bu.edu");
    expect(email.sendSuggestionNotice).not.toHaveBeenCalled();
  });

  it("a suggestion someone else already took emails nobody", async () => {
    db.reviewSuggestion.mockResolvedValueOnce(false);
    await review({ id: 7, verdict: "accepted" });
    expect(email.sendSuggestionNotice).not.toHaveBeenCalled();
  });
});
