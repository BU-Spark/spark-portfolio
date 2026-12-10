import { describe, it, expect } from "vitest";
import { missingFields, requiredToLeaveDraft, LEAVE_DRAFT_SEMESTER } from "./missing-info";
import { publishBlockers } from "./project";
import type { Project, Run } from "./types";

const run = (over: Partial<Run> = {}): Run => ({
  term: "Fall 2025", course: "DS 539", discipline: "Data Science", students: [], teamId: null,
  reportUrl: "https://drive.example/report", ...over,
});

const project = (over: Partial<Project> = {}): Project => ({
  id: "p1", title: "A: B", blurb: "A summary.", partner: "Client", clientType: "Nonprofit",
  tech: ["React"], repoUrl: "https://github.com/x/y", images: ["a.webp"], runs: [run()],
  contributorCount: 3, ...over,
});

const keys = (p: Project) => missingFields(p).map((f) => f.key);

describe("missingFields", () => {
  it("is empty for a complete project", () => {
    expect(missingFields(project())).toEqual([]);
  });

  it("flags all seven, in display order", () => {
    const p = project({ blurb: " ", partner: "", repoUrl: "", images: [], tech: [], contributorCount: 0, runs: [run({ reportUrl: null })] });
    expect(keys(p)).toEqual(["summary", "client", "repo", "screenshots", "report", "tech", "team"]);
  });

  it("reads the final report from the latest semester only", () => {
    const p = project({ runs: [run({ term: "Spring 2024" }), run({ term: "Fall 2026", reportUrl: "" })] });
    expect(keys(p)).toEqual(["report"]);
  });

  it("never flags Team on a public payload (no contributorCount)", () => {
    expect(keys(project({ contributorCount: undefined }))).not.toContain("team");
  });

  it("marks only summary and client as required to leave Draft", () => {
    expect(missingFields(project({ blurb: "", partner: "", repoUrl: "" })).map((f) => f.requiredToLeaveDraft)).toEqual([true, true, false]);
  });
});

describe("requiredToLeaveDraft", () => {
  it("needs a public summary, a client organisation and a semester with course and term", () => {
    expect(requiredToLeaveDraft(project())).toEqual([]);
    expect(requiredToLeaveDraft(project({ blurb: "", partner: " ", runs: [run({ course: "" })] }))).toEqual([
      "Public summary", "Client organisation", LEAVE_DRAFT_SEMESTER,
    ]);
  });

  it("is what the server-side gate (publishBlockers) enforces", () => {
    const p = project({ partner: "" });
    expect(publishBlockers(p)).toEqual(requiredToLeaveDraft(p));
  });
});
