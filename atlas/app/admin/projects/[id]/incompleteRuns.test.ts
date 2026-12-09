import { describe, expect, it } from "vitest";
import type { Run } from "@/lib/types";
import { incompleteRuns } from "./incompleteRuns";

const run = (patch: Partial<Run> = {}): Run => ({
  term: "",
  course: "",
  discipline: "",
  students: [],
  teamId: null,
  pm: null,
  eirIsInstructor: false,
  classInstructors: [],
  pdUrl: null,
  ...patch,
});

describe("incompleteRuns", () => {
  it("passes complete runs and fully empty placeholders", () => {
    expect(incompleteRuns([run({ term: "Fall 2025", course: "DS519" }), run(), run({ term: "  " })])).toEqual([]);
  });

  it("flags a run with only one of term/course", () => {
    expect(incompleteRuns([run({ term: "Fall 2025" }), run({ course: "DS519" })])).toEqual([0, 1]);
  });

  it("flags a run with data but no term or course", () => {
    expect(
      incompleteRuns([
        run({ term: "Fall 2025", course: "DS519" }),
        run({ pdUrl: "https://docs.google.com/x" }),
        run({ students: ["A"] }),
        run({ eirIsInstructor: true }),
      ])
    ).toEqual([1, 2, 3]);
  });

  it("ignores the derived discipline", () => {
    expect(incompleteRuns([run({ discipline: "DS" })])).toEqual([]);
  });
});
