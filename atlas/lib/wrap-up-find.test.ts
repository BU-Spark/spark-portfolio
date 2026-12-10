import { describe, expect, it } from "vitest";
import { findUnlisted, sameBrief } from "./wrap-up-find";
import type { Project } from "./types";

const DOC = "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit";
const p = (id: string, title: string, extra: Partial<Project> = {}): Project =>
  ({
    id, title, blurb: "", clientType: "", partner: "", tech: [], images: [], runs: [],
    visibility: "hidden", ...extra,
  }) as unknown as Project;

describe("sameBrief", () => {
  it("matches the same Google Doc whatever the suffix", () => {
    expect(sameBrief(DOC, "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing")).toBe(true);
    expect(sameBrief(DOC, "https://docs.google.com/document/d/2ZzZzZzZzZzZzZzZzZzZzZzZzZ999/edit")).toBe(false);
    expect(sameBrief("https://example.org/brief/", "http://EXAMPLE.org/brief")).toBe(true);
    expect(sameBrief("", DOC)).toBe(false);
  });
});

describe("findUnlisted", () => {
  const projects = [
    p("a", "Fenway Cares: Food Pantry Map", {
      runs: [{ term: "Fall 2026", course: "DS519", discipline: "", students: [], pdUrl: DOC, sparkProgramLead: "Maria Chen" }],
    }),
    p("b", "City of Boston: Bus Equity"),
    p("c", "Secret Client: Hidden Thing", { visibility: "restricted" }),
  ];
  it("finds a project by its brief, with this semester's lead", () => {
    const m = findUnlisted(projects, {}, "Volunteer Map", DOC, "Fall 2026");
    expect(m?.project.id).toBe("a");
    expect(m?.why).toBe("brief");
    expect(m?.lead).toBe("Maria Chen");
  });
  it("finds an exact name, never a fuzzy one, never a restricted project", () => {
    expect(findUnlisted(projects, {}, "Bus Equity", "", "Fall 2026")?.project.id).toBe("b");
    expect(findUnlisted(projects, {}, "City of Boston: Bus Equty", "", "Fall 2026")).toBeNull();
    expect(findUnlisted(projects, {}, "Secret Client: Hidden Thing", "", "Fall 2026")).toBeNull();
    expect(findUnlisted(projects, {}, "Volunteer Map", "", "Fall 2026")).toBeNull();
  });
});
