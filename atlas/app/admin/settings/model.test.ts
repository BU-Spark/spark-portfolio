import { describe, expect, it } from "vitest";
import { teamRows, toItems, vocabEdits, withLead } from "./model";

const admins = [
  { id: 1, email: "b.tran@bu.edu", name: "b.tran", org: "spark", isSuper: false },
  { id: 2, email: "M.Chen@bu.edu", name: "m.chen", org: "spark", isSuper: false },
  { id: 3, email: "s.patel@bu.edu", name: "s.patel", org: "spark", isSuper: true },
];

describe("teamRows", () => {
  it("puts you first, names leads from the lead list, and flags leads who can't sign in", () => {
    const rows = teamRows(
      admins,
      [{ name: "M. Chen", email: "m.chen@bu.edu" }, { name: "E. Costa", email: "ecosta@gmail.com" }, { name: "Z. Ali", email: "z.ali@bu.edu" }],
      { "ecosta@gmail.com": 2, "m.chen@bu.edu": 1 },
      "m.chen@bu.edu"
    );
    expect(rows.map((r) => r.name)).toEqual(["M. Chen", "b.tran", "s.patel", "E. Costa", "Z. Ali"]);
    expect(rows[0]).toMatchObject({ isMe: true, isLead: true, assigned: 1, cannotSignIn: null });
    expect(rows[3]).toMatchObject({ adminId: null, cannotSignIn: "not_bu", assigned: 2 });
    expect(rows[4].cannotSignIn).toBe("not_admin");
  });
});

describe("withLead", () => {
  const leads = [{ name: "A", email: "a@bu.edu" }, { name: "B", email: "b@bu.edu" }];
  it("adds, renames in place, and removes", () => {
    expect(withLead(leads, "C@bu.edu", "C")).toEqual([...leads, { name: "C", email: "c@bu.edu" }]);
    expect(withLead(leads, "a@bu.edu", "Ann")).toEqual([{ name: "Ann", email: "a@bu.edu" }, leads[1]]);
    expect(withLead(leads, "A@BU.EDU", null)).toEqual([leads[1]]);
  });
});

describe("vocabEdits", () => {
  it("returns the clean list and the renames", () => {
    const items = [...toItems(["UX", "Startup"]), { orig: null, value: " ML " }, { orig: null, value: "" }];
    items[1].value = "Startups";
    expect(vocabEdits(items, "client type")).toEqual({
      values: ["UX", "Startups", "ML"], renames: [{ from: "Startup", to: "Startups" }], error: null,
    });
  });
  it("refuses blanks, duplicates and chained renames", () => {
    expect(vocabEdits([{ orig: "UX", value: " " }], "discipline").error).toMatch(/blank/);
    expect(vocabEdits([...toItems(["UX"]), { orig: null, value: "ux" }], "discipline").error).toMatch(/twice/);
    expect(vocabEdits([{ orig: "A", value: "C" }, { orig: "B", value: "A" }], "topic").error).toMatch(/on its own/);
  });
});
