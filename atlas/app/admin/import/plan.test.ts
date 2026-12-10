import { describe, expect, it } from "vitest";
import type { InboxRow } from "../../../lib/db";
import { attachInboxIds, combineRows, csvLeftovers, submitLabel, tally, type MatchRow } from "./plan";

const inbox = (id: string, rawName: string, nameKey: string, extra: Partial<InboxRow> = {}): InboxRow => ({
  id, rawName, nameKey, status: "pending", org: "spark", seenCount: 1, firstSeen: "", lastSeen: "", ...extra,
});

describe("csvLeftovers", () => {
  const lines = [
    { row: { project: "Globe evictions", pm: "R. Haddad", client: "Boston Globe" }, line: 12 },
    { row: { project: "TBD: hold" }, line: 29 },
    { row: { project: "Bus Equity (CoB)" }, line: 7 },
  ];
  it("asks once per name, reuses waiting rows, keeps Not a project, drops noise", () => {
    const out = csvLeftovers(
      { skipped: ["Globe evictions", "globe  evictions", "TBD: hold", "Bus Equity (CoB)", "a@b.edu"], notInboxed: ["a@b.edu"] },
      lines,
      [inbox("5", "Bus Equity", "bus equity")],
      [inbox("9", "TBD hold", "tbd hold", { status: "dismissed" })],
      "spark"
    );
    expect(out.stillNotAProject).toEqual(["TBD: hold"]);
    expect(out.rows.map((r) => [r.key, r.inboxId, r.required])).toEqual([
      ["spark:globe evictions", undefined, true],
      ["spark:bus equity", "5", true],
    ]);
    expect(out.rows[0].meta).toEqual(["Tracker row 12", "Boston Globe", "PM R. Haddad"]);
  });

  it("matches the waiting row of the importing team only", () => {
    const out = csvLeftovers({ skipped: ["Bus Equity"] }, [], [inbox("5", "Bus Equity", "bus equity", { org: "cds" })], [], "spark");
    expect(out.rows[0].inboxId).toBeUndefined();
  });
});

describe("answers", () => {
  const rows: MatchRow[] = [
    { key: "a", name: "A", meta: [], required: true },
    { key: "b", name: "B", meta: [], required: true },
    { key: "c", name: "C", meta: [], required: false },
  ];
  it("counts answers and only required rows as unanswered", () => {
    expect(tally(rows, { a: { kind: "create" } })).toEqual({ create: 1, update: 0, dismiss: 0, unanswered: 1 });
    expect(tally(rows, { a: { kind: "merge", projectId: "x", title: "X" }, b: { kind: "dismiss" } }))
      .toEqual({ create: 0, update: 1, dismiss: 1, unanswered: 0 });
    // "This is…" without a project is still unanswered; leaving a brief out is not "not a project".
    const pd: MatchRow = { key: "p", name: "P", meta: [], required: true, candidate: { id: "x", title: "X" } };
    expect(tally([rows[0], pd], { a: { kind: "merge", projectId: "", title: "" }, p: { kind: "dismiss" } }))
      .toEqual({ create: 0, update: 0, dismiss: 0, unanswered: 1 });
  });
  it("puts source rows first without duplicating backlog rows", () => {
    expect(combineRows([rows[0]], [{ ...rows[0], required: false }, rows[2]]).map((r) => [r.key, r.required]))
      .toEqual([["a", true], ["c", false]]);
  });
  it("gives leftovers the id the real import wrote", () => {
    expect(attachInboxIds([{ key: "spark:x", name: "X", meta: [], required: true }], [inbox("7", "X", "x")])[0].inboxId).toBe("7");
  });
});

describe("submitLabel", () => {
  it("names the counts", () => {
    expect(submitLabel({ create: 22, update: 7, dismiss: 0 })).toBe("Add 22 projects and update 7");
    expect(submitLabel({ create: 1, update: 0, dismiss: 0 })).toBe("Add 1 project");
    expect(submitLabel({ create: 0, update: 3, dismiss: 1 })).toBe("Update 3 projects and mark 1 not a project");
    expect(submitLabel({ create: 2, update: 1, dismiss: 4 })).toBe("Add 2 projects, update 1 and mark 4 not a project");
    expect(submitLabel({ create: 0, update: 0, dismiss: 2 })).toBe("Mark 2 rows not a project");
    expect(submitLabel({ create: 0, update: 0, dismiss: 0 })).toBe("Nothing to add yet");
  });
});

describe("tally + pdPlan", () => {
  it("counts a brief close to an existing project once", async () => {
    const { pdEmpty, pdMatchRows, pdPlan } = await import("./PdSource");
    const s = pdEmpty("Fall 2026");
    const doc = (key: string) => ({ key, name: `${key}.txt`, text: "brief", source: "paste" as const, pdUrl: "" });
    s.docs = [doc("a"), doc("b"), doc("c")];
    const res = (key: string, match: { kind: "fuzzy" | "new" | "existing"; projectId?: string }) =>
      ({ key, verdict: "ok", findings: [], fixList: "", fields: {}, outcome: "preview", match }) as never;
    s.results = { a: res("a", { kind: "fuzzy", projectId: "p1" }), b: res("b", { kind: "new" }), c: res("c", { kind: "existing", projectId: "p2" }) };
    const answers = { "pd:a": { kind: "create" as const } };
    const t = tally(pdMatchRows(s), answers);
    const plan = pdPlan(s, answers);
    expect(plan.send.map((d) => [d.key, d.choice])).toEqual([["a", "new"], ["b", ""], ["c", ""]]);
    // One fuzzy brief answered "Create" + one new + one existing: Add 2, update 1 (was "Add 3").
    expect(submitLabel({ create: t.create + plan.create, update: t.update + plan.update, dismiss: t.dismiss }))
      .toBe("Add 2 projects and update 1");
  });
});
