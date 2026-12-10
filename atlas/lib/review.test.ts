import { describe, it, expect } from "vitest";
import { diffCloseout, emptyDraft, type CloseoutContributor } from "./closeout";
import {
  fieldLabel, summaryLines, savedSentence, unchangedNames, shotOrder, toggleKeep, moveKeep, seePlan, sentAgo, sayWrapUp,
  approvedVisibilityLine, leadWasEmailed,
} from "./review";

const person = (firstName: string, email: string): CloseoutContributor => ({ firstName, lastName: "", githubUsername: "", email });
const base = { blurb: "", tech: [], topics: [], repoUrl: "", prodUrl: "" };

describe("summary and saved lines", () => {
  it("counts fields, team and screenshots in the design's words", () => {
    const after = { ...emptyDraft(), blurb: "New", repoUrl: "https://x.org", contributors: [person("Ann", "a@bu.edu"), person("Bo", "b@bu.edu")] };
    const d = diffCloseout(base, [person("Ann", "a@bu.edu")], after);
    expect(summaryLines(d, 3).map((l) => l.text)).toEqual(["2 fields change", "1 contributor added", "3 screenshots"]);
    expect(summaryLines(diffCloseout(base, [], emptyDraft()), 0).map((l) => l.text)).toEqual([
      "No fields change", "No team changes", "No new screenshots",
    ]);
  });
  it("1 field changes (singular verb)", () => {
    const d = diffCloseout(base, [], { ...emptyDraft(), blurb: "x" });
    expect(summaryLines(d, 1)[0].text).toBe("1 field changes");
  });
  it("savedSentence joins and agrees", () => {
    expect(savedSentence(4, 2, 3)).toBe("4 fields, 2 contributors and 3 screenshots were saved to the project.");
    expect(savedSentence(1, 0, 0)).toBe("1 field was saved to the project.");
    expect(savedSentence(0, 0, 2)).toBe("2 screenshots were saved to the project.");
    expect(savedSentence(0, 0, 0)).toBe("Nothing on the project changed.");
  });
  it("unchangedNames lists the people the diff did not touch", () => {
    const after = { ...emptyDraft(), contributors: [person("Ann", "a@bu.edu"), person("Bo", "b@bu.edu"), person("Cy", "c@bu.edu")] };
    const d = diffCloseout(base, [person("Ann", "a@bu.edu"), person("Bob", "b@bu.edu")], after);
    // Ann same, Bo renamed (changed), Cy added.
    expect(unchangedNames(after.contributors, d)).toEqual(["Ann"]);
  });
  it("labels nested problem fields", () => {
    expect(fieldLabel("contributors.3.email")).toBe("Team");
    expect(fieldLabel("blurb")).toBe("Public summary");
    expect(fieldLabel("mystery")).toBe("mystery");
  });
});

describe("screenshot picker", () => {
  it("orders kept first, in keep order", () => {
    expect(shotOrder(["a", "b", "c", "d"], ["c", "a"])).toEqual(["c", "a", "b", "d"]);
    expect(shotOrder(["a"], ["gone", "a"])).toEqual(["a"]);
  });
  it("caps at 4 and unticks", () => {
    expect(toggleKeep(["a", "b", "c", "d"], "e")).toEqual(["a", "b", "c", "d"]);
    expect(toggleKeep(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleKeep(["a"], "b")).toEqual(["a", "b"]);
  });
  it("moves within bounds only", () => {
    expect(moveKeep(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveKeep(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveKeep(["a", "b"], "x", 1)).toEqual(["a", "b"]);
  });
});

describe("seePlan", () => {
  it("public confirms and patches, unless already public", () => {
    expect(seePlan("public", "internal")).toEqual({ visibility: "public", confirm: true, dismiss: false });
    expect(seePlan("public", "public")).toEqual({ confirm: false, dismiss: false });
  });
  it("BU-visible only always clears the decide row", () => {
    expect(seePlan("bu", "internal")).toEqual({ confirm: false, dismiss: true });
    expect(seePlan("bu", "hidden")).toEqual({ visibility: "internal", confirm: false, dismiss: true });
    // Taking a public project out of the gallery changes public visibility: confirm.
    expect(seePlan("bu", "public")).toEqual({ visibility: "internal", confirm: true, dismiss: true });
  });
  it("decide later changes nothing", () => {
    expect(seePlan("later", "hidden")).toEqual({ confirm: false, dismiss: false });
  });
});

describe("copy helpers", () => {
  it("sentAgo", () => {
    expect(sentAgo("3 days")).toBe("sent 3 days ago");
    expect(sentAgo("Today")).toBe("sent today");
    expect(sentAgo("")).toBe("");
  });
  it("never says close-out", () => {
    expect(sayWrapUp("This close-out is not waiting on sign-off.")).toBe("This wrap-up is not waiting on sign-off.");
    expect(sayWrapUp("Close-outs")).toBe("wrap-ups");
  });
});

describe("redesign walk fixes", () => {
  it("a new-project wrap-up counts its name, client and course rows", () => {
    const d = diffCloseout(base, [], { ...emptyDraft(), blurb: "x" });
    expect(summaryLines(d, 0, true)[0].text).toBe("4 fields change");
  });
  it("the approve card stops calling a project Draft once its visibility was chosen", () => {
    expect(approvedVisibilityLine(true, "hidden", false)).toBe("The project was created as a Draft: only admins can see it.");
    expect(approvedVisibilityLine(true, "internal", true)).toBe("The project was created as a Draft.");
    expect(approvedVisibilityLine(false, "internal", false)).toBe("It is still BU-visible: nothing went public.");
    expect(approvedVisibilityLine(false, "public", true)).toBe("Approving did not change who can see it.");
  });
  it("the lead counts as emailed only for a notice to this lead after any send-back", () => {
    const at = "2026-12-01T10:00:00Z";
    expect(leadWasEmailed({ programLead: "L@bu.edu", leadNotifiedAt: at, leadNotifiedTo: "l@bu.edu" })).toBe(true);
    expect(leadWasEmailed({ programLead: "l@bu.edu", leadNotifiedAt: null, leadNotifiedTo: null })).toBe(false);
    expect(leadWasEmailed({ programLead: "new@bu.edu", leadNotifiedAt: at, leadNotifiedTo: "l@bu.edu" })).toBe(false);
    expect(leadWasEmailed({ programLead: "l@bu.edu", leadNotifiedAt: at, leadNotifiedTo: "l@bu.edu", reviewedAt: "2026-12-02T10:00:00Z" })).toBe(false);
    expect(leadWasEmailed({ programLead: "l@bu.edu", leadNotifiedAt: new Date("2026-12-03"), leadNotifiedTo: "l@bu.edu", reviewedAt: new Date("2026-12-02") })).toBe(true);
  });
});
