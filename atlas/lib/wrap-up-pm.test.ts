import { describe, expect, it } from "vitest";
import { driveHeadsUp, fieldsWith, leadEditFlags, nextForPm, pmAction, sentenceCount, shortDate, shortName, summaryHeadsUp } from "./wrap-up-pm";
import { leadEditedKeys, emptyDraft } from "./closeout";
import type { Problem } from "./closeout";

describe("sentenceCount / summaryHeadsUp", () => {
  it("counts sentences, ignoring stray punctuation and decimals at the end", () => {
    expect(sentenceCount("")).toBe(0);
    expect(sentenceCount("One thing.")).toBe(1);
    expect(sentenceCount("One thing. Two things! Three?")).toBe(3);
    expect(sentenceCount("No full stop at the end")).toBe(1);
    expect(sentenceCount("... !")).toBe(0);
  });
  it("asks for 2 to 4 sentences, and leaves an empty summary to the server", () => {
    expect(summaryHeadsUp("")).toBeNull();
    expect(summaryHeadsUp("Students built counters.")).toBe("1 sentence so far. Say what it does and who uses it.");
    expect(summaryHeadsUp("A. B. C.")).toBeNull();
    expect(summaryHeadsUp("A. B. C. D. E.")).toBe("5 sentences. Aim for 2 to 4.");
  });
});

describe("driveHeadsUp", () => {
  it("flags Google Drive and Docs links only", () => {
    expect(driveHeadsUp("https://drive.google.com/file/d/0B7")).toMatch(/Anyone with the link/);
    expect(driveHeadsUp("https://docs.google.com/presentation/d/1bQ")).toMatch(/Anyone with the link/);
    expect(driveHeadsUp("https://github.com/BU-Spark/x")).toBeNull();
    expect(driveHeadsUp("")).toBeNull();
  });
});

describe("fieldsWith", () => {
  it("returns distinct roots in form order", () => {
    const ps: Problem[] = [
      { field: "programLead", message: "Pick", severity: "blocker" },
      { field: "contributors.2.email", message: "bad", severity: "blocker" },
      { field: "contributors.0.name", message: "bad", severity: "blocker" },
      { field: "repoUrl", message: "No repo", severity: "warning" },
      { field: "blurb", message: "Add", severity: "blocker" },
    ];
    expect(fieldsWith(ps, "blocker").map((f) => f.label)).toEqual(["Public summary", "Team & contributors", "Program lead"]);
    expect(fieldsWith(ps, "warning").map((f) => f.anchor)).toEqual(["f-repoUrl"]);
  });
});

describe("pmAction / nextForPm", () => {
  const s = (key: "not_started" | "with_pm" | "with_lead" | "signed_off", tags: ("sent_back" | "link_expired" | "started_by_pm")[] = []) => ({ key, tags });
  it("gives one button per state", () => {
    expect(pmAction(s("with_pm"))).toBe("continue");
    expect(pmAction(s("not_started"))).toBe("continue");
    expect(pmAction(s("with_pm", ["sent_back"]))).toBe("fix");
    expect(pmAction(s("with_pm", ["sent_back", "link_expired"]))).toBe("start_again");
    expect(pmAction(s("with_lead"))).toBe("view");
    expect(pmAction(s("signed_off"))).toBe("view");
  });
  it("suggests a sent-back wrap-up first, never the one just sent", () => {
    const rows = [
      { token: "a", state: s("with_pm") },
      { token: "b", state: s("with_pm", ["sent_back"]) },
      { token: "c", state: s("with_lead") },
    ];
    expect(nextForPm(rows, "x")?.token).toBe("b");
    expect(nextForPm(rows, "b")?.token).toBe("a");
    expect(nextForPm([{ token: "c", state: s("signed_off") }], "x")).toBeNull();
  });
});

describe("shortName", () => {
  it("abbreviates the first name, falls back to the email", () => {
    expect(shortName("alex de la Rivera")).toBe("A. Rivera");
    expect(shortName("Cher")).toBe("Cher");
    expect(shortName("", "a.rivera@bu.edu")).toBe("a.rivera");
    expect(shortName(null)).toBe("");
  });
});

describe("shortDate", () => {
  it("writes day and short month, empty for nothing", () => {
    expect(shortDate("2026-12-12T17:00:00Z")).toBe("12 Dec");
    expect(shortDate(null)).toBe("");
    expect(shortDate("nope")).toBe("");
  });
});

describe("lead edits on a sent-back wrap-up", () => {
  it("leadEditedKeys names only the editable fields whose value changed", () => {
    const before = { ...emptyDraft(), blurb: "A.", tech: ["React"], repoUrl: "https://x" };
    const after = { ...before, blurb: "A. Used by BU language classes.", tech: ["React"], contributors: [] };
    expect(leadEditedKeys(before, after)).toEqual(["blurb"]);
    expect(leadEditedKeys(before, { ...before, tech: ["React", "Go"] })).toEqual(["tech"]);
  });

  it("leadEditFlags: one Heads-up per edited field, in form order, so the list and outline show", () => {
    const flags = leadEditFlags(["repoUrl", "blurb"], "M. Chen", false);
    expect(flags.map((f) => f.field)).toEqual(["blurb", "repoUrl"]);
    expect(flags.every((f) => f.severity === "warning" && f.lead)).toBe(true);
    expect(flags[0].message).toMatch(/^M\. Chen changed this/);
    expect(fieldsWith(flags, "warning").map((f) => f.label)).toEqual(["Public summary", "Repository"]);
  });

  it("an existing project's read-only name fields are never flagged; a new project's are", () => {
    expect(leadEditFlags(["title", "partner", "course"], "M. Chen", false)).toEqual([]);
    expect(leadEditFlags(["title"], "your program lead", true)[0].message).toMatch(/^Your program lead changed this/);
  });
});
