import { describe, it, expect } from "vitest";
import { semesterRank, currentTerm, termsEqual, canonicalTerm } from "./semester";

describe("semesterRank", () => {
  it("ranks later calendar terms higher", () => {
    expect(semesterRank("Spring 2026")).toBeGreaterThan(semesterRank("Fall 2025"));
    expect(semesterRank("Fall 2025")).toBeGreaterThan(semesterRank("Summer 2025"));
    expect(semesterRank("Summer 2025")).toBeGreaterThan(semesterRank("Spring 2025"));
    expect(semesterRank("Spring 2025")).toBeGreaterThan(semesterRank("Fall 2024"));
  });
  it("is case-insensitive and tolerant of spacing", () => {
    expect(semesterRank("fall 2025")).toBe(semesterRank("Fall 2025"));
  });
  it("returns 0 for unparseable/empty (never wins a comparison)", () => {
    expect(semesterRank("")).toBe(0);
    expect(semesterRank(null)).toBe(0);
    expect(semesterRank(undefined)).toBe(0);
    expect(semesterRank("TBD")).toBe(0);
    expect(semesterRank("Spring 2026")).toBeGreaterThan(semesterRank("TBD"));
  });
});

describe("currentTerm", () => {
  it("maps Jan–May to Spring, Jun–Aug to Summer, Sep–Dec to Fall", () => {
    expect(currentTerm(new Date(2026, 0, 1))).toBe("Spring 2026");
    expect(currentTerm(new Date(2026, 4, 31))).toBe("Spring 2026");
    expect(currentTerm(new Date(2026, 5, 1))).toBe("Summer 2026");
    expect(currentTerm(new Date(2026, 7, 31))).toBe("Summer 2026");
    expect(currentTerm(new Date(2026, 8, 1))).toBe("Fall 2026");
    expect(currentTerm(new Date(2026, 11, 31))).toBe("Fall 2026");
  });
});

describe("termsEqual", () => {
  it("compares by rank, falling back to text", () => {
    expect(termsEqual("fall 2025", "Fall  2025")).toBe(true);
    expect(termsEqual("Fall 2025", "Spring 2026")).toBe(false);
    expect(termsEqual("", "")).toBe(true);
  });
});

describe("canonicalTerm", () => {
  it("normalises spelling and drops anything around the term", () => {
    expect(canonicalTerm("fall 2026")).toBe("Fall 2026");
    expect(canonicalTerm("  SPRING2027 (draft) ")).toBe("Spring 2027");
    expect(canonicalTerm("next term")).toBe("");
  });
});
