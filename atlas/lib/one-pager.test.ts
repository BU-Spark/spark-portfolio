import { describe, it, expect } from "vitest";
import { rankForTopic, excerpt, termSpan, readOnePagerBody } from "./one-pager";
import type { Project } from "./types";

const p = (id: string, o: Partial<Project> = {}): Project =>
  ({ id, title: id, blurb: "", partner: "", clientType: "", tech: [], runs: [], ...o }) as Project;

describe("rankForTopic", () => {
  const list = [
    p("blurb-hit", { blurb: "We mapped ewaste drop-off sites.", visibility: "internal" }),
    p("title-hit", { title: "Spare-It: E-Waste Tracker", visibility: "internal" }),
    p("public-blurb", { blurb: "Recycling e waste in Boston.", visibility: "public" }),
    p("miss", { title: "Housing", blurb: "Evictions" }),
  ];
  it("matches e-waste / e waste / ewaste and ranks title over blurb", () => {
    const ids = rankForTopic(list, "E-waste").map((s) => s.project.id);
    expect(ids[0]).toBe("title-hit");
    expect(ids).toContain("blurb-hit");
    expect(ids).not.toContain("miss");
  });
  it("breaks score ties toward public projects", () => {
    const ids = rankForTopic(list, "e-waste").map((s) => s.project.id);
    expect(ids.indexOf("public-blurb")).toBeLessThan(ids.indexOf("blurb-hit"));
  });
  it("needs every word, not any word", () => {
    const l = [p("a", { blurb: "A public library app." }), p("b", { blurb: "Public health surveillance." })];
    expect(rankForTopic(l, "public health").map((s) => s.project.id)).toEqual(["b"]);
  });
  it("does not match a phrase inside a longer one", () => {
    expect(rankForTopic([p("food", { blurb: "Reducing food waste." })], "E-waste")).toEqual([]);
  });
  it("returns nothing for an empty query", () => {
    expect(rankForTopic(list, "  ")).toEqual([]);
  });
});

describe("excerpt", () => {
  it("keeps whole sentences under the limit", () => {
    const b = "One two three. Four five six. " + "X".repeat(400);
    expect(excerpt(b, 40)).toBe("One two three. Four five six.");
  });
  it("does not split on a domain name", () => {
    expect(excerpt("We worked with housingnavigatorma.org on search. " + "Y".repeat(400), 80)).toBe("We worked with housingnavigatorma.org on search.");
  });
  it("strips bullets and newlines", () => {
    expect(excerpt("• A thing.\n• Another.")).toBe("A thing. Another.");
  });
});

describe("termSpan", () => {
  it("spans first to last term", () => {
    expect(termSpan(p("a", { runs: [{ term: "Fall 2024" }, { term: "Spring 2023" }] as Project["runs"] }))).toBe("Spring 2023 – Fall 2024");
  });
});

describe("readOnePagerBody", () => {
  const ok = { topic: " Transit ", projectIds: ["a", "b"], content: { intro: "Hi", projects: { a: "A text", z: "not picked" }, clients: { b: "" } } };
  it("trims the topic and keeps wording only for the picked ids", () => {
    expect(readOnePagerBody(ok)).toEqual({ topic: "Transit", projectIds: ["a", "b"], content: { intro: "Hi", projects: { a: "A text" }, clients: { b: "" } } });
  });
  it("needs a topic and 1 to 3 distinct picks", () => {
    expect(readOnePagerBody({ ...ok, topic: "  " })).toHaveProperty("error");
    expect(readOnePagerBody({ ...ok, projectIds: [] })).toHaveProperty("error");
    expect(readOnePagerBody({ ...ok, projectIds: ["a", "b", "c", "d"] })).toHaveProperty("error");
    expect(readOnePagerBody({ ...ok, projectIds: ["a", "a"] })).toHaveProperty("error");
    expect(readOnePagerBody({ ...ok, projectIds: [1] })).toHaveProperty("error");
    expect(readOnePagerBody(null)).toHaveProperty("error");
  });
  it("bounds the wording and refuses non-text", () => {
    expect(readOnePagerBody({ ...ok, content: { intro: "x".repeat(2001) } })).toHaveProperty("error");
    expect(readOnePagerBody({ ...ok, content: { intro: "", projects: { a: "x".repeat(4001) } } })).toHaveProperty("error");
    expect(readOnePagerBody({ ...ok, content: { intro: "", projects: { a: { html: "<b>" } } } })).toHaveProperty("error");
  });
  it("ignores inherited keys such as toString", () => {
    const r = readOnePagerBody({ ...ok, projectIds: ["toString"], content: { intro: "", projects: {}, clients: {} } });
    expect(r).toEqual({ topic: "Transit", projectIds: ["toString"], content: { intro: "", projects: {}, clients: {} } });
  });
});
