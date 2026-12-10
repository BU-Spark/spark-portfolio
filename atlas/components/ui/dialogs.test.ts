// returnFocus: after a menu or confirmation closes, focus goes back to its opener
// only when it fell to <body>; it never steals focus the user moved elsewhere.
import { describe, expect, it, vi } from "vitest";
import { returnFocus } from "./dialogs";

const body = { tag: "body" } as unknown as HTMLElement;
const doc = (activeElement: Element | null) => ({ body, activeElement });
const opener = () => ({ focus: vi.fn() });

describe("returnFocus", () => {
  it("refocuses the opener when focus fell to <body>", () => {
    const o = opener();
    returnFocus(o, doc(body));
    expect(o.focus).toHaveBeenCalledOnce();
  });

  it("refocuses the opener when nothing is focused", () => {
    const o = opener();
    returnFocus(o, doc(null));
    expect(o.focus).toHaveBeenCalledOnce();
  });

  it("leaves focus alone when it is on another control", () => {
    const o = opener();
    returnFocus(o, doc({ tag: "input" } as unknown as Element));
    expect(o.focus).not.toHaveBeenCalled();
  });

  it("does nothing without an opener", () => {
    expect(() => returnFocus(null, doc(body))).not.toThrow();
  });
});
