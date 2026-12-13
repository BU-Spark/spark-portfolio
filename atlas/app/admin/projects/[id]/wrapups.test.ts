import { describe, expect, it } from "vitest";
import type { ProjectRequestRow } from "@/lib/queries/project-page";
import { BLANK_RUN } from "./form";
import { historyItems, latestByTerm, viewOf } from "./wrapups";

const req = (p: Partial<ProjectRequestRow> = {}): ProjectRequestRow => ({
  token: "t1", kind: "closeout", term: "Fall 2026", status: "open", recipient: "a.rivera@bu.edu",
  emailedAt: null, emailedTo: null, createdAt: "2026-12-01T10:00:00Z", expiresAt: "2026-12-30T10:00:00Z",
  submittedAt: null, reviewNote: null, reviewedAt: null, programLead: "m.chen@bu.edu", startedBy: null, ...p,
});
const runs = [{ ...BLANK_RUN, term: "Fall 2026", course: "DS519", pm: "A. Rivera", sparkProgramLead: "M. Chen" }];
const leads = [{ name: "M. Chen", email: "m.chen@bu.edu" }];
const NOW = Date.parse("2026-12-09T12:00:00Z");

describe("viewOf", () => {
  it("names the PM from the semester card and the lead from the leads list", () => {
    const v = viewOf(req({ status: "submitted", submittedAt: "2026-12-06T10:00:00Z" }), runs, leads);
    expect(v.state.label).toBe("With M. Chen");
    expect(viewOf(req({ emailedAt: "2026-12-02T10:00:00Z" }), runs, leads).state.label).toBe("With A. Rivera");
  });
  it("falls back to the address on the row", () => {
    expect(viewOf(req({ term: "Spring 2027", emailedAt: "x", emailedTo: "p@bu.edu" }), runs, []).pm).toBe("p@bu.edu");
  });
});

describe("latestByTerm", () => {
  it("keeps the newest wrap-up per semester and ignores screenshot requests", () => {
    const m = latestByTerm([req({ token: "new" }), req({ token: "old" }), req({ token: "s", kind: "screenshots", term: null })]);
    expect(m.get("fall 2026")?.token).toBe("new");
    expect(m.size).toBe(1);
  });
});

describe("historyItems", () => {
  it("mixes wrap-ups, screenshot requests and checks, newest first, with links only when there is a token", () => {
    const items = historyItems(
      [
        req({ status: "approved", reviewedAt: "2026-05-14T10:00:00Z", token: "a" }),
        req({ kind: "screenshots", term: null, token: "s", recipient: "a.rivera@bu.edu", createdAt: "2026-12-08T10:00:00Z" }),
        req({ token: "", status: "submitted", submittedAt: "2026-12-06T10:00:00Z" }),
      ],
      [{ at: "2026-05-02T10:00:00Z", term: "Spring 2026", accepted: false, findings: [{ severity: "error", message: "live site returned not found" }] }],
      runs, leads, "https://atlas.example", NOW
    );
    expect(items.map((i) => i.text)).toEqual([
      "Screenshot request to a.rivera@bu.edu",
      "Fall 2026 wrap-up sent by A. Rivera",
      "Fall 2026 wrap-up from A. Rivera, approved by M. Chen",
      "Completion check, Spring 2026",
    ]);
    expect(items[0].copyUrl).toBe("https://atlas.example/contribute/s");
    expect(items[0].cancelToken).toBe("s");
    expect(items[1].href).toBeNull();
    expect(items.slice(1).map((i) => i.cancelToken)).toEqual([undefined, undefined, undefined]);
    expect(items[2].href).toBe("/admin/closeout/a");
    expect(items[3].check).toEqual({ passed: false, detail: "live site returned not found" });
  });

  it("adds undoable merges in date order, carrying the record for the Undo button", () => {
    const merge = { id: 9, title: "Client: Old App", at: "2026-12-07T10:00:00Z", by: "lead@bu.edu", ownerOrg: "spark", blocker: null };
    const items = historyItems([req({ token: "a", createdAt: "2026-12-08T10:00:00Z" })], [], runs, leads, "", NOW, [merge]);
    expect(items.map((i) => i.text)).toEqual(["Fall 2026 wrap-up link created, not sent yet", "Client: Old App merged in by lead@bu.edu"]);
    expect(items[1]).toMatchObject({ key: "merge-9", href: null, merge });
  });
});
