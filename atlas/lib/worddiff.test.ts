import { describe, expect, it } from "vitest";
import { wordDiff } from "./worddiff";

describe("wordDiff", () => {
  it("marks only the changed words", () => {
    expect(wordDiff("the quick brown fox", "the slow brown fox")).toEqual([
      { op: "same", text: "the " },
      { op: "del", text: "quick " },
      { op: "add", text: "slow " },
      { op: "same", text: "brown fox" },
    ]);
  });
  it("rebuilds the new text from same + add parts", () => {
    const b = "A web app.\n\nIt tracks harms across the US.";
    const parts = wordDiff("A web app. It tracks harms.", b)!;
    expect(parts.filter((p) => p.op !== "del").map((p) => p.text).join("")).toBe(b);
  });
  it("gives up on huge inputs", () => {
    expect(wordDiff("a ".repeat(3000), "b ".repeat(3000))).toBeNull();
  });
});
