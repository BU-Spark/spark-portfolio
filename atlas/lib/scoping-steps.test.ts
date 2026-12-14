import { describe, expect, it } from "vitest";
import { pdStatusNumber, stageOf, type StepCard } from "./scoping-steps";

const card = (o: Partial<StepCard> = {}): StepCard => ({
  pdLink: null, pdStatus: "", projectStatus: "Scoping In Progress (see Column \"G\")", hasIntake: true, hasNotes: true, ...o,
});

describe("pdStatusNumber", () => {
  it("reads the numbered prefix", () => {
    expect(pdStatusNumber("4. Draft PD Sent to TT for Review")).toBe(4);
    expect(pdStatusNumber("10. PD Ready for Student Team")).toBe(10);
    expect(pdStatusNumber("")).toBe(0);
  });
});

describe("stageOf", () => {
  it("no inputs: add them in Airtable", () => {
    const s = stageOf(card({ hasIntake: false, hasNotes: false }), undefined);
    expect([s.step, s.lane, s.primary]).toEqual([0, "attention", "airtable"]);
  });
  it("inputs, nothing drafted: draft", () => {
    expect(stageOf(card(), undefined)).toMatchObject({ step: 1, lane: "start", primary: "draft" });
  });
  it("AI drafting", () => {
    expect(stageOf(card(), { status: "Drafting", draft: null })).toMatchObject({ lane: "drafting", primary: "none" });
  });
  it("AI draft ready: review it, redraft is secondary", () => {
    const s = stageOf(card(), { status: "Done", draft: "https://docs" });
    expect(s).toMatchObject({ step: 1, lane: "review-ai", primary: "open-draft" });
    expect(s.redraft.allowed).toBe(true);
  });
  it("failed draft: retry", () => {
    expect(stageOf(card(), { status: "Failed", draft: null })).toMatchObject({ lane: "attention", primary: "retry" });
  });
  it("needs info after notes were added: retry", () => {
    expect(stageOf(card(), { status: "Needs info", draft: null })).toMatchObject({ step: 0, primary: "retry" });
  });
  it("SI writing (status 2)", () => {
    expect(stageOf(card({ pdStatus: "2. Draft PD Started by SI" }), undefined)).toMatchObject({ lane: "drafting", step: 1 });
  });
  it("in review: internal then client", () => {
    expect(stageOf(card({ pdStatus: "4. Draft PD Sent to TT for Review", pdLink: "x" }), undefined))
      .toMatchObject({ step: 2, lane: "review", primary: "open-pd" });
    expect(stageOf(card({ pdStatus: "8. Draft PD w/ Client for Review" }), undefined)).toMatchObject({ step: 3 });
  });
  it("ready and parked", () => {
    expect(stageOf(card({ pdStatus: "10. PD Ready for Student Team" }), undefined)).toMatchObject({ step: 4, complete: true, lane: "done" });
    expect(stageOf(card({ projectStatus: "Inactive (Partner Decision)" }), undefined)).toMatchObject({ step: -1, lane: "parked" });
    expect(stageOf(card({ pdStatus: "11. No Action Needed (see notes)" }), undefined)).toMatchObject({ lane: "parked" });
  });
});
