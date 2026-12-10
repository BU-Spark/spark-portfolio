import { describe, expect, it } from "vitest";
import { missingFields } from "@/lib/missing-info";
import type { Project } from "@/lib/types";
import {
  DEFAULT_FILTERS, blockedSentence, coerceFilters, describeFilters, filtersFromParams, filtersKey, filtersToParams,
  matchesFilters, moreFilterCount, planVisibility, projectHref, semestersLabel, shortName, termShort, type Filters,
} from "./list-logic";

const proj = (over: Partial<Project> = {}): Project => ({
  id: "p", title: "City of Boston: Bus Equity", blurb: "A summary.", partner: "City of Boston",
  clientType: "Government", tech: ["Python"], repoUrl: "https://github.com/x/y", images: ["k"],
  contributorCount: 3, visibility: "hidden", topics: ["Transit"], ownerOrg: "spark",
  runs: [{ term: "Fall 2026", course: "DS519", discipline: "Software engineering", students: [], sparkProgramLead: "Maya Chen", reportUrl: "https://r" }],
  ...over,
});

const ctx = {
  canonical: (s?: string | null) => (s ?? "").trim(),
  isMine: (p: Project) => p.id === "mine",
  isTeam: (p: Project) => (p.ownerOrg ?? "spark") === "spark",
  missing: missingFields,
};
const f = (over: Partial<Filters>): Filters => ({ ...DEFAULT_FILTERS, ...over });

describe("filter URL round trip", () => {
  it("writes only non-default values and reads them back", () => {
    const filters = f({ term: "Fall 2026", vis: "public", fields: ["repo", "tech"], mode: "all", topic: "Transit" });
    const qs = filtersToParams(filters);
    expect(qs).toContain("term=Fall+2026");
    expect(qs).not.toContain("view=");
    expect(filtersFromParams(new URLSearchParams(qs))).toEqual(filters);
  });
  it("returns null with no filter params, so sessionStorage wins", () => {
    expect(filtersFromParams(new URLSearchParams("utm=x"))).toBeNull();
    expect(filtersToParams(DEFAULT_FILTERS)).toBe("");
  });
  it("maps the old ?tab= and ?gap= deep links", () => {
    expect(filtersFromParams(new URLSearchParams("tab=needsInfo"))?.view).toBe("missing");
    expect(filtersFromParams(new URLSearchParams("tab=drafts"))?.vis).toBe("hidden");
    expect(filtersFromParams(new URLSearchParams("gap=GitHub%20repo"))?.miss).toBe("repo");
    expect(filtersFromParams(new URLSearchParams("gap=Description"))?.miss).toBe("summary");
    expect(filtersFromParams(new URLSearchParams("gap=Course"))?.view).toBe("missing");
    expect(filtersFromParams(new URLSearchParams("gap=screenshots"))?.miss).toBe("screenshots");
  });
  it("drops stale stored values instead of hiding every row", () => {
    const c = coerceFilters({ vis: "published", view: "drafts", fields: ["repo", "Images"], miss: "Description", whose: 3 });
    expect(c).toEqual(f({ fields: ["repo"] }));
  });
});

describe("matchesFilters", () => {
  it("filters by semester, visibility, missing field and topic", () => {
    const p = proj({ repoUrl: "" });
    expect(matchesFilters(p, f({ term: "Fall 2026", miss: "repo", topic: "Transit" }), ctx)).toBe(true);
    expect(matchesFilters(p, f({ term: "Spring 2026" }), ctx)).toBe(false);
    expect(matchesFilters(p, f({ vis: "public" }), ctx)).toBe(false);
    expect(matchesFilters(proj(), f({ view: "missing" }), ctx)).toBe(false);
  });
  it("combines missing fields as any-of or all-of", () => {
    const p = proj({ repoUrl: "" });
    expect(matchesFilters(p, f({ fields: ["repo", "tech"], mode: "any" }), ctx)).toBe(true);
    expect(matchesFilters(p, f({ fields: ["repo", "tech"], mode: "all" }), ctx)).toBe(false);
  });
  it("whose: my team vs everyone's", () => {
    const cds = proj({ ownerOrg: "cds" });
    expect(matchesFilters(cds, f({ whose: "team" }), ctx)).toBe(false);
    expect(matchesFilters(cds, f({ whose: "all" }), ctx)).toBe(true);
  });
  it("matches a role in any semester and searches client organisation", () => {
    expect(matchesFilters(proj(), f({ lead: "Maya Chen" }), ctx)).toBe(true);
    expect(matchesFilters(proj(), f({ q: "boston" }), ctx)).toBe(true);
    expect(matchesFilters(proj(), f({ q: "nope" }), ctx)).toBe(false);
  });
});

describe("planVisibility", () => {
  const ok = proj({ id: "a", title: "GBH: Beach Equity" });
  const noSummary = proj({ id: "b", title: "Boston Globe: Eviction Tracker", blurb: "" });
  it("names the projects that cannot leave Draft and why", () => {
    const plan = planVisibility([ok, noSummary], "public");
    expect(plan.move.map((p) => p.id)).toEqual(["a"]);
    expect(plan.skip[0].reason).toBe("stays Draft: it is missing a Public summary, which is required to leave Draft.");
  });
  it("skips projects already there and Restricted ones", () => {
    const plan = planVisibility([proj({ visibility: "public" }), proj({ visibility: "restricted" })], "public");
    expect(plan.move).toEqual([]);
    expect(plan.skip.map((s) => s.reason)).toEqual([
      "is already Public.",
      "stays Restricted: change it under Advanced on its page.",
    ]);
  });
  it("back to draft is never blocked", () => {
    expect(planVisibility([proj({ visibility: "internal", blurb: "" })], "hidden").move).toHaveLength(1);
  });
  it("lists several blockers in one sentence", () => {
    expect(blockedSentence(["Public summary", "Client organisation", "A semester with course and term"])).toBe(
      "it is missing a Public summary, a Client organisation and a semester with course and term, which are required to leave Draft."
    );
  });
});

describe("display helpers", () => {
  it("abbreviates semesters oldest first", () => {
    expect(termShort("Fall 2026")).toBe("FA 26");
    expect(semestersLabel({ runs: [{ term: "Fall 2026" }, { term: "Fall 2025" }, { term: "Spring 2026" }, { term: "Fall 2026" }] as Project["runs"] }))
      .toBe("FA 25 · SP 26 · FA 26");
  });
  it("shortens names but never mangles an email", () => {
    expect(shortName("Maya Chen")).toBe("M. Chen");
    expect(shortName("Mónica de la Cruz")).toBe("M. Cruz");
    expect(shortName("Cher")).toBe("Cher");
    expect(shortName("a@bu.edu")).toBe("a@bu.edu");
    expect(shortName(null)).toBe("");
  });
  it("counts and describes filters", () => {
    const x = f({ term: "Fall 2026", vis: "public", miss: "repo", topic: "Transit" });
    expect(moreFilterCount(x)).toBe(1);
    expect(describeFilters(x).join(" · ")).toBe("Fall 2026 · Public · missing Repository · topic Transit");
  });
});

describe("projectHref", () => {
  // Missing Public summary and Final report (the latest semester has no report).
  const miss = missingFields(proj({ blurb: "", runs: [{ term: "Fall 2026", course: "DS519", discipline: "", students: [] }] }));
  const all = f({});
  const missing = f({ view: "missing" });
  const report = miss.find((m) => m.key === "report")!;

  it("plain link outside Missing info", () => {
    expect(projectHref("a b", all, miss)).toBe("/admin/projects/a%20b");
  });
  it("a chip starts the walk on its field", () => {
    expect(projectHref("a b", all, miss, report)).toBe("/admin/projects/a%20b?missing=report#field-report");
  });
  it("from Missing info: the filtered field, else the first missing one", () => {
    expect(projectHref("a b", missing, miss)).toBe("/admin/projects/a%20b?missing=summary#field-summary");
    expect(projectHref("a b", f({ view: "missing", fields: ["report"] }), miss)).toBe("/admin/projects/a%20b?missing=report#field-report");
    expect(projectHref("a b", f({ view: "missing", miss: "report" }), miss)).toBe("/admin/projects/a%20b?missing=report#field-report");
  });
  it("from Missing info with nothing missing: plain link", () => {
    expect(projectHref("a b", missing, [])).toBe("/admin/projects/a%20b");
  });
});

describe("filtersKey", () => {
  it("is per admin, case-insensitive", () => {
    expect(filtersKey("Super@bu.edu")).toBe(filtersKey("super@bu.edu"));
    expect(filtersKey("super@bu.edu")).not.toBe(filtersKey("cds@bu.edu"));
  });
});
