import { describe, it, expect } from "vitest";
import { shortName, remindAfter, forDays, oldestFirst, badgeCount, whenAgain, REMIND_GAP_MS } from "./home";

const NOW = Date.parse("2026-12-09T15:00:00Z");

describe("shortName", () => {
  it("abbreviates the first name", () => {
    expect(shortName("Alex Rivera")).toBe("A. Rivera");
    expect(shortName("  mei ling  chen ")).toBe("M. chen");
  });
  it("passes emails, single words and blanks through", () => {
    expect(shortName("a.rivera@bu.edu")).toBe("a.rivera@bu.edu");
    expect(shortName("Cher")).toBe("Cher");
    expect(shortName(null)).toBe("");
  });
});

describe("remindAfter", () => {
  it("blocks for 24 hours after the last reminder", () => {
    const last = new Date(NOW - 3600_000).toISOString();
    expect(remindAfter(last, NOW)).toBe(new Date(NOW - 3600_000 + REMIND_GAP_MS).toISOString());
  });
  it("allows again once 24 hours have passed, or when never reminded", () => {
    expect(remindAfter(new Date(NOW - REMIND_GAP_MS).toISOString(), NOW)).toBeNull();
    expect(remindAfter(null, NOW)).toBeNull();
    expect(remindAfter("garbage", NOW)).toBeNull();
  });
});

describe("forDays", () => {
  it("reads whole days", () => {
    expect(forDays(new Date(NOW - 9 * 86_400_000).toISOString(), NOW)).toBe("for 9 days");
    expect(forDays(new Date(NOW - 86_400_000).toISOString(), NOW)).toBe("for 1 day");
    expect(forDays(new Date(NOW - 3600_000).toISOString(), NOW)).toBe("since today");
  });
});

describe("queue helpers", () => {
  it("sorts oldest first", () => {
    const rows = [{ since: "2026-12-08T00:00:00Z" }, { since: "2026-12-01T00:00:00Z" }];
    expect(rows.sort(oldestFirst)[0].since).toBe("2026-12-01T00:00:00Z");
  });
  it("badge counts Needs you plus Needs your team, not Waiting", () => {
    expect(badgeCount({ needsYou: [{} as never], needsTeam: [{} as never, {} as never] })).toBe(3);
  });
  it("says when Remind works again", () => {
    const now = new Date(2026, 11, 9, 10, 42);
    expect(whenAgain(new Date(2026, 11, 10, 10, 42).toISOString(), now)).toBe("tomorrow at 10:42");
    expect(whenAgain(new Date(2026, 11, 9, 18, 5).toISOString(), now)).toBe("today at 18:05");
  });
});

describe("Home SQL (lib/queries/home.ts)", () => {
  // No DB in tests: guard the source. "Decide who sees" mirrors requiredToLeaveDraft()
  // and never offers a Restricted project or filters on a client answer.
  it("Decide who sees keeps the leave-Draft rule and skips Restricted", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./queries/home.ts", import.meta.url), "utf8");
    const decide = src.slice(src.indexOf("async function decideRows"), src.indexOf("async function trackerRows"));
    expect(decide).toMatch(/visibility IN \('hidden', 'internal'\)/);
    expect(decide).toMatch(/btrim\(p\.blurb\)/);
    expect(decide).toMatch(/btrim\(p\.partner\)/);
    expect(decide).toMatch(/r->>'course'/);
    expect(decide).toMatch(/publish_dismissed_at IS NULL\) = NOT \$3/);
    expect(src).not.toMatch(/galleryOk|gallery_ok/);
  });
  it("Skipped is the same query with the stamp set, loaded only on the full Home", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./queries/home.ts", import.meta.url), "utf8");
    expect(src).toMatch(/skipped: withMissingInfo \? decideRows\(a, true\)/);
    expect(src).toMatch(/"Decide who sees": decideRows\(a\)/);
  });
  it("Not now and Put back act on the row the queue reads: the latest close-out", async () => {
    const { readFileSync } = await import("node:fs");
    const db = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
    const row = db.slice(db.indexOf("const PUBLISH_PROMPT_ROW"), db.indexOf("export async function dismissPublishPrompt"));
    expect(row).toMatch(/ORDER BY created_at DESC LIMIT 1\)\s+AND status = 'approved'/);
    const restore = db.slice(db.indexOf("export async function restorePublishPrompt"), db.indexOf("// --- Saved one-pagers"));
    expect(restore).toMatch(/SET publish_dismissed_at = NULL/);
    expect(restore).toMatch(/PUBLISH_PROMPT_ROW\} AND publish_dismissed_at IS NOT NULL/);
  });
  it("Remind claims only open, unexpired wrap-ups not reminded in 24 hours", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./queries/home.ts", import.meta.url), "utf8");
    const claim = src.slice(src.indexOf("export async function claimRemind"));
    expect(claim).toMatch(/u\.status = 'open' AND u\.expires_at > now\(\)/);
    expect(claim).toMatch(/u\.reminded_at <= now\(\) - interval '24 hours'/);
  });
});
