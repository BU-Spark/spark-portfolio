import { describe, it, expect } from "vitest";
import { buildDigest, leadLines, hasActionableWork, type DigestInput } from "./digest";

const NOW = Date.parse("2026-12-14T14:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const base: DigestInput = {
  orgLabel: "Spark!",
  homeUrl: "https://atlas.test/admin",
  leads: [],
  team: 0,
  withPms: 0,
  expired: 0,
  since: [],
  now: NOW,
};
const input = (over: Partial<DigestInput>): DigestInput => ({ ...base, ...over });

describe("hasActionableWork", () => {
  // The load-bearing behaviour: the "since" half is near-static, so it must never
  // make the digest post on its own, or the same message goes out every week.
  it("does not fire on the running counts alone", () => {
    expect(hasActionableWork(input({ since: [{ label: "Missing info", unit: "projects", now: 38, was: 43 }] }))).toBe(false);
  });

  it("is silent when every waiting count is zero", () => {
    expect(hasActionableWork(base)).toBe(false);
  });

  it("fires on any one waiting count", () => {
    expect(hasActionableWork(input({ leads: [{ name: "M. Chen", count: 1, oldest: daysAgo(1) }] }))).toBe(true);
    expect(hasActionableWork(input({ team: 1 }))).toBe(true);
    expect(hasActionableWork(input({ withPms: 1 }))).toBe(true);
    expect(hasActionableWork(input({ expired: 1 }))).toBe(true);
  });
});

describe("buildDigest", () => {
  it("renders the mockup's message", () => {
    const text = buildDigest(
      input({
        leads: [
          { name: "J. Okafor", count: 5, oldest: daysAgo(8) },
          { name: "M. Chen", count: 3, oldest: daysAgo(3) },
        ],
        team: 4,
        withPms: 9,
        expired: 2,
        since: [
          { label: "Signed off", now: 14, was: 8 },
          { label: "Missing info", unit: "projects", now: 38, was: 43 },
          { label: "Needs matching", unit: "rows", now: 4, was: 0 },
        ],
      })
    );
    expect(text).toBe(
      [
        "*Waiting on people this week*",
        "> J. Okafor: *5* need you · oldest 8 days",
        "> M. Chen: *3* need you · oldest 3 days",
        "> Spark! team: *4* need the team",
        "> 9 wrap-ups are with PMs · 2 links expired",
        "*Since last Monday*",
        "> Signed off: 14 (+6)",
        "> Missing info: 38 projects (−5)",
        "> Needs matching: 4 rows (+4)",
        "<https://atlas.test/admin|Open Home>",
      ].join("\n")
    );
  });

  it("leaves out zero lines and uses the singular", () => {
    const text = buildDigest(
      input({
        leads: [{ name: "M. Chen", count: 1, oldest: daysAgo(0) }],
        expired: 1,
        since: [{ label: "Missing info", unit: "projects", now: 1, was: 1 }],
      })
    );
    expect(text).toContain("> M. Chen: *1* needs you · oldest today");
    expect(text).not.toContain("team:");
    expect(text).toContain("> 1 link expired");
    expect(text).not.toContain("with PM");
    expect(text).toContain("> Missing info: 1 project (no change)");
  });

  it("shows no delta on a first run", () => {
    expect(buildDigest(input({ team: 1, since: [{ label: "Signed off", now: 3, was: null }] }))).toContain("> Signed off: 3\n");
  });

  it("escapes Slack control characters in names", () => {
    expect(buildDigest(input({ leads: [{ name: "A <b> & C", count: 2, oldest: daysAgo(1) }] }))).toContain("A &lt;b&gt; &amp; C");
  });
});

describe("leadLines", () => {
  const leads = [
    { name: "M. Chen", email: "mchen@bu.edu" },
    { name: "J. Okafor", email: "jo@bu.edu" },
  ];

  it("maps emails to names, most waiting first, and never outputs an address", () => {
    const { lines, unassigned } = leadLines(
      [
        { lead: "MChen@bu.edu", count: 2, oldest: daysAgo(3) },
        { lead: "jo@bu.edu", count: 5, oldest: daysAgo(8) },
      ],
      leads
    );
    expect(lines.map((l) => [l.name, l.count])).toEqual([["J. Okafor", 5], ["M. Chen", 2]]);
    expect(unassigned).toBe(0);
    expect(JSON.stringify(lines)).not.toContain("@");
  });

  it("wrap-ups with no lead, or a lead not on the Settings list, go to the team", () => {
    const { lines, unassigned } = leadLines(
      [
        { lead: null, count: 1, oldest: daysAgo(1) },
        { lead: "gone@bu.edu", count: 2, oldest: daysAgo(1) },
        { lead: "jo@bu.edu", count: 0, oldest: daysAgo(1) },
      ],
      leads
    );
    expect(lines).toEqual([]);
    expect(unassigned).toBe(3);
  });

  it("two rows for one lead merge and keep the older start", () => {
    const { lines } = leadLines(
      [
        { lead: "jo@bu.edu", count: 1, oldest: daysAgo(2) },
        { lead: "JO@bu.edu ", count: 1, oldest: daysAgo(9) },
      ],
      leads
    );
    expect(lines).toEqual([{ name: "J. Okafor", count: 2, oldest: daysAgo(9) }]);
  });
});
