import { describe, expect, it } from "vitest";
import { docId, pdStatusNumber, refineInstructions, stageOf, type StepCard } from "./scoping-steps";

const DOC = "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit";
const card = (o: Partial<StepCard> = {}): StepCard => ({
  pdLink: null, pdStatus: "", projectStatus: "Scoping In Progress", hasIntake: true, hasNotes: true, ...o,
});

describe("helpers", () => {
  it("reads PD status numbers and doc ids", () => {
    expect(pdStatusNumber("4. Draft PD Sent to TT for Review")).toBe(4);
    expect(docId(DOC)).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz012345");
    expect(docId(null)).toBeNull();
  });
});

describe("stageOf", () => {
  it("no inputs: add them", () => {
    expect(stageOf(card({ hasIntake: false, hasNotes: false }), [])).toMatchObject({ step: 0, lane: "attention", primary: "airtable" });
  });
  it("inputs, no draft: draft", () => {
    expect(stageOf(card(), [])).toMatchObject({ step: 1, lane: "start", primary: "draft" });
    expect(stageOf(card({ hasNotes: false }), []).next).toMatch(/thinner without meeting notes/);
  });
  it("drafting, then refining", () => {
    expect(stageOf(card(), [{ status: "Drafting", draft: null }])).toMatchObject({ step: 1, lane: "drafting" });
    expect(stageOf(card(), [{ status: "Requested", draft: null }, { status: "Done", draft: DOC }])).toMatchObject({ step: 2, lane: "drafting" });
  });
  it("a draft is ready: refine", () => {
    expect(stageOf(card(), [{ status: "Done", draft: DOC }])).toMatchObject({ step: 2, lane: "refine", primary: "refine" });
  });
  it("a failed refinement keeps the earlier draft's step", () => {
    expect(stageOf(card(), [{ status: "Failed", draft: null }, { status: "Done", draft: DOC }])).toMatchObject({ step: 2, primary: "retry" });
  });
  it("handed off when the card's PD is an engine draft", () => {
    expect(stageOf(card({ pdLink: DOC.replace("/edit", "/edit?tab=t.0") }), [{ status: "Done", draft: DOC }]))
      .toMatchObject({ step: 3, complete: true, lane: "handed" });
  });
  it("a request in flight is drafting even when the card was handed off or has a team PD", () => {
    expect(stageOf(card({ pdLink: DOC }), [{ status: "Drafting", draft: null }, { status: "Done", draft: DOC }])).toMatchObject({ lane: "drafting" });
    expect(stageOf(card({ pdStatus: "4. Draft PD Sent to TT for Review" }), [{ status: "Requested", draft: null }])).toMatchObject({ lane: "drafting" });
  });
  it("the team's own PD, no engine draft: optional", () => {
    expect(stageOf(card({ pdLink: "https://docs.google.com/document/d/ZZZZZZZZZZZZZZZZZZZZZZZZ/edit" }), [])).toMatchObject({ lane: "team-pd" });
    expect(stageOf(card({ pdStatus: "4. Draft PD Sent to TT for Review" }), [])).toMatchObject({ lane: "team-pd" });
  });
  it("parked", () => {
    expect(stageOf(card({ projectStatus: "Inactive (Partner Decision)" }), [])).toMatchObject({ lane: "parked" });
  });
});

describe("refineInstructions", () => {
  it("links the draft and lists the direction", () => {
    const t = refineInstructions(DOC, ["Lean more machine learning"], "Drop the mobile app");
    expect(t).toContain(DOC);
    expect(t).toContain("- Lean more machine learning");
    expect(t).toContain("- Drop the mobile app");
  });
});
