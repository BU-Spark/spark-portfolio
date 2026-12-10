import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
const send = vi.fn();
vi.mock("resend", () => ({ Resend: class { batch = { send }; } }));

const { sendUploadInvites, recordSends, sendWrapUpNotice, sendSuggestionVerdict } = await import("./email");
const invite = (i: number) => ({ to: `pm${i}@bu.edu`, url: `https://x/${i}`, projectTitle: `P${i}`, expiresAt: "2026-12-01" });

describe("sendUploadInvites", () => {
  beforeEach(() => { send.mockReset(); process.env.RESEND_API_KEY = "k"; });

  it("uses one Resend call per 100 messages (Worker caps outbound fetches at 50)", async () => {
    send.mockResolvedValue({ data: { data: [] }, error: null });
    const r = await sendUploadInvites(Array.from({ length: 250 }, (_, i) => invite(i)));
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls.map((c) => c[0].length)).toEqual([100, 100, 50]);
    expect(r).toHaveLength(250);
    expect(r.every((x) => x.sent)).toBe(true);
  });

  it("a failed chunk fails only its own messages, with the reason", async () => {
    send.mockResolvedValueOnce({ data: null, error: { name: "validation_error", message: "bad address" } })
      .mockResolvedValueOnce({ data: { data: [] }, error: null });
    const r = await sendUploadInvites(Array.from({ length: 101 }, (_, i) => invite(i)));
    expect(r.slice(0, 100).every((x) => !x.sent && /bad address/.test(x.error ?? ""))).toBe(true);
    expect(r[100].sent).toBe(true);
  });

  it("sends nothing without a key", async () => {
    delete process.env.RESEND_API_KEY;
    expect(await sendUploadInvites([invite(1)])).toEqual([{ sent: false }]);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("recordSends", () => {
  const q = (i: number) => ({ id: `p${i}`, title: `P${i}`, to: `pm${i}@bu.edu`, token: `t${i}` });

  it("keeps sent:true and flags the row when the send record fails to save", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const mark = vi.fn(async (token: string) => {
      if (token === "t1") throw new Error("db down");
    });
    const r = await recordSends(
      [q(0), q(1), q(2)],
      [{ sent: true }, { sent: true }, { sent: false, error: "bounced" }],
      mark
    );
    expect(mark.mock.calls.map((c) => c[0])).toEqual(["t0", "t1"]);
    expect(r[0]).toMatchObject({ id: "p0", sent: true, reason: undefined });
    expect(r[0].recordFailed).toBeUndefined();
    expect(r[1]).toMatchObject({ id: "p1", sent: true, recordFailed: true });
    // Raw DB error is logged server-side, never returned to the client.
    expect(r[1].reason).toBe("sent, but the send record failed to save — do not resend");
    // The token is the upload link's only credential: log its tail, never all of it.
    expect(err).toHaveBeenCalledWith("upload invite sent but not recorded", {
      projectId: "p1",
      tokenTail: "t1",
      err: "db down",
    });
    err.mockRestore();
    expect(r[2]).toMatchObject({ id: "p2", sent: false, reason: "bounced" });
  });
});

describe("close-out invites", () => {
  beforeEach(() => { send.mockReset(); process.env.RESEND_API_KEY = "k"; });

  it("uses the close-out template and escapes the send-back note", async () => {
    send.mockResolvedValue({ data: { data: [] }, error: null });
    await sendUploadInvites([{ ...invite(1), kind: "closeout", term: "Fall 2026", note: "<b>fix</b>" }]);
    const msg = send.mock.calls[0][0][0];
    expect(msg.subject).toMatch(/Changes requested: close-out/);
    expect(msg.html).toContain("&lt;b&gt;fix&lt;/b&gt;");
    expect(msg.html).not.toContain("<b>fix</b>");
  });

  it("uses the reminder template with the same link", async () => {
    send.mockResolvedValue({ data: { data: [] }, error: null });
    await sendUploadInvites([{ ...invite(2), projectTitle: "A <Project>", kind: "closeout", term: "Fall 2026", reminder: true }]);
    const msg = send.mock.calls[0][0][0];
    expect(msg.subject).toMatch(/^Reminder: close out/);
    expect(msg.html).toContain('href="https://x/2"');
    expect(msg.html).toContain("A &lt;Project&gt;");
  });
});

describe("hand-off emails", () => {
  beforeEach(() => { send.mockReset(); process.env.RESEND_API_KEY = "k"; });

  it("screenshots sent back: own template, note escaped, and works without a note", async () => {
    send.mockResolvedValue({ data: { data: [] }, error: null });
    await sendUploadInvites([{ ...invite(3), sentBack: true, note: "<i>blurry</i>" }, { ...invite(4), sentBack: true }]);
    const [withNote, without] = send.mock.calls[0][0];
    expect(withNote.subject).toMatch(/^Changes requested: screenshots for "P3"/);
    expect(withNote.html).toContain("&lt;i&gt;blurry&lt;/i&gt;");
    expect(without.html).not.toContain("blockquote");
    expect(without.html).toContain('href="https://x/4"');
  });

  it("wrap-up submitted goes to the lead; approved tells the PM, hedged when the page is not visible", async () => {
    send.mockResolvedValue({ data: { data: [] }, error: null });
    const base = { to: "a@bu.edu", url: "https://x/p", projectTitle: "A <B>", term: "Fall 2026" };
    expect(await sendWrapUpNotice({ ...base, kind: "submitted" })).toEqual({ sent: true });
    expect(await sendWrapUpNotice({ ...base, kind: "approved", visible: false })).toEqual({ sent: true });
    await sendWrapUpNotice({ ...base, kind: "approved", visible: true });
    const [lead, hidden, shown] = send.mock.calls.map((c) => c[0][0]);
    expect(lead.subject).toMatch(/^Wrap-up waiting for your sign-off/);
    expect(lead.html).toContain("A &lt;B&gt;");
    expect(hidden.subject).toMatch(/was approved/);
    expect(hidden.html).toContain("The page opens once");
    expect(shown.html).not.toContain("The page opens once");
  });

  it("lead notice names who made them lead and whose wrap-up waits", async () => {
    send.mockResolvedValue({ data: { data: [] }, error: null });
    await sendWrapUpNotice({ kind: "lead", to: "l@bu.edu", url: "https://x/r", projectTitle: "P", by: "M <C>", pm: "pm@bu.edu" });
    const m = send.mock.calls[0][0][0];
    expect(m.subject).toMatch(/^You're now the program lead for "P"/);
    expect(m.html).toContain("M &lt;C&gt; made you the program lead");
    expect(m.html).toContain("from pm@bu.edu");
  });

  it("suggestion verdicts: accepted lists changes and keeps; declined quotes the note", async () => {
    send.mockResolvedValue({ data: { data: [] }, error: null });
    await sendSuggestionVerdict({ to: "f@bu.edu", projectTitle: "P", verdict: "accepted", changed: ["Tech", "Topics"], kept: ["Public summary"], url: "https://x/p" });
    await sendSuggestionVerdict({ to: "f@bu.edu", projectTitle: "P", verdict: "rejected", note: "<no>", reviewer: "R" });
    const [ok, no] = send.mock.calls.map((c) => c[0][0]);
    expect(ok.subject).toMatch(/was accepted/);
    expect(ok.html).toContain("<strong>Tech</strong> and <strong>Topics</strong>");
    expect(ok.html).toContain("We kept <strong>Public summary</strong> as it was");
    expect(ok.html).toContain('href="https://x/p"');
    expect(no.subject).toMatch(/^About your correction/);
    expect(no.html).toContain("&lt;no&gt;");
    expect(no.html).not.toContain("See the project page");
  });

  it("wrap-up notices send nothing without a key", async () => {
    delete process.env.RESEND_API_KEY;
    expect(await sendWrapUpNotice({ kind: "approved", to: "a@bu.edu", url: "u", projectTitle: "P" })).toEqual({ sent: false });
    expect(send).not.toHaveBeenCalled();
  });
});
