import { describe, it, expect } from "vitest";
import {
  coerceDraft,
  validateCloseout,
  diffCloseout,
  canApprove,
  cleanProgramLeads,
  hasBlockers,
  mergeClientContacts,
  answeredClientQuestions,
  emptyDraft,
  googleDocId,
  pdSharingFromResponse,
  pdSharingProblem,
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
    clientContacts: [{ name: "Pat Client", email: "pat@example.org", role: "Director" }],
    clientUrl: "https://example.org",
    clientDesc: "A fictional nonprofit that runs community programs.",
    codePublic: "yes",
    presentationUrl: "",
    reportUrl: "",
    pdPublic: false,
    clientFieldsV: 1,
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
  it("never tells a PM to reply to an email they may not have (they started from /wrap-up)", () => {
    const ps = [
      ...validateCloseout(draft(), { ...ctx, programLeads: [] }),
      ...validateCloseout(draft(), { ...ctx, runs: [{ term: "Fall 2026", course: "", discipline: "", students: [] }] }),
    ];
    const msgs = ps.filter((p) => p.field === "programLead" || p.field === "project").map((p) => p.message);
    expect(msgs.length).toBe(2);
    for (const m of msgs) expect(m).toMatch(/Email buspark@bu\.edu with the project name/);
    expect(ps.some((p) => /reply to the email/i.test(p.message))).toBe(false);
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
  const before = {
    blurb: "Old", tech: ["React"], topics: [], repoUrl: "", prodUrl: "",
    contacts: [{ name: "Pat Client", email: "pat@example.org", role: "Director" }],
    clientUrl: "https://example.org",
    clientDesc: "A fictional nonprofit that runs community programs.",
    codePrivate: false,
  };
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

describe("client + final-link fields", () => {
  it("coerces enums and contacts, dropping junk", () => {
    const d = coerceDraft({
      codePublic: "no",
      clientContacts: [{ name: " Pat ", email: "PAT@Example.ORG" }, {}, "x"],
    });
    expect(d.codePublic).toBe("no");
    expect(d.clientContacts).toEqual([{ name: "Pat", email: "pat@example.org", role: "" }]);
  });

  it("marks a draft as having asked the client questions by stamp or a legacy galleryOk", () => {
    // Stamped by the current form's saves.
    expect(answeredClientQuestions(coerceDraft({ clientFieldsV: 1 }))).toBe(true);
    // Saved before the stamp, while galleryOk was required: still "asked", and the
    // dropped key itself does not survive coercion.
    for (const v of ["yes", "no", "unsure"]) {
      const d = coerceDraft({ galleryOk: v });
      expect(answeredClientQuestions(d)).toBe(true);
      expect("galleryOk" in d).toBe(false);
    }
    // Saved before the client fields existed: never asked.
    expect(answeredClientQuestions(coerceDraft({ blurb: "x" }))).toBe(false);
    expect(answeredClientQuestions(coerceDraft({ galleryOk: "maybe", clientFieldsV: "1" }))).toBe(false);
    expect(answeredClientQuestions(emptyDraft())).toBe(false);
  });

  it("validates contacts, links, the public client blurb and the gallery answer", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ name: `C${i}`, email: `c${i}@example.org`, role: "" }));
    expect(fields(validateCloseout(draft({ clientContacts: many }), ctx))).toContain("clientContacts");
    const f = fields(validateCloseout(draft({ clientContacts: [{ name: "", email: "nope", role: "x".repeat(81) }] }), ctx));
    expect(f).toEqual(expect.arrayContaining(["clientContacts.0.name", "clientContacts.0.email", "clientContacts.0.role"]));
    // Any domain is fine; a missing email is only a warning.
    expect(hasBlockers(validateCloseout(draft({ clientContacts: [{ name: "Pat", email: "pat@city.gov", role: "" }] }), ctx))).toBe(false);
    expect(hasBlockers(validateCloseout(draft({ clientContacts: [{ name: "Pat", email: "", role: "" }] }), ctx))).toBe(false);
    for (const k of ["clientUrl", "presentationUrl", "reportUrl"] as const) {
      expect(fields(validateCloseout(draft({ [k]: "javascript:alert(1)" }), ctx))).toContain(k);
    }
    expect(fields(validateCloseout(draft({ clientDesc: "x".repeat(8001) }), ctx))).toContain("clientDesc");
    expect(fields(validateCloseout(draft({ clientDesc: "Reach them at info@example.org." }), ctx))).toContain("clientDesc");
    // No client-consent question: nothing about the gallery is asked or required.
    expect(validateCloseout(draft({ clientFieldsV: 0 }), ctx).map((p) => p.field)).not.toContain("galleryOk");
  });

  it("diffs the new fields only when the draft answered them", () => {
    const before = { blurb: "B", tech: [], topics: [], repoUrl: "", prodUrl: "", contacts: [], clientUrl: "", codePrivate: false };
    const next = draft({ blurb: "B", tech: [], topics: [], contributors: [], codePublic: "no", reportUrl: "https://example.org/r.pdf" });
    const changed = diffCloseout(before, [], next).fields.map((f) => f.field);
    expect(changed).toEqual(expect.arrayContaining(["contacts", "clientUrl", "clientDesc", "codePrivate", "reportUrl"]));
    expect(changed).not.toContain("presentationUrl");
    const legacy = { ...next, clientFieldsV: 0 as const };
    expect(answeredClientQuestions(legacy)).toBe(false);
    expect(diffCloseout(before, [], { ...legacy, repoUrl: "" }).fields).toEqual([]);
    // An unanswered code question leaves code_private out of the diff.
    expect(diffCloseout(before, [], { ...next, codePublic: "" }).fields.map((f) => f.field)).not.toContain("codePrivate");
  });
});

describe("Ready to publish", () => {
  // listOpenApprovals is SQL with no DB in tests: guard its source instead. Visibility
  // is the program lead's call, so no PM/client answer may filter the publish list.
  it("does not depend on the dropped gallery-consent answer", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/galleryOk|gallery_ok|Check with the client/);
  });
});

describe("mergeClientContacts", () => {
  const existing = [
    { name: "Pat Old", email: "Pat@Example.org", role: "Old title", phone: "555-0100" },
    { name: "Sam", email: "sam@example.org" },
    { name: "No Email", email: "" },
  ];
  it("keeps extra fields of a contact matched by email; the form wins on name/email/role", () => {
    const out = mergeClientContacts(existing, [
      { name: "Pat New", email: "pat@example.org", role: "" },
      { name: "Lee", email: "lee@example.org", role: "Analyst" },
    ]);
    expect(out).toEqual([
      { name: "Pat New", email: "pat@example.org", phone: "555-0100" },
      { name: "Lee", email: "lee@example.org", role: "Analyst" },
    ]);
  });
  it("attach mode only adds — nobody on file is dropped or duplicated", () => {
    const out = mergeClientContacts(existing, [{ name: "Pat New", email: "pat@example.org", role: "Lead" }], true);
    expect(out.map((c) => c.name)).toEqual(["Pat New", "Sam", "No Email"]);
  });
});

describe("PD sharing", () => {
  const ctx = { topicVocabulary: [], runs: [] };
  const fields = (d: Partial<CloseoutDraft>, requirePd: boolean) =>
    validateCloseout({ ...emptyDraft(), ...d }, { ...ctx, requirePd })
      .filter((p) => p.field === "pdUrl" || p.field === "pdPublic")
      .map((p) => p.field);

  it("requires the link and the tick on the PM's save, not at approve", () => {
    expect(fields({}, true)).toEqual(["pdUrl", "pdPublic"]);
    expect(fields({ pdUrl: "https://docs.google.com/document/d/abc", pdPublic: true }, true)).toEqual([]);
    expect(fields({}, false)).toEqual([]);
  });

  it("reads Google's anonymous export response", () => {
    expect(pdSharingFromResponse(307, "https://doc-0g-4o-docstext.googleusercontent.com/export/x")).toBe("public");
    expect(pdSharingFromResponse(401, null)).toBe("restricted");
    expect(pdSharingFromResponse(302, "https://accounts.google.com/ServiceLogin?x")).toBe("restricted");
    expect(pdSharingFromResponse(404, null)).toBe("missing");
    expect(pdSharingFromResponse(500, null)).toBe("unknown");
    expect(pdSharingProblem("unknown")?.severity).toBe("warning");
    expect(pdSharingProblem("restricted")?.severity).toBe("blocker");
  });

  it("only checks docs.google.com documents", () => {
    expect(googleDocId("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?usp=sharing")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(googleDocId("https://docs.google.com/document/u/0/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(googleDocId("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view")).toBeNull();
    expect(googleDocId("https://evil.example/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz")).toBeNull();
  });
});
