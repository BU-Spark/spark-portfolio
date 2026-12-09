import { describe, it, expect } from "vitest";
import { catalogue } from "./one-pager-ai";
import type { Project } from "./types";

const base = { blurb: "Built a map.", partner: "City of Boston", clientType: "Government", tech: ["Python"] };

describe("catalogue (what the model sees)", () => {
  it("carries only public fields", () => {
    const p = {
      ...base, id: "a", title: "City of Boston: Map", visibility: "internal",
      contacts: [{ name: "Jane Client", email: "jane@boston.gov" }],
      driveUrl: "https://drive.google.com/secret", techNote: "raw PD cell", pm: "Pat Manager",
      runs: [{ term: "Fall 2024", course: "DS519", discipline: "DS", students: ["Stu Dent"], teamId: "T9", pm: "Pat Manager" }],
    } as unknown as Project;
    const out = catalogue([p]);
    for (const secret of ["Jane Client", "jane@boston.gov", "drive.google", "raw PD cell", "Pat Manager", "Stu Dent", "T9"]) {
      expect(out).not.toContain(secret);
    }
    expect(JSON.parse(out)).toMatchObject({ id: "a", client: "City of Boston", when: "Fall 2024", public: false });
  });
  it("leaves out hidden drafts", () => {
    const p = { ...base, id: "h", title: "Draft", visibility: "hidden", runs: [] } as unknown as Project;
    expect(catalogue([p])).toBe("");
  });
});
