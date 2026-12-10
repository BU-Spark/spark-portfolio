// The wrap-up review page's pure half: labels, the summary lines, the screenshot
// picker's ordering rules and what each "Who should see this project?" answer
// does. No db/session/network, so it is unit-tested (lib/review.test.ts).
import type { CloseoutContributor, CloseoutDiff } from "./closeout";
import type { Visibility } from "./data";

/** The review page's field names, in the redesign's words. */
export const REVIEW_LABEL: Record<string, string> = {
  title: "Project name",
  partner: "Client organisation",
  course: "Course",
  blurb: "Public summary",
  tech: "Tech",
  topics: "Topics",
  repoUrl: "Repository",
  prodUrl: "Live site or demo",
  contacts: "Client contacts",
  clientUrl: "Client website",
  clientDesc: "About the client",
  codePrivate: "Code",
  presentationUrl: "Final presentation",
  reportUrl: "Final report",
  pdUrl: "Project brief (PD)",
  contributors: "Team",
  programLead: "Program lead",
  project: "Project",
  images: "Screenshots",
};

/** "contributors.3.email" → "Team". Unknown keys come back as they are. */
export const fieldLabel = (field: string) => REVIEW_LABEL[field.split(".")[0]] ?? field;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The three summary lines at the top of the review, each an anchor on the page. */
export function summaryLines(diff: CloseoutDiff, newScreenshots: number): { anchor: string; text: string }[] {
  const n = diff.fields.length;
  const { added, removed, changed } = diff.contributors;
  const team = [
    added.length && `${plural(added.length, "contributor")} added`,
    removed.length && `${removed.length} removed`,
    changed.length && `${changed.length} changed`,
  ].filter(Boolean);
  return [
    { anchor: "rv-fields", text: n ? `${plural(n, "field")} change${n === 1 ? "s" : ""}` : "No fields change" },
    { anchor: "rv-team", text: team.length ? team.join(", ") : "No team changes" },
    { anchor: "rv-shots", text: newScreenshots ? plural(newScreenshots, "screenshot") : "No new screenshots" },
  ];
}

/** "4 fields, 2 contributors and 3 screenshots were saved to the project." */
export function savedSentence(fields: number, contributors: number, screenshots: number): string {
  const parts = [
    fields && plural(fields, "field"),
    contributors && plural(contributors, "contributor"),
    screenshots && plural(screenshots, "screenshot"),
  ].filter(Boolean) as string[];
  if (!parts.length) return "Nothing on the project changed.";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  const one = parts.length === 1 && /^1 /.test(parts[0]);
  return `${list} ${one ? "was" : "were"} saved to the project.`;
}

const personName = (c: CloseoutContributor) => `${c.firstName} ${c.lastName}`.trim() || c.email || c.githubUsername || "(no name)";

/** The PM's contributors the diff did not touch, as names. diffCloseout keeps the
 *  draft's own objects in `added` / `changed[].after`, so identity is enough. */
export function unchangedNames(after: CloseoutContributor[], diff: CloseoutDiff): string[] {
  const touched = new Set<CloseoutContributor>([...diff.contributors.added, ...diff.contributors.changed.map((c) => c.after)]);
  return after.filter((c) => !touched.has(c)).map(personName);
}

// ── Screenshot picker ───────────────────────────────────────────────────────

export const SHOT_CAP = 4;

/** Kept screenshots in their order first, then the ones left out. */
export function shotOrder(all: readonly string[], keep: readonly string[]): string[] {
  return [...keep.filter((k) => all.includes(k)), ...all.filter((k) => !keep.includes(k))];
}

/** Tick / untick one. Refuses (returns the same list) past the cap. */
export function toggleKeep(keep: readonly string[], key: string, cap = SHOT_CAP): string[] {
  if (keep.includes(key)) return keep.filter((k) => k !== key);
  return keep.length >= cap ? [...keep] : [...keep, key];
}

/** Move a kept screenshot one place earlier (-1) or later (+1). */
export function moveKeep(keep: readonly string[], key: string, dir: -1 | 1): string[] {
  const i = keep.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= keep.length) return [...keep];
  const out = [...keep];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

// ── "Who should see this project?" ──────────────────────────────────────────

export type SeeChoice = "public" | "bu" | "later";

export interface SeePlan {
  /** PATCH the project to this visibility first (absent: leave it). */
  visibility?: Exclude<Visibility, "restricted">;
  /** Ask once more before doing it: anything that changes public visibility
   *  (going public, or taking a public project out of the gallery). */
  confirm: boolean;
  /** Stamp "Not now" on the Decide-who-sees row, because the lead has decided. */
  dismiss: boolean;
}

/**
 * What an answer does, from the project's current visibility. "Decide later"
 * changes nothing, so the Decide-who-sees row stays on Home. "BU-visible only" is a
 * decision even when the project is already BU-visible, so it clears that row.
 * Going public clears it by itself (the row only lists Draft / BU-visible projects).
 */
export function seePlan(choice: SeeChoice, current: Visibility): SeePlan {
  if (choice === "later") return { confirm: false, dismiss: false };
  if (choice === "public") {
    return current === "public" ? { confirm: false, dismiss: false } : { visibility: "public", confirm: true, dismiss: false };
  }
  if (current === "internal") return { confirm: false, dismiss: true };
  return { visibility: "internal", confirm: current === "public", dismiss: true };
}

/** "sent 3 days ago" / "sent today" from lib/labels ageLabel output. */
export const sentAgo = (age: string) => (!age ? "" : age === "Today" ? "sent today" : `sent ${age} ago`);

/** API errors still say "close-out" in places; the page never does. */
export const sayWrapUp = (s: string) => s.replace(/close-outs?/gi, (m) => (m.toLowerCase().endsWith("s") ? "wrap-ups" : "wrap-up"));
