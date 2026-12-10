import { describe, expect, it } from "vitest";
import { driveHeadsUp, fieldsWith, nextForPm, pmAction, sentenceCount, shortDate, shortName, summaryHeadsUp } from "./wrap-up-pm";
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
