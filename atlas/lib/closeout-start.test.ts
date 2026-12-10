import { describe, it, expect } from "vitest";
import {
  buEmail,
  cleanStartInput,
  startTerm,
  decideStart,
  possibleMatches,
  pmNameFor,
  newProjectRun,
  sameProposed,
  onFileEmails,
} from "./closeout-start";
import { buildIndex } from "./import-match";
import { coerceDraft, validateCloseout, hasBlockers } from "./closeout";
import type { Project, Run } from "./types";

const proj = (id: string, title: string, runs: Partial<Run>[] = []): Project =>
  ({ id, title, ownerOrg: "spark", runs: runs.map((r) => ({ term: "", course: "", discipline: "", students: [], ...r })) }) as Project;

const pantry = proj("pantry", "Food Pantry Finder", [{ term: "Fall 2026", course: "DS519", pm: "Pat Example" }]);
const transit = proj("transit", "Harbor Transit Dashboard", [{ term: "Spring 2026", course: "DS519" }]);
const index = buildIndex([pantry, transit]);

describe("buEmail", () => {
  it("accepts only @bu.edu, lowercased", () => {
    expect(buEmail(" Pat@BU.edu ")).toBe("pat@bu.edu");
    expect(buEmail("pat@bu.edu.evil.com")).toBeNull();
    expect(buEmail("pat@gmail.com")).toBeNull();
    expect(buEmail("")).toBeNull();
    expect(buEmail(null)).toBeNull();
  });
});

describe("cleanStartInput", () => {
  it("trims and accepts a name with an optional link", () => {
    expect(cleanStartInput({ name: "  Food  Pantry ", pdUrl: "" })).toEqual({ name: "Food Pantry", pdUrl: "" });
    expect(cleanStartInput({ name: "X App", pdUrl: "https://docs.example.org/d" })).toEqual({
      name: "X App",
      pdUrl: "https://docs.example.org/d",
    });
  });
  it("refuses missing, punctuation-only, over-long names and bad links", () => {
    expect("error" in cleanStartInput({})).toBe(true);
    expect("error" in cleanStartInput(null)).toBe(true);
    expect("error" in cleanStartInput({ name: "!!!" })).toBe(true);
    expect("error" in cleanStartInput({ name: "a".repeat(201) })).toBe(true);
    expect("error" in cleanStartInput({ name: "ok name", pdUrl: "javascript:alert(1)" })).toBe(true);
    expect("error" in cleanStartInput({ name: { x: 1 } })).toBe(true);
  });
});

describe("startTerm", () => {
  const nov = new Date(2026, 10, 15);
  it("is always the current term for a PM, whatever they pass", () => {
    expect(startTerm("Spring 2020", false, nov)).toBe("Fall 2026");
  });
  it("lets an admin pick a canonical term, and ignores junk", () => {
    expect(startTerm("spring 2027", true, nov)).toBe("Spring 2027");
    expect(startTerm("next year", true, nov)).toBe("Fall 2026");
  });
});

describe("decideStart", () => {
  const base = { index, aliases: {}, term: "Fall 2026", email: "pat@bu.edu" };
  it("binds only an exact match with a run this term and the email on file", () => {
    const d = decideStart({ ...base, name: "Food Pantry Finder", onFile: () => new Set(["pat@bu.edu"]) });
    expect(d).toEqual({ kind: "project", project: pantry });
  });
  it("never binds when the email is not on file — no one else's team data", () => {
    const d = decideStart({ ...base, name: "Food Pantry Finder", onFile: () => new Set(["other@bu.edu"]) });
    expect(d).toEqual({ kind: "new", suggestion: pantry });
  });
  it("never binds a fuzzy match", () => {
    const d = decideStart({ ...base, name: "Food Pantry Findr", onFile: () => new Set(["pat@bu.edu"]) });
    expect(d).toEqual({ kind: "new", suggestion: pantry });
  });
  it("does not bind a project with no run this term", () => {
    const d = decideStart({ ...base, name: "Harbor Transit Dashboard", onFile: () => new Set(["pat@bu.edu"]) });
    expect(d).toEqual({ kind: "new", suggestion: transit });
  });
  it("follows aliases", () => {
    const d = decideStart({ ...base, aliases: { "pantry app": "pantry" }, name: "Pantry App", onFile: () => new Set(["pat@bu.edu"]) });
    expect(d.kind).toBe("project");
  });
  it("a project the PM confirmed stands in for the name match, under the same rules", () => {
    // The name alone matches nothing, but the PM said "Yes, this is it".
    const yes = { ...base, name: "Something Else Entirely", confirmed: pantry };
    expect(decideStart({ ...yes, onFile: () => new Set(["pat@bu.edu"]) })).toEqual({ kind: "project", project: pantry });
    // Not on file: never bound, but kept as the suggestion for the lead.
    expect(decideStart({ ...yes, onFile: () => new Set() })).toEqual({ kind: "new", suggestion: pantry });
  });
  it("starts a project-less request when nothing matches", () => {
    expect(decideStart({ ...base, name: "Brand New Thing", onFile: () => new Set() })).toEqual({ kind: "new", suggestion: null });
  });
});

describe("possibleMatches", () => {
  const pool = [pantry, transit, proj("a", "Pantry Food Finder"), proj("b", "Unrelated Project Name Here")];
  it("ranks exact and near names first, caps at n, skips unrelated", () => {
    const m = possibleMatches(pool, "Food Pantry Finder App", 5).map((p) => p.id);
    expect(m[0]).toBe("pantry");
    expect(m).not.toContain("b");
    expect(possibleMatches(pool, "Food Pantry Finder", 1)).toHaveLength(1);
  });
  it("returns nothing for an empty name", () => {
    expect(possibleMatches(pool, "  ")).toEqual([]);
  });
});

describe("new-project payload", () => {
  const draft = coerceDraft({
    contributors: [{ firstName: "Pat", lastName: "Example", email: "pat@bu.edu" }],
    course: " DS519 ",
    pdUrl: "https://docs.example.org/d",
  });
  it("names the PM from their contributor row, then the directory, else null", () => {
    expect(pmNameFor(draft, "PAT@bu.edu")).toBe("Pat Example");
    expect(pmNameFor(coerceDraft({}), "pat@bu.edu", [{ name: "Pat E.", email: "pat@bu.edu" }])).toBe("Pat E.");
    expect(pmNameFor(coerceDraft({}), "pat@bu.edu", [])).toBeNull();
    expect(pmNameFor(draft, null)).toBeNull();
  });
  it("builds one run: term, course, discipline from course, PD link, PM", () => {
    expect(newProjectRun(draft, "fall 2026", "Pat Example")).toEqual({
      term: "Fall 2026",
      course: "DS519",
      discipline: "SWE",
      students: [],
      teamId: null,
      pdUrl: "https://docs.example.org/d",
      pm: "Pat Example",
    });
  });
  it("de-duplicates repeat starts by name key", () => {
    expect(sameProposed("Food Pantry Finder", "food pantry finder!")).toBe(true);
    expect(sameProposed("Food Pantry", "Other")).toBe(false);
    expect(sameProposed("", "")).toBe(false);
  });
  it("collects on-file emails for the term", () => {
    const s = onFileEmails(pantry, "Fall 2026", (n) => (n === "pat example" ? "PAT@bu.edu" : null), ["T@bu.edu", ""]);
    expect([...s].sort()).toEqual(["pat@bu.edu", "t@bu.edu"]);
  });
});

describe("validateCloseout newProject mode", () => {
  const good = coerceDraft({
    blurb: "A web app that helps a city agency triage requests using a classifier and a dashboard.",
    title: "Food Pantry Finder",
    partner: "City Example",
    course: "DS519",
    programLead: "lead@example.edu",
  });
  const ctx = { topicVocabulary: [], programLeads: [{ name: "Lead", email: "lead@example.edu" }], runs: [], newProject: { term: "Fall 2026" } };
  it("passes with title, partner and course", () => {
    expect(hasBlockers(validateCloseout(good, ctx))).toBe(false);
  });
  it("requires title, partner and course and caps them", () => {
    const fields = validateCloseout(coerceDraft({ ...good, title: "", partner: "", course: "x".repeat(41) }), ctx)
      .filter((p) => p.severity === "blocker")
      .map((p) => p.field);
    expect(fields).toEqual(expect.arrayContaining(["title", "partner", "course"]));
  });
  it("blocks a non-http PD link", () => {
    expect(validateCloseout(coerceDraft({ ...good, pdUrl: "ftp://x" }), ctx).some((p) => p.field === "pdUrl")).toBe(true);
  });
  it("an existing-project close-out ignores the new-project fields", () => {
    const runs: Run[] = [{ term: "Fall 2026", course: "DS519", discipline: "SWE", students: [] }];
    expect(hasBlockers(validateCloseout(coerceDraft({ ...good, title: "", partner: "", course: "" }), { ...ctx, newProject: undefined, runs }))).toBe(false);
  });
});
