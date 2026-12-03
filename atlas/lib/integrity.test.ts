import { describe, it, expect } from "vitest";
import { personValueProblems, repoUrlProblems, projectIntegrity } from "./integrity";
import type { Project, Run } from "./types";

// Fictional data only.
const run = (o: Partial<Run> = {}): Run => ({ term: "Fall 2025", course: "DS519", discipline: "SWE", students: [], ...o });
const project = (o: Partial<Project> = {}): Project =>
  ({ id: "demo-proj", title: "Demo", blurb: "A tool that maps bus stops for a city agency.", partner: "Example Org",
     clientType: "Nonprofit", tech: ["Python"], runs: [run()], ...o }) as Project;
const causes = (p: Project) => projectIntegrity(p).map((f) => `${f.cause}:${f.field}`);

describe("personValueProblems", () => {
  it("accepts ordinary names, including a preferred-name parenthetical", () => {
    for (const v of ["Alex Rivera", "Wei (Amy) Zhang", "Jean-Luc Picard", "", "  "]) {
      expect(personValueProblems(v), v).toEqual([]);
    }
  });
  it("flags placeholders", () => {
    for (const v of ["N/A", "TBD", "no EIR", "None yet", "Teammate 2", "Mentor Mentor"]) {
      expect(personValueProblems(v), v).toEqual(["holds a placeholder, not a person"]);
    }
  });
  it("flags role labels glued to a name", () => {
    expect(personValueProblems("Class Instructor Alex Rivera")).toContain("has a role label glued to the name");
    expect(personValueProblems("Client Sam Lee")).toContain("has a role label glued to the name");
  });
  it("flags two people in one field", () => {
    expect(personValueProblems("Alex Rivera and Sam Lee")).toContain("holds more than one person");
    expect(personValueProblems("Alex Rivera // Sam Lee")).toContain("holds more than one person");
  });
  it("flags GitHub handles", () => {
    expect(personValueProblems("Alex Rivera (arivera42)")).toContain("has a GitHub handle glued to the name");
    expect(personValueProblems("Alex Rivera (@arivera)")).toContain("has a GitHub handle glued to the name");
    expect(personValueProblems("Alex Rivera (GitHub: AR)")).toContain("has a GitHub handle glued to the name");
  });
  it("flags emails", () => {
    expect(personValueProblems("alex@example.com")).toEqual(["holds an email address, not a name"]);
  });
});

describe("repoUrlProblems", () => {
  it("accepts a repo root and non-GitHub hosts", () => {
    expect(repoUrlProblems("https://github.com/example/demo")).toEqual([]);
    expect(repoUrlProblems("https://github.com/example")).toEqual([]);
    expect(repoUrlProblems("https://gitlab.com/a/b/-/tree/x")).toEqual([]);
  });
  it("flags branch, issue, .git and non-URLs", () => {
    expect(repoUrlProblems("https://github.com/example/demo/tree/dev")[0]).toMatch(/branch/);
    expect(repoUrlProblems("https://github.com/example/demo/issues/3")[0]).toMatch(/issue/);
    expect(repoUrlProblems("https://github.com/example/demo.git")).toEqual(['ends in ".git"']);
    expect(repoUrlProblems("separate org")).toEqual(["is not a valid web address"]);
  });
});

describe("projectIntegrity", () => {
  it("a clean project has no findings", () => {
    expect(projectIntegrity(project({ repoUrl: "https://github.com/example/demo" }))).toEqual([]);
  });

  it("role findings name the run and field, never the value", () => {
    const f = projectIntegrity(project({ runs: [run({ pm: "Alex Rivera and Sam Lee", classInstructors: ["TBD"] })] }));
    expect(f.map((x) => x.field)).toEqual(["runs[Fall 2025].pm", "runs[Fall 2025].classInstructors[0]"]);
    expect(f.every((x) => x.cause === "roles")).toBe(true);
    expect(JSON.stringify(f)).not.toMatch(/Alex|Sam|TBD/);
  });

  it("blurb and tech-note text rules reuse the PD sync holds", () => {
    const p = project({
      blurb: "We map bus stops. Contact alex@example.com for access.",
      techNote: "List of tools/ tech stack preferred by client e.g. Tableau, PowerBI\nPython",
      clientDesc: "db at postgres://admin:hunter2x@db.example.com/prod",
    });
    const c = causes(p);
    expect(c).toContain("contact_in_text:blurb");
    expect(c).toContain("tech_note:tech_note");
    expect(c).toContain("credentials:client_desc");
    expect(JSON.stringify(projectIntegrity(p))).not.toMatch(/alex@|hunter2/);
  });

  it("tech list rules", () => {
    const c = projectIntegrity(project({ tech: ["Power BI", "PowerBI", "Tableau", "TBD"], techNote: "e.g. Tableau, PowerBI" }))
      .map((f) => f.problem);
    expect(c.some((x) => /more than once/.test(x))).toBe(true);
    expect(c.some((x) => /placeholder/.test(x))).toBe(true);
    expect(c.some((x) => /example line/.test(x))).toBe(true);
  });

  it("url rules: Drive folder as PD, non-Drive drive link, repo branch", () => {
    const folder = "https://drive.google.com/drive/folders/abc";
    const c = causes(project({ pdUrl: folder, runs: [run({ pdUrl: folder })], driveUrl: "https://example.com/x",
      repoUrl: "https://github.com/example/demo/tree/main" }));
    expect(c).toEqual(["urls:repo_url", "urls:runs[Fall 2025].pd_url", "urls:drive_url"]);
  });

  it("run rules: malformed term, discipline mismatch, duplicate run (unknown course is not flagged)", () => {
    const c = projectIntegrity(project({ runs: [
      run({ term: "" }),
      run({ course: "Basket Weaving" }),
      run({ term: "Spring 2025", discipline: "ML" }),
      run({ term: "Spring 2025", discipline: "ML" }),
      run({ term: "Summer 2025", course: "Spark! Summer Internship", discipline: "" }),
    ] })).filter((f) => f.cause === "runs").map((f) => f.problem);
    expect(c.some((x) => /no term/.test(x))).toBe(true);
    expect(c.some((x) => /not one Atlas recognises/.test(x))).toBe(false); // rule dropped: old course codes
    expect(c.some((x) => /contradicts/.test(x))).toBe(true);
    expect(c.some((x) => /share the same term/.test(x))).toBe(true);
    expect(c.some((x) => /Summer 2025/.test(x))).toBe(false); // internships are fine
  });
});
