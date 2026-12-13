// The close-out SQL run against a real Postgres. Skipped unless TEST_DATABASE_URL
// points at a throwaway database; everything happens in a temporary schema that is
// dropped afterwards. Locally:
//   initdb -D /tmp/pg -U postgres -A trust && pg_ctl -D /tmp/pg -o "-p 54329" start
//   TEST_DATABASE_URL=postgres://postgres@localhost:54329/postgres npx vitest run lib/db.closeout.test.ts
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = `atlas_test_${process.pid}`;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));

describe.skipIf(!URL_)("close-out SQL (real Postgres)", () => {
  let admin: Client;
  let db: typeof import("./db");

  beforeAll(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`CREATE TABLE ${SCHEMA}.projects (id text PRIMARY KEY, owner_org text, title text)`);
    await admin.query(`INSERT INTO ${SCHEMA}.projects VALUES ('p1', 'spark', 'Client: App')`);
    const u = new URL(URL_!);
    u.searchParams.set("options", `-c search_path=${SCHEMA}`);
    process.env.DATABASE_URL = u.toString();
    db = await import("./db");
  });
  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  const expire = (token: string) => db.query(`UPDATE upload_requests SET expires_at = now() - interval '1 day' WHERE token = $1`, [token]);
  const expiresAt = async (token: string) =>
    new Date((await db.query<{ e: string }>(`SELECT expires_at AS e FROM upload_requests WHERE token = $1`, [token]))[0].e).getTime();

  it("restarting an expired self-started row returns the same token with expires_at moved", async () => {
    const token = await db.createSelfStartedCloseout({ projectId: null, org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: { title: "Client: App", pdUrl: "" } });
    await expire(token);
    const found = await db.listExpiredSelfStarted("pm@bu.edu", "Fall 2026", "spark");
    expect(found.map((r) => r.token)).toEqual([token]);
    expect(found[0].proposed?.title).toBe("Client: App");

    const before = await expiresAt(token);
    expect(await db.reviveSelfStarted(token, "pm@bu.edu")).toBe(true);
    const after = await expiresAt(token);
    expect(after - Date.now()).toBeGreaterThan(13.9 * 86_400_000);
    expect(after).toBeGreaterThan(before);
    expect(await db.listExpiredSelfStarted("pm@bu.edu", "Fall 2026", "spark")).toEqual([]);
    // Live now: a second revive is a no-op.
    expect(await db.reviveSelfStarted(token, "pm@bu.edu")).toBe(false);
  });

  it("Resend renews an expired open close-out in place, draft kept; live, submitted or screenshot rows are not touched", async () => {
    const { token } = await db.createCloseoutRequest("p1", "pm@bu.edu", "Fall 2026");
    await db.saveCloseoutDraft(token, { title: "Kept" });
    expect(await db.renewCloseoutRequest(token)).toBeNull(); // live
    await expire(token);
    const r = await db.renewCloseoutRequest(token);
    expect(new Date(r!.expiresAt).getTime() - Date.now()).toBeGreaterThan(13.9 * 86_400_000);
    expect((await db.getUploadRequest(token))?.draft).toEqual({ title: "Kept" });
    expect(await db.renewCloseoutRequest(token)).toBeNull(); // live again

    await db.submitCloseout(token, {}, "lead@bu.edu");
    await expire(token);
    expect(await db.renewCloseoutRequest(token)).toBeNull();
  });

  it("reopen: only an approved close-out goes back to submitted, keeping only screenshots the project still uses", async () => {
    await db.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS images text[]`);
    await db.query(`UPDATE projects SET images = '{kept}' WHERE id = 'p1'`);
    const { token } = await db.createCloseoutRequest("p1", "pm@bu.edu", "Fall 2026");
    await db.query(`UPDATE upload_requests SET images = '{kept,dropped}', status = 'submitted' WHERE token = $1`, [token]);
    expect(await db.reopenApprovedCloseout(token)).toBe(false); // not signed off
    await db.query(`UPDATE upload_requests SET status = 'approved' WHERE token = $1`, [token]);
    expect(await db.reopenApprovedCloseout(token)).toBe(true);
    const row = await db.getUploadRequest(token);
    expect(row?.status).toBe("submitted");
    expect(row?.images).toEqual(["kept"]);
    expect(await db.reopenApprovedCloseout(token)).toBe(false); // a second reopen loses
  });

  it("never revives a row someone else started", async () => {
    const token = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "other@bu.edu", proposed: null });
    await expire(token);
    expect(await db.reviveSelfStarted(token, "pm@bu.edu")).toBe(false);
    expect(await expiresAt(token)).toBeLessThan(Date.now());
  });

  it("the lead is emailed once per submission round, again only on a new lead or after a send-back", async () => {
    const token = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    expect(await db.claimLeadNotice(token)).toBe(false); // not submitted yet

    await db.submitCloseout(token, {}, "lead@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(true);
    expect(await db.claimLeadNotice(token)).toBe(false);

    // PM reopens and resubmits on their own: the lead already has the link.
    expect(await db.reopenUploadRequest(token)).toBe(true);
    await db.submitCloseout(token, {}, "lead@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(false);

    // Resubmitted to a different lead: that lead is told.
    await db.reopenUploadRequest(token);
    await db.submitCloseout(token, {}, "lead2@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(true);

    // The lead sends it back, the PM resubmits: told again.
    const lead = { id: 1, email: "lead2@bu.edu", org: "spark", isSuper: false };
    expect(await db.rejectUploadRequest(token, lead, "fix the blurb", "closeout")).toBe(true);
    await db.submitCloseout(token, {}, "lead2@bu.edu");
    expect(await db.claimLeadNotice(token)).toBe(true);
  });

  it("Discard is only for a draft never submitted: not after a send-back or a pull-back", async () => {
    const lead = { id: 1, email: "lead@bu.edu", org: "spark", isSuper: false };
    const discardable = async (t: string) =>
      (await db.listMyCloseouts("pm@bu.edu")).find((r) => r.token === t)?.discardable;

    const draft = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    expect(await discardable(draft)).toBe(true);

    const sentBack = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    await db.submitCloseout(sentBack, {}, "lead@bu.edu");
    expect(await db.rejectUploadRequest(sentBack, lead, "add a report", "closeout")).toBe(true);
    expect(await discardable(sentBack)).toBe(false);
    expect(await db.discardCloseout(sentBack, "pm@bu.edu")).toBe(false);

    const pulled = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    await db.submitCloseout(pulled, {}, "lead@bu.edu");
    expect(await db.reopenUploadRequest(pulled)).toBe(true);
    expect(await discardable(pulled)).toBe(false);
    expect(await db.discardCloseout(pulled, "pm@bu.edu")).toBe(false);

    expect(await db.discardCloseout(draft, "pm@bu.edu")).toBe(true);
  });

  it("a pull-back keeps a pre-migration submission non-discardable (first_submitted_at backfilled)", async () => {
    const t = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    await db.submitCloseout(t, {}, "lead@bu.edu");
    // As if submitted before 014: no first_submitted_at.
    await db.query(`UPDATE upload_requests SET first_submitted_at = NULL WHERE token = $1`, [t]);
    expect(await db.reopenUploadRequest(t)).toBe(true);
    const [r] = await db.query<{ f: string | null }>(`SELECT first_submitted_at AS f FROM upload_requests WHERE token = $1`, [t]);
    expect(r.f).not.toBeNull();
    expect(await db.discardCloseout(t, "pm@bu.edu")).toBe(false);
  });

  it("delete: open always; submitted only when allowed, so a submit after the caller's read wins", async () => {
    const { token } = await db.createCloseoutRequest("p1", "pm@bu.edu", "Fall 2026");
    await db.submitCloseout(token, {}, "lead@bu.edu"); // PM submits after a non-lead read it as open
    expect(await db.deleteCloseout(token, false)).toBe(false);
    expect(await db.getUploadRequest(token)).not.toBeNull();
    expect(await db.deleteCloseout(token, true)).toBe(true);

    const open = await db.createCloseoutRequest("p1", "pm@bu.edu", "Fall 2026");
    expect(await db.deleteCloseout(open.token, false)).toBe(true);

    const signed = await db.createCloseoutRequest("p1", "pm@bu.edu", "Fall 2026");
    await db.query(`UPDATE upload_requests SET status = 'approved' WHERE token = $1`, [signed.token]);
    expect(await db.deleteCloseout(signed.token, true)).toBe(false);
  });

  it("lead_edited collects the lead's edited fields and resets when the PM sends it again", async () => {
    const edited = async (t: string) => (await db.getUploadRequest(t))?.leadEdited;
    const at = async (t: string) => (await db.getUploadRequest(t))!.submittedAt!;
    const token = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    await db.submitCloseout(token, {}, "lead@bu.edu");
    const iso = new Date(await at(token)).toISOString();
    expect(await db.editSubmittedCloseout(token, { blurb: "x" }, iso, ["blurb"])).toBe(true);
    expect(await db.editSubmittedCloseout(token, { blurb: "y" }, iso, ["blurb", "repoUrl"])).toBe(true);
    expect((await edited(token))?.sort()).toEqual(["blurb", "repoUrl"]);
    await db.rejectUploadRequest(token, { id: 1, email: "lead@bu.edu", org: "spark", isSuper: false }, "see edits", "closeout");
    expect((await edited(token))?.length).toBe(2); // the PM sees them after the send-back
    await db.submitCloseout(token, {}, "lead@bu.edu");
    expect(await edited(token)).toEqual([]);
  });

  it("setCloseoutLead: open rows change program_lead and the draft; a row that moved on is untouched", async () => {
    const { setCloseoutLead } = await import("./queries/wrapups");
    const row = async (t: string) =>
      (await db.query<{ program_lead: string | null; draft: { programLead?: string; title?: string } | null }>(
        `SELECT program_lead, draft FROM upload_requests WHERE token = $1`, [t]))[0];

    const token = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    await db.saveCloseoutDraft(token, { title: "Kept", programLead: "old@bu.edu" });
    expect(await setCloseoutLead(token, "new@bu.edu", "open")).toBe(true);
    let r = await row(token);
    expect(r.program_lead).toBe("new@bu.edu");
    expect(r.draft).toMatchObject({ title: "Kept", programLead: "new@bu.edu" });

    // "" clears the column (NULL) and the draft's choice.
    expect(await setCloseoutLead(token, "", "open")).toBe(true);
    r = await row(token);
    expect(r.program_lead).toBeNull();
    expect(r.draft?.programLead).toBe("");

    // Submitted since the board loaded: the "open" write is refused (stale).
    await db.submitCloseout(token, { title: "Kept", programLead: "lead@bu.edu" }, "lead@bu.edu");
    expect(await setCloseoutLead(token, "new@bu.edu", "open")).toBe(false);
    expect((await row(token)).program_lead).toBe("lead@bu.edu");

    // Submitted: only program_lead moves; the submitted draft is the PM's record.
    expect(await setCloseoutLead(token, "new@bu.edu", "submitted")).toBe(true);
    r = await row(token);
    expect(r.program_lead).toBe("new@bu.edu");
    expect(r.draft?.programLead).toBe("lead@bu.edu");

    // A fresh link with no draft yet gets a draft holding only the lead.
    const fresh = await db.createSelfStartedCloseout({ projectId: "p1", org: "spark", term: "Fall 2026", startedBy: "pm@bu.edu", proposed: null });
    expect(await setCloseoutLead(fresh, "new@bu.edu", "open")).toBe(true);
    expect((await row(fresh)).draft).toEqual({ programLead: "new@bu.edu" });
  });
});
