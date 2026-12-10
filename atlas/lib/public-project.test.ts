import { describe, expect, it } from "vitest";
import { displayUrl, publicMetaLine } from "./public-project";
import type { Run } from "./types";

const run = (term: string, course: string, discipline = ""): Run => ({ term, course, discipline, students: [] });

describe("publicMetaLine", () => {
  it("lists semesters oldest first, then disciplines and topics, upper-cased and deduped", () => {
    const line = publicMetaLine({
      runs: [run("Fall 2026", "DS519", "Data Science"), run("Spring 2026", "DS519", "Data Science")],
      topics: ["Transit", "Equity"],
    });
    expect(line.startsWith("SPRING 2026 · FALL 2026 · ")).toBe(true);
    expect(line.endsWith(" · TRANSIT · EQUITY")).toBe(true);
    expect(line.split(" · ").filter((s) => s === "FALL 2026")).toHaveLength(1);
  });

  it("drops empty semesters", () => {
    expect(publicMetaLine({ runs: [run("", "")], topics: [] })).not.toMatch(/^ · /);
  });
});

describe("displayUrl", () => {
  it("strips scheme, www and trailing slash", () => {
    expect(displayUrl("https://www.boston.gov/transportation/")).toBe("boston.gov/transportation");
    expect(displayUrl("http://example.org")).toBe("example.org");
  });
});
