// Accept writes exactly the ticked fields; either verdict emails the suggester.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the route is the typed side
type Fn = (...a: any[]) => any;

vi.mock("@/lib/actor", () => ({
  requireAdmin: async () => ({ ok: true, actor: { email: "rev@bu.edu" } }),
  requireProject: async () => ({ ok: true }),
}));
vi.mock("next/cache", () => ({ revalidateTag: () => {} }));
const db = {
  listSuggestions: vi.fn<Fn>(),
  getSuggestion: vi.fn<Fn>(),
  reviewSuggestion: vi.fn<Fn>(async () => true),
  getProjectAdmin: vi.fn<Fn>(),
  updateProject: vi.fn<Fn>(async () => {}),
  getPeopleMap: vi.fn<Fn>(async () => new Map([["x", { id: "x", name: "R. Viewer", email: "rev@bu.edu" }]])),
};
vi.mock("@/lib/db", () => db);
const email = { emailConfigured: vi.fn<Fn>(() => true), sendSuggestionVerdict: vi.fn<Fn>(async () => ({ sent: true })) };
vi.mock("@/lib/email", () => email);

const { POST } = await import("./route");

const post = async (body: object) =>
  (await POST(new Request("https://atlas.test/api/suggestions", { method: "POST", body: JSON.stringify(body) }))).json();

describe("POST /api/suggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.getSuggestion.mockResolvedValue({
      id: 1, projectId: "p1", projectTitle: "Client: App", submittedBy: "fan@bu.edu", status: "pending",
      payload: { prodUrl: "https://new", tech: ["Go"], blurb: "Better" },
    });
    db.getProjectAdmin.mockResolvedValue({ id: "p1", title: "Client: App", visibility: "public", blurb: "Old", prodUrl: "", tech: [], topics: [], repoUrl: "", clientDesc: "" });
    email.emailConfigured.mockReturnValue(true);
  });

  it("writes only the ticked fields, blank or not, and says what was kept", async () => {
    const j = await post({ id: 1, verdict: "accepted", fields: ["prodUrl", "blurb"] });
    expect(j.applied.sort()).toEqual(["blurb", "prodUrl"]);
    expect(db.updateProject.mock.calls[0][1]).toEqual({ prodUrl: "https://new", blurb: "Better" });
    expect(j).toMatchObject({ emailed: true, to: "fan@bu.edu" });
    expect(email.sendSuggestionVerdict.mock.calls[0][0]).toMatchObject({
      verdict: "accepted", to: "fan@bu.edu", changed: ["Public summary", "Live site or demo"], kept: ["Tech"],
      url: "https://atlas.test/projects/p1",
    });
  });

  it("without fields keeps the old rule: every blank field plus overwrite", async () => {
    const j = await post({ id: 1, verdict: "accepted" });
    expect(j.applied.sort()).toEqual(["prodUrl", "tech"]);
  });

  it("no public link in the email when the project is not public", async () => {
    db.getProjectAdmin.mockResolvedValue({ id: "p1", visibility: "internal", blurb: "", prodUrl: "", tech: [], topics: [] });
    await post({ id: 1, verdict: "accepted", fields: [] });
    expect(db.updateProject).not.toHaveBeenCalled();
    expect(email.sendSuggestionVerdict.mock.calls[0][0].url).toBeNull();
  });

  it("decline writes nothing and emails the note, attributed by name", async () => {
    const j = await post({ id: 1, verdict: "rejected", note: " Keep the old link " });
    expect(j).toMatchObject({ ok: true, applied: [], emailed: true });
    expect(db.updateProject).not.toHaveBeenCalled();
    expect(email.sendSuggestionVerdict.mock.calls[0][0]).toMatchObject({ verdict: "rejected", note: "Keep the old link", reviewer: "R. Viewer" });
  });

  it("reports not emailed when email is off", async () => {
    email.emailConfigured.mockReturnValue(false);
    expect(await post({ id: 1, verdict: "rejected" })).toMatchObject({ emailed: false, to: null });
    expect(email.sendSuggestionVerdict).not.toHaveBeenCalled();
  });
});
