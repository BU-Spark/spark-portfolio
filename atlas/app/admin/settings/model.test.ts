import { describe, expect, it } from "vitest";
import { programEdits, programRows, sameNames, teamRows, toItems, vocabEdits, withLead } from "./model";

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
      values: ["UX", "Startups", "ML"], changes: [{ from: "Startup", to: "Startups" }], error: null,
    });
  });
  it("adds deleted values: replaced (following the target's rename) or removed", () => {
    const items = toItems(["UX", "Startup"]);
    items[1].value = "Startups";
    const removals = [{ from: "Gov", to: "Startup" }, { from: "NGO", to: null }, { from: "Old", to: "Other" }];
    expect(vocabEdits(items, "client type", removals, ["Other"]).changes).toEqual([
      { from: "Startup", to: "Startups" }, { from: "Gov", to: "Startups" }, { from: "NGO", to: null }, { from: "Old", to: "Other" },
    ]);
  });
  it("drops a deletion whose value is back on the list, and refuses a replacement that was deleted too", () => {
    const items = [...toItems(["UX"]), { orig: null, value: "Gov" }];
    expect(vocabEdits(items, "client type", [{ from: "Gov", to: null }]).changes).toEqual([]);
    expect(vocabEdits(toItems(["UX"]), "client type", [{ from: "Gov", to: "NGO" }]).error).toMatch(/also deleted/);
  });
  it("refuses blanks, duplicates and chained renames", () => {
    expect(vocabEdits([{ orig: "UX", value: " " }], "discipline").error).toMatch(/blank/);
    expect(vocabEdits([...toItems(["UX"]), { orig: null, value: "ux" }], "discipline").error).toMatch(/twice/);
    expect(vocabEdits([{ orig: "A", value: "C" }, { orig: "B", value: "A" }], "topic").error).toMatch(/on its own/);
  });
});

describe("programs", () => {
  const defaults = { DD4G: "Data Days 4 Good", DS519: "Spark! SWE" };
  it("lists built-in codes with saved names, then added codes", () => {
    expect(programRows(defaults, { DS519: "Software Practicum", CS501: "Web Apps" })).toEqual([
      { code: "DD4G", name: "Data Days 4 Good", isDefault: true },
      { code: "DS519", name: "Software Practicum", isDefault: true },
      { code: "CS501", name: "Web Apps", isDefault: false },
    ]);
  });
  it("stores only renamed built-ins and added codes; a reset or untouched row stores nothing", () => {
    const rows = programRows(defaults);
    rows[0].name = " Data Days for Good ";
    rows.push({ code: " CS501 ", name: "Web Apps", isDefault: false }, { code: "", name: "", isDefault: false });
    expect(programEdits(rows, defaults)).toEqual({ courseNames: { DD4G: "Data Days for Good", CS501: "Web Apps" }, error: null });
    expect(programEdits(programRows(defaults), defaults).courseNames).toEqual({});
  });
  it("refuses blanks, a name without a code, and a code twice", () => {
    expect(programEdits([{ code: "DD4G", name: " ", isDefault: true }], defaults).error).toMatch(/Reset/);
    expect(programEdits([{ code: "", name: "X", isDefault: false }], defaults).error).toMatch(/course code/);
    expect(programEdits([...programRows(defaults), { code: "dd 4g", name: "X", isDefault: false }], defaults).error).toMatch(/twice/);
  });
  it("compares overrides regardless of order", () => {
    expect(sameNames({ a: "1", b: "2" }, { b: "2", a: "1" })).toBe(true);
    expect(sameNames({ a: "1" }, undefined)).toBe(false);
  });
});
