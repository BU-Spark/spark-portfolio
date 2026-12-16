import { describe, it, expect } from "vitest";
import { ageLabel, visibilityMoves, visibilityNeedsConfirm, wrapUpState } from "./labels";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const future = "2026-12-20T00:00:00Z";
const past = "2026-12-01T00:00:00Z";

describe("wrapUpState", () => {
  it("is Not started with no row, and for a minted link nobody was sent", () => {
    expect(wrapUpState(null).key).toBe("not_started");
    expect(wrapUpState({ status: "open", expiresAt: future }, {}, NOW)).toEqual({ key: "not_started", label: "Not started", tags: [] });
  });

  it("tags a never-sent link past its date as expired but keeps it Not started", () => {
    expect(wrapUpState({ status: "open", expiresAt: past }, {}, NOW)).toEqual({ key: "not_started", label: "Not started", tags: ["link_expired"] });
  });

  it("is With {PM} once emailed, using the name when given and the email otherwise", () => {
    const row = { status: "open", emailedAt: past, emailedTo: "a.rivera@bu.edu", expiresAt: future };
    expect(wrapUpState(row, { pm: "A. Rivera" }, NOW)).toEqual({ key: "with_pm", label: "With A. Rivera", tags: [] });
    expect(wrapUpState(row, {}, NOW).label).toBe("With a.rivera@bu.edu");
  });

  it("tags sent back and link expired, and a PM-started row", () => {
    const s = wrapUpState({ status: "open", reviewNote: "Add the repo", startedBy: "pm@bu.edu", expiresAt: past }, {}, NOW);
    expect(s.key).toBe("with_pm");
    expect(s.tags).toEqual(["sent_back", "started_by_pm", "link_expired"]);
  });

  it("is With {lead} when submitted and Signed off when approved", () => {
    expect(wrapUpState({ status: "submitted", programLead: "lead@bu.edu" }, { lead: "M. Chen" }).label).toBe("With M. Chen");
    expect(wrapUpState({ status: "submitted", programLead: "lead@bu.edu" }).label).toBe("With lead@bu.edu");
    expect(wrapUpState({ status: "approved", expiresAt: past }, {}, NOW)).toEqual({ key: "signed_off", label: "Signed off", tags: [] });
  });

  it("never tags an expired link once it has left the PM", () => {
    expect(wrapUpState({ status: "submitted", expiresAt: past }, {}, NOW).tags).toEqual([]);
  });
});

describe("visibility verbs", () => {
  it("offers the two moves that apply, none for Restricted", () => {
    expect(visibilityMoves("hidden")).toEqual(["internal", "public"]);
    expect(visibilityMoves("public")).toEqual(["internal", "hidden"]);
    expect(visibilityMoves("restricted")).toEqual([]);
  });
  it("confirms going public and going back to draft only", () => {
    expect(visibilityNeedsConfirm("public")).toBe(true);
    expect(visibilityNeedsConfirm("hidden")).toBe(true);
    expect(visibilityNeedsConfirm("internal")).toBe(false);
  });
});

describe("ageLabel", () => {
  it("counts whole days", () => {
    expect(ageLabel(NOW - 3600_000, NOW)).toBe("Today");
    expect(ageLabel(NOW - 86_400_000, NOW)).toBe("1 day");
    expect(ageLabel(new Date(NOW - 3 * 86_400_000), NOW)).toBe("3 days");
    expect(ageLabel("not a date", NOW)).toBe("");
  });
});
