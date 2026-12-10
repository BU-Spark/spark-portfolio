import { describe, it, expect } from "vitest";
import { activeEntry } from "./railNav";

describe("activeEntry", () => {
  it.each([
    ["/admin", "/admin"],
    ["/admin/approvals", "/admin"],
    ["/admin/closeout/abc123", "/admin"],
    ["/admin/closeout", "/admin/closeout"],
    ["/admin/uploads", "/admin/closeout"],
    ["/admin/projects/p1", "/admin/projects"],
    ["/admin/import/pd", "/admin/projects"],
    ["/admin/people/7", "/admin/people"],
    ["/admin/users", "/admin/settings"],
    ["/admin/one-pager", "/admin/one-pager"],
    ["/admin/projectsx", null],
  ])("%s lights %s", (path, want) => {
    expect(activeEntry(path)).toBe(want);
  });
});
