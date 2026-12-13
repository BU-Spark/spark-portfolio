import { describe, expect, it } from "vitest";
import {
  REMIND_GAP_MS, boardAction, boardLeadToKeep, bulkPlan, canChangeLead, commonDue, remindAgainAt, remindRecipient, shotsSkipNote, sortRows, stateCounts,
  type BoardRequest, type BoardRow,
} from "./wrapups";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const later = (d: number) => new Date(NOW + d * 86_400_000).toISOString();

function row(p: Omit<Partial<BoardRow>, "request"> & { request?: Partial<BoardRequest> | null } = {}): BoardRow {
  const { request, ...rest } = p;
  return {
    key: "p1", projectId: "p1", inTerm: true, title: "A", pm: "A. Rivera", pmEmail: "a@bu.edu", pmPersonId: "1",
    url: null, lead: "",
    request: request === undefined || request === null ? null : {
      token: "t", status: "open", reviewNote: null, expiresAt: later(7), emailedAt: null, emailedTo: null,
      startedBy: null, programLead: null, ...request,
    },
    ...rest,
  };
}

describe("remindAgainAt", () => {
  it("is null when never emailed or emailed over 24h ago", () => {
    expect(remindAgainAt(null, NOW)).toBeNull();
    expect(remindAgainAt(ago(25), NOW)).toBeNull();
  });
  it("is emailedAt + 24h inside the window", () => {
    expect(remindAgainAt(ago(2), NOW)).toBe(NOW - 2 * 3600_000 + REMIND_GAP_MS);
  });
});

describe("boardAction", () => {
  const on = { emailOn: true, now: NOW };
  it("sends when not started, and says why it can't", () => {
    expect(boardAction(row(), on)).toEqual({ kind: "send" });
    expect(boardAction(row({ pmEmail: null }), on).disabledReason).toBe("Add the PM's email first");
    expect(boardAction(row({ pm: null, pmEmail: null }), on).disabledReason).toMatch(/Add a PM/);
  });
  it("reminds a waiting PM once per 24h", () => {
    expect(boardAction(row({ request: { emailedAt: ago(30), emailedTo: "a@bu.edu" } }), on)).toEqual({ kind: "remind" });
    const recent = boardAction(row({ request: { emailedAt: ago(1), emailedTo: "a@bu.edu" } }), on);
    expect(recent.kind).toBe("remind");
    expect(recent.againAt).toBeGreaterThan(NOW);
  });
  it("turns reminders off without email", () => {
    expect(boardAction(row({ request: { emailedAt: ago(30) } }), { emailOn: false, now: NOW }).disabledReason).toMatch(/Email/);
  });
  it("resends an expired link only to the PM on file, never to an old address", () => {
    const r = row({ request: { emailedAt: ago(400), expiresAt: ago(1) } });
    expect(boardAction(r, on)).toEqual({ kind: "resend" });
    expect(boardAction({ ...r, pmEmail: null }, on).disabledReason).toBe("Add the PM's email first");
    const emailed = row({ pmEmail: null, request: { emailedAt: ago(400), emailedTo: "a@bu.edu", expiresAt: ago(1) } });
    expect(boardAction(emailed, on).disabledReason).toBe("Add the PM's email first");
    expect(remindRecipient({ ...emailed, pmEmail: "new@bu.edu" }, NOW)).toBe("new@bu.edu");
    // A live link still follows its holder.
    expect(remindRecipient(row({ pmEmail: "new@bu.edu", request: { emailedTo: "a@bu.edu" } }), NOW)).toBe("a@bu.edu");
  });
  it("reviews submitted, opens signed off, nothing for a PM-started row outside the semester", () => {
    expect(boardAction(row({ request: { status: "submitted" } }), on).kind).toBe("review");
    expect(boardAction(row({ request: { status: "approved" } }), on).kind).toBe("open");
    expect(boardAction(row({ inTerm: false, projectId: null, request: { startedBy: "pm@bu.edu" } }), on).kind).toBe("none");
  });
});

describe("bulkPlan", () => {
  it("counts emails, recent skips and missing emails", () => {
    const rows = [
      row({ key: "a" }),
      row({ key: "b", pmEmail: null }),
      row({ key: "c", request: { emailedAt: ago(30), emailedTo: "c@bu.edu" } }),
      row({ key: "d", request: { emailedAt: ago(2), emailedTo: "d@bu.edu" } }),
      row({ key: "e", pmEmail: null, request: { startedBy: "e@bu.edu", emailedAt: null } }),
      row({ key: "f", pm: null, pmEmail: null }),
      row({ key: "g", inTerm: false, request: { startedBy: "g@bu.edu" } }),
    ];
    const p = bulkPlan(rows, NOW);
    expect(p.sendIds).toEqual(["a", "b"]);
    expect(p.sendEmails).toBe(1);
    expect(p.remindIds).toEqual(["c", "e"]);
    expect(p.remindSkippedRecent).toBe(1);
    expect(p.remindNoEmail).toBe(0);
  });
});

describe("canChangeLead", () => {
  const admin = { email: "x@bu.edu", isSuper: false };
  it("lets any admin set it before submit", () => {
    expect(canChangeLead(admin, null)).toBe(true);
    expect(canChangeLead(admin, { status: "open", programLead: "m@bu.edu" })).toBe(true);
  });
  it("once submitted, only the named lead or a super", () => {
    expect(canChangeLead(admin, { status: "submitted", programLead: "m@bu.edu" })).toBe(false);
    expect(canChangeLead({ email: "M@bu.edu", isSuper: false }, { status: "submitted", programLead: "m@bu.edu" })).toBe(true);
    expect(canChangeLead({ ...admin, isSuper: true }, { status: "submitted", programLead: "m@bu.edu" })).toBe(true);
  });
  it("never after sign-off for a non-super", () => {
    expect(canChangeLead(admin, { status: "approved", programLead: "x@bu.edu" })).toBe(false);
  });
});

describe("boardLeadToKeep (a PM's stale form vs the board's lead select)", () => {
  it("keeps the lead an admin set after the form loaded", () => {
    expect(boardLeadToKeep({ programLead: "new@bu.edu" }, "old@bu.edu", "old@bu.edu")).toBe("new@bu.edu");
  });
  it("lets the PM's own change through when nothing changed behind them", () => {
    expect(boardLeadToKeep({ programLead: "old@bu.edu" }, "mine@bu.edu", "old@bu.edu")).toBeNull();
    expect(boardLeadToKeep({ programLead: "OLD@bu.edu " }, "mine@bu.edu", "old@bu.edu")).toBeNull();
  });
  it("no conflict when the form already holds the stored lead", () => {
    expect(boardLeadToKeep({ programLead: "new@bu.edu" }, "new@bu.edu", "old@bu.edu")).toBeNull();
  });
  it("an admin clearing the lead is kept too", () => {
    expect(boardLeadToKeep({ programLead: "" }, "old@bu.edu", "old@bu.edu")).toBe("");
  });
  it("no guard for an older client (no base) or a draft never saved", () => {
    expect(boardLeadToKeep({ programLead: "new@bu.edu" }, "old@bu.edu", undefined)).toBeNull();
    expect(boardLeadToKeep({}, "old@bu.edu", "old@bu.edu")).toBeNull();
    expect(boardLeadToKeep(null, "old@bu.edu", "old@bu.edu")).toBeNull();
  });
});

describe("ordering and counts", () => {
  const rows = [
    row({ key: "done", title: "Z", request: { status: "approved" } }),
    row({ key: "new", title: "B" }),
    row({ key: "lead", title: "Y", request: { status: "submitted" } }),
    row({ key: "pm", title: "A", request: { emailedAt: ago(30) } }),
  ];
  it("puts the lead's work first and signed off last", () => {
    expect(sortRows(rows, NOW).map((r) => r.key)).toEqual(["lead", "pm", "new", "done"]);
  });
  it("counts by state", () => {
    expect(stateCounts(rows, NOW)).toEqual({ not_started: 1, with_pm: 1, with_lead: 1, signed_off: 1 });
  });
  it("finds the most common due date among open wrap-ups", () => {
    const due = [row({ request: { expiresAt: "2026-12-12T00:00:00Z" } }), row({ request: { expiresAt: "2026-12-12T05:00:00Z" } }),
      row({ request: { expiresAt: "2026-12-20T00:00:00Z" } }), row({ request: { status: "submitted", expiresAt: "2026-12-30T00:00:00Z" } })];
    expect(commonDue(due)).toBe("2026-12-12");
    expect(commonDue([row()])).toBeNull();
  });
});

describe("shotsSkipNote", () => {
  it("is empty when nothing is skipped", () => expect(shotsSkipNote(0, 0)).toBe(""));
  it("names one project with no PM", () =>
    expect(shotsSkipNote(1, 0)).toBe("1 project is skipped because it has no PM. Add it on the row to include it."));
  it("names several with no PM email", () =>
    expect(shotsSkipNote(0, 2)).toBe("2 projects are skipped because they have no PM email. Add them on the row to include them."));
  it("splits mixed reasons", () =>
    expect(shotsSkipNote(1, 2)).toBe("3 projects are skipped because 1 has no PM, 2 have no PM email. Add them on the row to include them."));
});

describe("semesterSummary", () => {
  it("counts states and days to the common due date", async () => {
    const { semesterSummary } = await import("./wrapups");
    const due = new Date(NOW + 9 * 86_400_000);
    const iso = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}T12:00:00`;
    const s = semesterSummary(
      [row({ request: { status: "approved" } }), row({ key: "p2", request: { expiresAt: iso, emailedAt: ago(1) } }), row({ key: "p3" })],
      NOW
    );
    expect(s.total).toBe(3);
    expect(s.counts).toEqual({ not_started: 1, with_pm: 1, with_lead: 0, signed_off: 1 });
    expect(s.days).toBe(9);
  });
  it("has no days when nothing is open", async () => {
    const { semesterSummary } = await import("./wrapups");
    expect(semesterSummary([row()], NOW).days).toBeNull();
  });
});
