import { describe, it, expect } from "vitest";
import { applyRunDeliverables, deliverableRuns, httpUrl, mergeRunLists, parseRunInput, projectRun, withoutPerson } from "./runs";
import type { Run } from "./types";

const P = "https://example.org/slides";
const R = "https://example.org/report.pdf";

const adminRun: Run = {
  term: "Fall 2025",
  course: "DS519",
  discipline: "SWE",
  students: ["Student One"],
  teamId: "rec123",
  sparkProgramLead: "Lead Person",
  pm: "Pm Person",
  tpm: "Tpm Person",
  seniorAdvisor: "Senior Person",
  techAdvisor: "Tech Person",
  eir: "Eir Person",
  eirIsInstructor: true,
  classInstructors: ["Instructor Person"],
  pdUrl: "https://docs.example.org/pd",
  presentationUrl: P,
  reportUrl: R,
};

describe("httpUrl", () => {
  it("keeps http(s), drops everything else", () => {
    expect(httpUrl("  https://x.org/a ")).toBe("https://x.org/a");
    expect(httpUrl("javascript:alert(1)")).toBeNull();
    expect(httpUrl("data:text/html,x")).toBeNull();
    expect(httpUrl("not a url")).toBeNull();
    expect(httpUrl("")).toBeNull();
    expect(httpUrl(undefined)).toBeNull();
  });
});

describe("parseRunInput", () => {
  it("parses per-run deliverables and rejects non-http links", () => {
    const r = parseRunInput({ term: "fall 2025", course: " DS519 ", presentationUrl: ` ${P} `, reportUrl: "javascript:x" });
    expect(r.term).toBe("Fall 2025");
    expect(r.course).toBe("DS519");
    expect(r.presentationUrl).toBe(P);
    expect(r.reportUrl).toBeNull();
  });
});

describe("projectRun", () => {
  it("public projection keeps deliverables and drops every admin-only field", () => {
    const pub = projectRun(adminRun, false);
    expect(pub).toEqual({
      term: "Fall 2025",
      course: "DS519",
      discipline: pub.discipline,
      students: [],
      teamId: null,
      presentationUrl: P,
      reportUrl: R,
    });
    for (const k of ["sparkProgramLead", "pm", "tpm", "seniorAdvisor", "techAdvisor", "eir", "eirIsInstructor", "classInstructors", "pdUrl"]) {
      expect(pub).not.toHaveProperty(k);
    }
    expect(JSON.stringify(pub)).not.toMatch(/Person|rec123|docs\.example/);
  });
  it("admin projection keeps everything", () => {
    const adm = projectRun(adminRun, true);
    expect(adm).toMatchObject({ students: ["Student One"], teamId: "rec123", pm: "Pm Person", pdUrl: adminRun.pdUrl, presentationUrl: P, reportUrl: R });
  });
});

describe("mergeRunLists", () => {
  const base: Run = { term: "Fall 2025", course: "DS519", discipline: "SWE", students: [] };
  it("prefers the survivor's links and fills gaps from the absorbed run", () => {
    const out = mergeRunLists(
      [{ ...base, presentationUrl: P, reportUrl: null }],
      [{ ...base, presentationUrl: "https://other.org/p", reportUrl: R }]
    );
    expect(out).toHaveLength(1);
    expect(out[0].presentationUrl).toBe(P);
    expect(out[0].reportUrl).toBe(R);
  });
  it("keeps a different semester's links on their own run", () => {
    const out = mergeRunLists([base], [{ ...base, term: "Spring 2026", reportUrl: R }]);
    expect(out).toHaveLength(2);
    expect(out[0].reportUrl).toBeUndefined();
    expect(out[1].reportUrl).toBe(R);
  });
});

describe("deliverableRuns", () => {
  it("only runs with a link, newest first, unsafe links dropped", () => {
    const runs: Run[] = [
      { term: "Fall 2025", course: "A", discipline: "", students: [], reportUrl: R },
      { term: "Spring 2026", course: "B", discipline: "", students: [], presentationUrl: P },
      { term: "Fall 2026", course: "C", discipline: "", students: [] },
      { term: "Spring 2025", course: "D", discipline: "", students: [], reportUrl: "javascript:x" },
    ];
    expect(deliverableRuns(runs).map((r) => r.term)).toEqual(["Spring 2026", "Fall 2025"]);
  });
});

describe("applyRunDeliverables", () => {
  const fall: Run = { term: "Fall 2025", course: "DS519", discipline: "SWE", students: [], presentationUrl: "https://old.org/p" };
  const spring: Run = { term: "Spring 2026", course: "DS519", discipline: "SWE", students: [] };
  const links = { presentationUrl: P, reportUrl: "" };

  it("writes to the close-out term's run only", () => {
    const out = applyRunDeliverables([fall, spring], "spring 2026", links, { fillOnly: false, course: "" })!;
    expect(out[1]).toMatchObject({ term: "Spring 2026", presentationUrl: P, reportUrl: null });
    expect(out[0]).toBe(fall);
  });
  it("a blank answer clears, unless fillOnly (attach)", () => {
    const blank = { presentationUrl: "", reportUrl: "" };
    expect(applyRunDeliverables([fall], "Fall 2025", blank, { fillOnly: false, course: "" })![0].presentationUrl).toBeNull();
    expect(applyRunDeliverables([fall], "Fall 2025", blank, { fillOnly: true, course: "" })).toBeNull();
    expect(applyRunDeliverables([fall], "Fall 2025", links, { fillOnly: true, course: "" })![0].presentationUrl).toBe(P);
  });
  it("adds a run for the term only when there is a link to store", () => {
    expect(applyRunDeliverables([fall], "Fall 2026", { presentationUrl: "", reportUrl: "" }, { fillOnly: false, course: "DS519" })).toBeNull();
    const out = applyRunDeliverables([fall], "Fall 2026", links, { fillOnly: false, course: "DS519" })!;
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ term: "Fall 2026", course: "DS519", presentationUrl: P });
  });
  it("no term, or nothing changed → null", () => {
    expect(applyRunDeliverables([fall], "", links, { fillOnly: false, course: "" })).toBeNull();
    expect(applyRunDeliverables([fall], "Fall 2025", { presentationUrl: "https://old.org/p", reportUrl: "" }, { fillOnly: false, course: "" })).toBeNull();
  });
});

describe("withoutPerson", () => {
  it("clears every role and instructor entry that names them, on every run", () => {
    const runs = [
      { ...adminRun, pm: " pm  person ", eir: "Pm Person" },
      { ...adminRun, term: "Spring 2026", pm: "Someone Else", classInstructors: ["PM Person", "Instructor Person"] },
    ];
    const { runs: next, removed } = withoutPerson(runs, new Set(["pm person"]));
    expect(removed).toBe(3);
    expect(next[0]).toMatchObject({ pm: null, eir: null, eirIsInstructor: false, tpm: "Tpm Person" });
    expect(next[1]).toMatchObject({ pm: "Someone Else", classInstructors: ["Instructor Person"] });
    expect(runs[0].pm).toBe(" pm  person "); // input untouched
  });
  it("reports 0 when they hold nothing", () => {
    expect(withoutPerson([adminRun], new Set(["nobody"])).removed).toBe(0);
  });
});
