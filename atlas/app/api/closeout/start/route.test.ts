// The start route's reuse/revive branching (2.01). The SQL itself is exercised
// against a real Postgres in lib/db.closeout.test.ts.
import { describe, it, expect, vi, beforeEach } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose mocks; the routes are the typed side
type Fn = (...a: any[]) => any;

const db = {
  getProjectsForList: vi.fn<Fn>(async () => []),
  getAliasMap: vi.fn<Fn>(async () => ({})),
  getPeopleMap: vi.fn<Fn>(async () => new Map()),
  listContributors: vi.fn<Fn>(async () => []),
  latestCloseoutForProject: vi.fn<Fn>(),
  listOpenSelfStarted: vi.fn<Fn>(async () => []),
  listExpiredSelfStarted: vi.fn<Fn>(async () => []),
  reviveSelfStarted: vi.fn<Fn>(),
  createSelfStartedCloseout: vi.fn<Fn>(async () => "NEW"),
  countRecentSelfStarts: vi.fn<Fn>(async () => 0),
};
vi.mock("@/lib/db", () => db);
vi.mock("@/lib/actor", () => ({ actor: async () => null }));
vi.mock("@/lib/ratelimit", () => ({ checkRateLimit: async () => true, clientIp: () => "ip" }));
vi.mock("@/lib/closeout-server", () => ({ sessionEmail: async () => "pm@bu.edu", closeoutOrg: () => "spark" }));
const decideStart = vi.fn<Fn>();
vi.mock("@/lib/closeout-start", async (orig) => ({ ...(await orig<object>()), decideStart: (...a: unknown[]) => decideStart(...a) }));

const { POST } = await import("./route");

const PROJECT = { id: "p1", title: "Client: App", runs: [] };
const post = (name = "Client: App") =>
  POST(new Request("https://atlas.test/api/closeout/start", { method: "POST", body: new URLSearchParams({ name, term: "Fall 2026" }) }));
const where = (res: Response) => new URL(res.headers.get("location") ?? "").pathname;
const past = new Date(Date.now() - 86_400_000).toISOString();
const future = new Date(Date.now() + 86_400_000).toISOString();

describe("POST /api/closeout/start — project path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    decideStart.mockReturnValue({ kind: "project", project: PROJECT });
  });

  it("restarting an expired row this PM started revives it and returns the same token", async () => {
    db.latestCloseoutForProject.mockResolvedValue({ token: "OLD", status: "open", expiresAt: past, startedBy: "pm@bu.edu" });
    db.reviveSelfStarted.mockResolvedValue(true);
    expect(where(await post())).toBe("/contribute/OLD");
    expect(db.reviveSelfStarted).toHaveBeenCalledWith("OLD", "pm@bu.edu");
    expect(db.createSelfStartedCloseout).not.toHaveBeenCalled();
  });

  it("an expired row someone else started is not extended: a fresh one is made", async () => {
    db.latestCloseoutForProject.mockResolvedValue({ token: "LEADS", status: "open", expiresAt: past, startedBy: null });
    db.reviveSelfStarted.mockResolvedValue(false); // started_by does not match in SQL
    expect(where(await post())).toBe("/contribute/NEW");
    expect(db.createSelfStartedCloseout).toHaveBeenCalledOnce();
  });

  it("a live open row is reused without touching its expiry", async () => {
    db.latestCloseoutForProject.mockResolvedValue({ token: "LIVE", status: "open", expiresAt: future });
    expect(where(await post())).toBe("/contribute/LIVE");
    expect(db.reviveSelfStarted).not.toHaveBeenCalled();
  });

  it("a submitted row is reused even past its expiry (its page says so)", async () => {
    db.latestCloseoutForProject.mockResolvedValue({ token: "SUB", status: "submitted", expiresAt: past });
    expect(where(await post())).toBe("/contribute/SUB");
    expect(db.reviveSelfStarted).not.toHaveBeenCalled();
  });
});

describe("POST /api/closeout/start — new-project path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    decideStart.mockReturnValue({ kind: "new", suggestion: null });
  });

  it("an expired one with the same name is revived and returned", async () => {
    db.listExpiredSelfStarted.mockResolvedValue([{ token: "EXP", proposed: { title: "Client: App" } }]);
    db.reviveSelfStarted.mockResolvedValue(true);
    expect(where(await post())).toBe("/contribute/EXP");
    expect(db.reviveSelfStarted).toHaveBeenCalledWith("EXP", "pm@bu.edu");
    expect(db.createSelfStartedCloseout).not.toHaveBeenCalled();
  });

  it("an expired one with a different name is left alone", async () => {
    db.listExpiredSelfStarted.mockResolvedValue([{ token: "EXP", proposed: { title: "Something Else" } }]);
    expect(where(await post())).toBe("/contribute/NEW");
    expect(db.reviveSelfStarted).not.toHaveBeenCalled();
  });

  it("a live one with the same name wins over any expired one", async () => {
    db.listOpenSelfStarted.mockResolvedValue([{ token: "LIVE", proposed: { title: "Client: App" } }]);
    expect(where(await post())).toBe("/contribute/LIVE");
    expect(db.listExpiredSelfStarted).not.toHaveBeenCalled();
  });
});
