import { describe, expect, it } from "vitest";
import { rolesGrid, rolesSentence } from "./rolesGrid";

describe("rolesGrid", () => {
  it("spans first to last semester, fills gaps, skips empty summers, counts projects", () => {
    const g = rolesGrid({
      PM: { byTerm: { "Spring 2026": ["A"], "Fall 2026": ["A", "B", "C"] } },
      Contributor: { byTerm: { "Fall 2024": ["X"], "Summer 2025": ["Y"], "": ["Z"] } },
    });
    expect(g.terms).toEqual(["Fall 2024", "Spring 2025", "Summer 2025", "Fall 2025", "Spring 2026", "Fall 2026"]);
    expect(g.rows).toEqual([
      { role: "Contributor", cells: [1, 0, 1, 0, 0, 0] },
      { role: "PM", cells: [0, 0, 0, 0, 1, 3] },
    ]);
    expect(rolesSentence(g)).toBe("Contributor in Fall 2024 and Summer 2025; PM in Spring 2026 and Fall 2026");
  });

  it("is empty when no role has a semester", () => {
    expect(rolesGrid({ PM: { byTerm: { "": ["A"] } } })).toEqual({ terms: [], rows: [] });
  });
});
