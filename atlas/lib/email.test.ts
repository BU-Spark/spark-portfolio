import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
const send = vi.fn();
vi.mock("resend", () => ({ Resend: class { batch = { send }; } }));

const { sendUploadInvites, recordSends, sendWrapUpNotice, sendSuggestionNotice, shortName, dueLabel, daysUntil, wrapUpSummary } =
  await import("./email");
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

describe("wrap-up emails to the PM", () => {
  beforeEach(() => { send.mockReset(); process.env.RESEND_API_KEY = "k"; send.mockResolvedValue({ data: { data: [] }, error: null }); });
  const due = "2026-12-12T17:00:00Z"; // Sat 12 December in Boston
  const sentMsgs = () => send.mock.calls.flatMap((c) => c[0]);

  it("invitation: short name and due date in the subject, lead named, permanent link in the footnote", async () => {
    await sendUploadInvites([{ to: "pm@bu.edu", url: "https://atlas.test/contribute/T", projectTitle: "BU Sustainability: Bike Counts", expiresAt: due, kind: "closeout", term: "Fall 2026", toName: "A. Rivera", leadName: "J. Okafor" }]);
    const [m] = sentMsgs();
    expect(m.subject).toBe("Wrap up Bike Counts by Sat 12 Dec");
    expect(m.html).toContain("Hi A. Rivera,");
    expect(m.html).toContain("<strong>BU Sustainability: Bike Counts</strong> for Fall 2026");
    expect(m.html).toContain("Your program lead is <strong>J. Okafor</strong>. They sign it off. It is due <strong>Sat 12 December</strong>.");
    expect(m.html).toContain(">Start your wrap-up</a>");
    expect(m.html).toContain("Or go to atlas.test/wrap-up any time");
    // The real logo from the link's origin, not a text tile.
    expect(m.html).toContain('src="https://atlas.test/spark-logo.png"');
    expect(m.replyTo).toBe("buspark@bu.edu");
  });

  it("invitation without names still reads: 'Hi,' and no lead sentence", async () => {
    await sendUploadInvites([{ ...invite(1), kind: "closeout", expiresAt: due }]);
    const [m] = sentMsgs();
    expect(m.html).toContain("Hi,");
    expect(m.html).not.toContain("Your program lead is");
  });

  it("reminder: days left in the subject, replies go to the lead when known", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-05T17:00:00Z") });
    try {
      await sendUploadInvites([
        { ...invite(2), projectTitle: "BU Sustainability: Bike Counts", expiresAt: due, kind: "closeout", reminder: true, leadName: "J. Okafor", leadEmail: "jo@bu.edu" },
        { ...invite(3), projectTitle: "A <Project>", expiresAt: due, kind: "closeout", reminder: true },
      ]);
    } finally {
      vi.useRealTimers();
    }
    const [withLead, without] = sentMsgs();
    expect(withLead.subject).toBe("Reminder: Bike Counts wrap-up is due in 7 days");
    expect(withLead.replyTo).toBe("jo@bu.edu");
    expect(withLead.html).toContain("it goes to J. Okafor.");
    expect(withLead.html).toContain(">Continue your wrap-up</a>");
    expect(without.replyTo).toBe("buspark@bu.edu");
    expect(without.html).toContain("A &lt;Project&gt;");
    expect(without.html).toContain('href="https://x/3"');
  });

  it("sent back: who sent it, the note quoted and escaped", async () => {
    await sendUploadInvites([{ ...invite(1), projectTitle: "City of Boston: Curb Use", expiresAt: due, kind: "closeout", note: "<b>fix</b>", fromName: "M. Chen" }]);
    const [m] = sentMsgs();
    expect(m.subject).toBe("M. Chen sent back your Curb Use wrap-up");
    expect(m.html).toContain("&lt;b&gt;fix&lt;/b&gt;");
    expect(m.html).not.toContain("<b>fix</b>");
    expect(m.html).toContain(">See note and fix</a>");
    expect(m.html).toContain("Still due Sat 12 December.");
  });

  it("screenshot request and screenshots sent back (with and without a note)", async () => {
    await sendUploadInvites([
      { ...invite(1), projectTitle: "MAPC: Climate Events", term: "Spring 2026", fromName: "M. Chen" },
      { ...invite(3), projectTitle: "MAPC: Climate Events", sentBack: true, note: "<i>blurry</i>", fromName: "M. Chen" },
      { ...invite(4), sentBack: true },
    ]);
    const [ask, withNote, without] = sentMsgs();
    expect(ask.subject).toBe("Can you add screenshots of Climate Events?");
    expect(ask.html).toContain("<strong>MAPC: Climate Events</strong> (Spring 2026). Could you add up to 4?");
    expect(ask.html).toContain("Asked by M. Chen.");
    expect(withNote.subject).toBe("M. Chen sent back your Climate Events screenshots");
    expect(withNote.html).toContain("&lt;i&gt;blurry&lt;/i&gt;");
    expect(without.subject).toBe("BU Spark! sent back your P4 screenshots");
    expect(without.html).toContain("Your screenshots are still there.");
    expect(without.html).toContain('href="https://x/4"');
  });
});

describe("wrap-up hand-offs", () => {
  beforeEach(() => { send.mockReset(); process.env.RESEND_API_KEY = "k"; send.mockResolvedValue({ data: { data: [] }, error: null }); });
  const base = { to: "a@bu.edu", url: "https://atlas.test/p", projectTitle: "City of Boston: Bus Equity", term: "Fall 2026" };
  const last = () => send.mock.calls.at(-1)![0][0];

  it("submitted: to the lead, from the PM, with the summary", async () => {
    expect(await sendWrapUpNotice({ ...base, kind: "submitted", toName: "M. Chen", fromName: "A. Rivera", summary: "4 fields change." })).toEqual({ sent: true });
    expect(last().subject).toBe("Wrap-up from A. Rivera for City of Boston: Bus Equity is waiting for you");
    expect(last().html).toContain("Hi M. Chen,");
    expect(last().html).toContain("4 fields change.");
    expect(last().html).toContain("Approving never makes a project public.");
  });

  it("receipt: says the lead was emailed only when they were", async () => {
    await sendWrapUpNotice({ ...base, kind: "receipt", leadName: "J. Okafor", leadEmailed: true });
    expect(last().subject).toBe("Sent to J. Okafor: Bus Equity wrap-up");
    expect(last().html).toContain("is now with J. Okafor. They have been emailed.");
    expect(last().html).toContain(">View what you sent</a>");
    await sendWrapUpNotice({ ...base, kind: "receipt" });
    expect(last().subject).toBe("Sent to your program lead: Bus Equity wrap-up");
    expect(last().html).not.toContain("They have been emailed");
  });

  it("approved: signed off, never public, lists corrections", async () => {
    await sendWrapUpNotice({ ...base, kind: "approved", fromName: "M. Chen", corrected: ["Public summary"] });
    expect(last().subject).toBe("Signed off: Bus Equity wrap-up");
    expect(last().html).toContain("M. Chen signed off your wrap-up");
    expect(last().html).toContain("Signing off does not make it public.");
    expect(last().html).toContain("M. Chen corrected 1 field before signing off: Public summary.");
  });

  it("lead changed: waiting vs still with the PM", async () => {
    await sendWrapUpNotice({ ...base, kind: "leadChanged", fromName: "M. Chen", pmName: "G. Mensah", waiting: true });
    expect(last().subject).toBe("You're now the program lead for City of Boston: Bus Equity");
    expect(last().html).toContain(
      "M. Chen made you the program lead for <strong>City of Boston: Bus Equity</strong> (Fall 2026). Its wrap-up from G. Mensah is waiting for your sign-off."
    );
    expect(last().html).toContain(">Review wrap-up</a>");
    await sendWrapUpNotice({ ...base, kind: "leadChanged", waiting: false });
    expect(last().html).toContain("Its wrap-up is still with the PM.");
    expect(last().html).toContain(">Open wrap-up</a>");
  });

  it("send nothing without a key", async () => {
    delete process.env.RESEND_API_KEY;
    expect(await sendWrapUpNotice({ ...base, kind: "approved" })).toEqual({ sent: false });
    expect(await sendSuggestionNotice({ verdict: "accepted", to: "h@bu.edu", url: "u", projectTitle: "P" })).toEqual({ sent: false });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("suggestion emails", () => {
  beforeEach(() => { send.mockReset(); process.env.RESEND_API_KEY = "k"; send.mockResolvedValue({ data: { data: [] }, error: null }); });
  const base = { to: "h@bu.edu", url: "https://atlas.test/projects/p1", projectTitle: "Spare-It: Contamination", toName: "H. Wu" };
  const last = () => send.mock.calls.at(-1)![0][0];

  it("accepted: what changed and what was kept", async () => {
    await sendSuggestionNotice({ ...base, verdict: "accepted", changed: ["Live site or demo", "Tech"], kept: ["Public summary"] });
    expect(last().subject).toBe("Your correction to Spare-It: Contamination was accepted");
    expect(last().html).toContain(
      "We changed <strong>Live site or demo</strong> and <strong>Tech</strong>. We kept the Public summary as it was."
    );
    expect(last().html).toContain(">See the project page</a>");
  });

  it("declined: the note and who wrote it, no button", async () => {
    await sendSuggestionNotice({ ...base, verdict: "rejected", note: "Keep the <old> link.", fromName: "M. Chen" });
    expect(last().subject).toBe("About your correction to Spare-It: Contamination");
    expect(last().html).toContain('"Keep the &lt;old&gt; link." (M. Chen)');
    expect(last().html).not.toContain("<a href");
  });
});

describe("helpers", () => {
  it("shortName, dueLabel, daysUntil, wrapUpSummary", () => {
    expect(shortName("BU Sustainability: Bike Counts")).toBe("Bike Counts");
    expect(shortName("Solo")).toBe("Solo");
    expect(dueLabel("2026-12-12T17:00:00Z")).toBe("Sat 12 December");
    expect(dueLabel("nope")).toBe("");
    expect(daysUntil("2026-12-12T17:00:00Z", Date.parse("2026-12-05T17:00:00Z"))).toBe(7);
    expect(wrapUpSummary({ fields: 4, added: 2, screenshots: 3, required: 0, headsUp: 1 })).toBe(
      "4 fields change, 2 contributors added, 3 screenshots. No required fixes, 1 heads-up."
    );
    expect(wrapUpSummary({ fields: 1, added: 1, screenshots: 1, required: 0, headsUp: 0 })).toBe(
      "1 field changes, 1 contributor added, 1 screenshot. No required fixes, no heads-ups."
    );
    expect(wrapUpSummary({ fields: 9, added: 3, screenshots: 0, required: 0, headsUp: 2, newProject: true })).toBe(
      "A new project, 3 contributors, 0 screenshots. No required fixes, 2 heads-ups."
    );
  });
});
