import { describe, it, expect } from "vitest";
import {
  coerceDraft,
  validateCloseout,
  diffCloseout,
  canApprove,
  cleanProgramLeads,
  hasBlockers,
  type CloseoutDraft,
} from "./closeout";
import type { Run } from "./types";

const runs: Run[] = [{ term: "Fall 2026", course: "DS519", discipline: "SWE", students: [] }];
const leads = [{ name: "Lead One", email: "lead1@example.edu" }];
const ctx = { topicVocabulary: ["Healthcare", "Education"], programLeads: leads, runs };

function draft(over: Partial<CloseoutDraft> = {}): CloseoutDraft {
  return {
    blurb: "A web app that helps a city agency triage 311 requests using a simple classifier and a dashboard.",
    tech: ["React"],
    topics: ["Healthcare"],
    repoUrl: "https://github.com/org/repo",
    prodUrl: "",
    contributors: [{ firstName: "Ada", lastName: "L", githubUsername: "ada", email: "ada@bu.edu" }],
    programLead: "lead1@example.edu",
    title: "",
    partner: "",
    course: "",
    pdUrl: "",
    ...over,
  };
}

const fields = (ps: ReturnType<typeof validateCloseout>) =>
  ps.filter((p) => p.severity === "blocker").map((p) => p.field);

describe("coerceDraft", () => {
  it("never trusts the shape", () => {
    expect(coerceDraft(null)).toEqual(coerceDraft({}));
    const d = coerceDraft({ blurb: 5, tech: "x", topics: [1, " a ", "a"], contributors: [{}, "x", { firstName: " B " }], evil: 1 });
    expect(d.blurb).toBe("");
    expect(d.tech).toEqual([]);
    expect(d.topics).toEqual(["a"]);
    expect(d.contributors).toEqual([{ firstName: "B", lastName: "", githubUsername: "", email: "" }]);
    expect("evil" in d).toBe(false);
  });
  it("normalizes GitHub handles and lowercases emails", () => {
    const d = coerceDraft({
      contributors: [{ firstName: "A", githubUsername: "https://github.com/Foo/", email: "A@BU.EDU" }],
      programLead: "Lead1@Example.edu",
    });
    expect(d.contributors[0].githubUsername).toBe("Foo");
    expect(d.contributors[0].email).toBe("a@bu.edu");
    expect(d.programLead).toBe("lead1@example.edu");
  });
});

describe("validateCloseout", () => {
  it("passes a good draft", () => {
    expect(hasBlockers(validateCloseout(draft(), ctx))).toBe(false);
  });
  it("blocks topics outside the vocabulary", () => {
    expect(fields(validateCloseout(draft({ topics: ["Crypto"] }), ctx))).toContain("topics");
  });
  it("blocks non-http URLs", () => {
    expect(fields(validateCloseout(draft({ repoUrl: "javascript:alert(1)" }), ctx))).toContain("repoUrl");
    expect(fields(validateCloseout(draft({ prodUrl: "ftp://x.org" }), ctx))).toContain("prodUrl");
  });
  it("blocks an empty description and the sync holds", () => {
    expect(fields(validateCloseout(draft({ blurb: "" }), ctx))).toContain("blurb");
    expect(fields(validateCloseout(draft({ blurb: "Email me at someone@bu.edu for the details of this project please." }), ctx))).toContain("blurb");
  });
  it("blocks when the project has no course & term", () => {
    expect(fields(validateCloseout(draft(), { ...ctx, runs: [] }))).toContain("project");
  });
  it("caps contributors and checks each row", () => {
    const many = Array.from({ length: 41 }, (_, i) => ({ firstName: `S${i}`, lastName: "", githubUsername: "", email: "" }));
    expect(fields(validateCloseout(draft({ contributors: many }), ctx))).toContain("contributors");
    const bad = [{ firstName: "", lastName: "", githubUsername: "bad handle", email: "nope" }];
    const f = fields(validateCloseout(draft({ contributors: bad }), ctx));
    expect(f).toEqual(expect.arrayContaining(["contributors.0.name", "contributors.0.githubUsername", "contributors.0.email"]));
  });
  it("requires a lead from the list, unless the check is skipped", () => {
    expect(fields(validateCloseout(draft({ programLead: "x@y.edu" }), ctx))).toContain("programLead");
    expect(fields(validateCloseout(draft({ programLead: "" }), ctx))).toContain("programLead");
    expect(fields(validateCloseout(draft(), { ...ctx, programLeads: [] }))).toContain("programLead");
    expect(fields(validateCloseout(draft({ programLead: "x@y.edu" }), { ...ctx, programLeads: undefined }))).not.toContain("programLead");
  });
});

describe("canApprove", () => {
  it("allows only the chosen lead or a super", () => {
    expect(canApprove({ email: "Lead1@example.edu", isSuper: false }, "lead1@example.edu")).toBe(true);
    expect(canApprove({ email: "other@example.edu", isSuper: false }, "lead1@example.edu")).toBe(false);
    expect(canApprove({ email: "other@example.edu", isSuper: false }, null)).toBe(false);
    expect(canApprove({ email: "", isSuper: false }, "")).toBe(false);
    expect(canApprove({ email: "boss@example.edu", isSuper: true }, null)).toBe(true);
  });
});

describe("diffCloseout", () => {
  const before = { blurb: "Old", tech: ["React"], topics: [], repoUrl: "", prodUrl: "" };
  it("reports only changed fields", () => {
    const d = diffCloseout(before, [], draft({ blurb: "Old", tech: ["React"], topics: [], repoUrl: "https://x.org", contributors: [] }));
    expect(d.fields.map((f) => f.field)).toEqual(["repoUrl"]);
  });
  it("classifies contributors as added / removed / changed", () => {
    const old = [
      { firstName: "Ada", lastName: "L", githubUsername: "", email: "ada@bu.edu" },
      { firstName: "Bob", lastName: "M", githubUsername: "bob", email: "" },
      { firstName: "Cy", lastName: "N", githubUsername: "", email: "" },
    ];
    const next = draft({
      contributors: [
        { firstName: "Ada", lastName: "Lovelace", githubUsername: "", email: "ada@bu.edu" }, // changed
        { firstName: "Cy", lastName: "N", githubUsername: "", email: "" }, // same
        { firstName: "Dee", lastName: "O", githubUsername: "", email: "dee@bu.edu" }, // added
      ],
    });
    const d = diffCloseout(before, old, next).contributors;
    expect(d.added.map((c) => c.firstName)).toEqual(["Dee"]);
    expect(d.removed.map((c) => c.firstName)).toEqual(["Bob"]);
    expect(d.changed.map((c) => c.after.lastName)).toEqual(["Lovelace"]);
  });
});

describe("cleanProgramLeads", () => {
  it("trims, lowercases, drops blank rows", () => {
    expect(cleanProgramLeads([{ name: " A ", email: " A@X.EDU " }, { name: "", email: "" }])).toEqual({
      leads: [{ name: "A", email: "a@x.edu" }],
    });
  });
  it("rejects bad shapes, bad emails, duplicates and >20", () => {
    expect("error" in cleanProgramLeads("x")).toBe(true);
    expect("error" in cleanProgramLeads([{ name: "A", email: "nope" }])).toBe(true);
    expect("error" in cleanProgramLeads([{ name: "A", email: "a@x.edu" }, { name: "B", email: "A@x.edu" }])).toBe(true);
    const many = Array.from({ length: 21 }, (_, i) => ({ name: `L${i}`, email: `l${i}@x.edu` }));
    expect("error" in cleanProgramLeads(many)).toBe(true);
  });
});
