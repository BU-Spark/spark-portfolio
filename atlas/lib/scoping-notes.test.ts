import { describe, expect, it } from "vitest";
import { hasDraftFields, modelName, parseDraftNotes } from "./scoping-notes";

const DONE = [
  "Draft created Dec 3, 2026 11:00 AM from the SWE template, written by claude-sonnet-5-5.",
  '13 item(s) marked [To confirm]. See "Open questions before client review" at the end of the Doc.',
  "Cost about $0.45: 692,961 input tokens (602,624 from cache), 20,508 output tokens, 20 web search(es).",
].join("\n");

describe("parseDraftNotes", () => {
  it("reads a finished draft", () => {
    const n = parseDraftNotes(DONE);
    expect(n).toMatchObject({
      template: "SWE", model: "Sonnet 5.5", toConfirm: 13, cost: 0.45, searches: 20,
      inputTokens: 692961, cachedTokens: 602624, outputTokens: 20508, missing: [], warnings: [],
    });
    expect(hasDraftFields(n)).toBe(true);
  });

  it("reads optional lines", () => {
    const n = parseDraftNotes(
      DONE.replace(" web search(es).", " web search(es) in the last of 2 requests.") +
        "\nMissing inputs: no intake form; no client record.\nThe draft hit the length limit and may be cut off at the end."
    );
    expect(n.searches).toBe(20);
    expect(n.missing).toEqual(["no intake form", "no client record"]);
    expect(n.warnings).toEqual(["The draft hit the length limit and may be cut off at the end."]);
  });

  it("handles a model with no price (Usage: line)", () => {
    const n = parseDraftNotes("Usage: 1,000 input tokens (0 from cache), 10 output tokens, 3 web search(es).");
    expect(n.cost).toBeNull();
    expect(n.searches).toBe(3);
  });

  it("keeps unrecognised text as warnings, with no draft fields", () => {
    const n = parseDraftNotes("Failed: Claude is overloaded.");
    expect(hasDraftFields(n)).toBe(false);
    expect(n.warnings).toEqual(["Failed: Claude is overloaded."]);
  });
});

describe("modelName", () => {
  it("prettifies Claude ids and passes others through", () => {
    expect(modelName("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelName("gpt-x")).toBe("gpt-x");
  });
});
