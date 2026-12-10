import { describe, expect, it } from "vitest";
import type { Project, Run } from "@/lib/types";
import {
  BLANK_RUN, buildPayload, changedLabels, latestRunIndex, pickNextMissing, remapContribTerm,
  runProblems, saveBarError, saveProblem, toEditState, toStoredKey, type EditState,
} from "./form";

const run = (p: Partial<Run> = {}): Run => ({ ...BLANK_RUN, ...p });

const project = (p: Partial<Project> = {}): Project => ({
  id: "p1",
  title: "City of Boston: Bus Equity",
  blurb: "Maps bus wait times.",
  partner: "City of Boston",
  clientType: "Government",
  tech: ["Python"],
  runs: [run({ term: "Fall 2026", course: "DS519" })],
  visibility: "internal",
  ...p,
});

const form = (p: Partial<Project> = {}, f: Partial<EditState> = {}): EditState => ({ ...toEditState(project(p)), ...f });

describe("toEditState", () => {
  it("compacts images, keeps dataset uncertainty, and gives an empty project one blank card", () => {
    const s = toEditState(project({ images: [null, "/api/img/a.webp", "b.webp"], datasets: [{ label: "D", url: "https://x.org", uncertain: true }], runs: [] }));
    expect(s.images).toEqual(["/api/img/a.webp", "b.webp"]);
    expect(s.datasets[0].uncertain).toBe(true);
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0].term).toBe("");
  });
});

describe("toStoredKey", () => {
  it("unwraps resolved image urls and leaves keys alone", () => {
    expect(toStoredKey("/api/img/projects/a%20b.webp")).toBe("projects/a b.webp");
    expect(toStoredKey("projects/c.webp")).toBe("projects/c.webp");
  });
});

describe("runProblems / saveProblem", () => {
  it("flags a card with a course but no semester, and duplicates", () => {
    const p = runProblems([run({ term: "Fall 2026", course: "DS519" }), run({ course: "CS506", pm: "P. Singh" }), run({ term: "Fall 2026", course: "ds519" })]);
    expect(p.get(1)).toMatch(/no semester/);
    expect(p.get(2)).toMatch(/same semester and course/);
    expect(p.has(0)).toBe(false);
  });

  it("ignores a fully empty new card", () => {
    expect(runProblems([run({ term: "Fall 2026", course: "DS519" }), run()]).size).toBe(0);
  });

  it("blocks save on a bad link and names where to go", () => {
    expect(saveProblem(form({ repoUrl: "javascript:alert(1)" }))?.anchor).toBe("field-repo");
    const f = form();
    f.runs = [run({ term: "Fall 2026", course: "DS519", reportUrl: "nope" })];
    expect(saveProblem(f)?.anchor).toBe("run-0-reportUrl");
  });

  it("blocks save on a half-filled card, pointing at its semester", () => {
    const f = form();
    f.runs = [...f.runs, run({ course: "CS506" })];
    expect(saveProblem(f)).toEqual({ message: "1 semester card needs fixing.", anchor: "run-1-term" });
  });

  it("passes a complete form", () => {
    expect(saveProblem(form())).toBeNull();
  });
});

describe("buildPayload", () => {
  it("drops empty cards, stores image keys, and keeps labelled datasets only", () => {
    const f = form({ images: ["/api/img/a.webp"] });
    f.runs = [...f.runs, run()];
    f.datasets = [{ label: "", url: "https://a.org" }, { label: "B", url: "", uncertain: true }];
    const body = buildPayload(f, f, false);
    expect((body.runs as Run[]).length).toBe(1);
    expect(body.images).toEqual(["a.webp"]);
    expect(body.datasets).toEqual([{ label: "B", url: "", uncertain: true }]);
  });

  it("re-sends a visible project's visibility so the server re-checks the leave-Draft rule", () => {
    const f = form();
    expect(buildPayload(f, f, false).visibility).toBe("internal");
  });

  it("does not re-send visibility when the saved record already fails the rule", () => {
    const base = form({ partner: "" });
    expect(buildPayload({ ...base, title: "x" }, base, false).visibility).toBeUndefined();
  });

  it("never sends visibility for a draft, status only when changed, owner only for a super", () => {
    const base = form({ visibility: "hidden", ownerOrg: "spark", status: "active" });
    const same = buildPayload(base, base, true);
    expect(same.visibility).toBeUndefined();
    expect(same.status).toBeUndefined();
    expect(same.ownerOrg).toBeUndefined();
    const moved = { ...base, status: "complete", ownerOrg: "cds" };
    expect(buildPayload(moved, base, false)).toMatchObject({ status: "complete" });
    expect(buildPayload(moved, base, false).ownerOrg).toBeUndefined();
    expect(buildPayload(moved, base, true).ownerOrg).toBe("cds");
  });
});

describe("changedLabels", () => {
  it("names changed fields in the design's words", () => {
    const base = form();
    expect(changedLabels({ ...base, blurb: "New", repoUrl: "https://g.com/x" }, base, true)).toEqual([
      "Public summary", "Repository", "Contributors",
    ]);
  });
});

describe("latestRunIndex", () => {
  it("picks the newest semester", () => {
    expect(latestRunIndex([run({ term: "Spring 2026" }), run({ term: "Fall 2026" }), run({ term: "Fall 2025" })])).toBe(1);
    expect(latestRunIndex([])).toBe(-1);
  });
});

describe("remapContribTerm", () => {
  const rows = [{ term: "Fall 2026", firstName: "S", lastName: "", githubUsername: "", email: "" }];
  it("moves contributors with their semester", () => {
    expect(remapContribTerm(rows, [run({ term: "Fall 2026" })], 0, "Fall 2026", "Spring 2027")[0].term).toBe("Spring 2027");
  });
  it("leaves them when another card still has the old semester", () => {
    const runs = [run({ term: "Fall 2026" }), run({ term: "Fall 2026" })];
    expect(remapContribTerm(rows, runs, 0, "Fall 2026", "Spring 2027")[0].term).toBe("Fall 2026");
  });
});

describe("pickNextMissing", () => {
  const ps = [
    project({ id: "a", title: "A: One", repoUrl: null }),
    project({ id: "b", title: "B: Two", repoUrl: "https://github.com/x/y" }),
    project({ id: "c", title: "C: Three", repoUrl: null }),
    project({ id: "d", title: "D: Four", repoUrl: null, visibility: "restricted" }),
  ];
  it("counts and steps through projects missing the field, skipping Restricted", () => {
    expect(pickNextMissing(ps, "a", "repo")).toEqual({ position: 1, total: 2, next: { id: "c", title: "C: Three" } });
  });
  it("wraps around from the last one", () => {
    expect(pickNextMissing(ps, "c", "repo").next?.id).toBe("a");
  });
  it("still finds the next one after the current project was fixed", () => {
    expect(pickNextMissing(ps, "b", "repo")).toEqual({ position: 0, total: 2, next: { id: "c", title: "C: Three" } });
  });
});

describe("saveBarError", () => {
  const bad = () => {
    const f = form();
    f.runs = [...f.runs, run({ pdUrl: "https://example.com/brief" })];
    return f;
  };
  const live = { dirty: true, attempted: true, requestError: null };

  it("points a blocked save at the bad card, and clears once that card is deleted", () => {
    const f = bad();
    expect(saveBarError(f, live)).toEqual({ message: "1 semester card needs fixing", anchor: "run-1-term" });
    f.runs = f.runs.slice(0, 1);
    expect(saveBarError(f, live)).toBeNull();
  });

  it("shows nothing before a save attempt or once no edits are left", () => {
    expect(saveBarError(bad(), { ...live, attempted: false })).toBeNull();
    expect(saveBarError(bad(), { ...live, dirty: false })).toBeNull();
    expect(saveBarError(form(), { ...live, dirty: false, requestError: "the connection dropped" })).toBeNull();
  });

  it("keeps a failed request's message, with no jump link", () => {
    expect(saveBarError(form(), { ...live, requestError: "the connection dropped" })).toEqual({ message: "the connection dropped", anchor: null });
  });
});
