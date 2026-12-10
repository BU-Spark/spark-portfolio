// Topic one-pager: pick the projects that best show off a topic ("E-waste") and
// cut each blurb down to a case-study excerpt. Pure (no db/network) so it is
// testable and runs in the browser on the admin project list.
import type { Project } from "./types";
import { cleanBlurb } from "./gdocs";
import { semesterRank } from "./semester";

// "E-waste" must match "e-waste", "E waste" and "ewaste": compare on lowercase
// alphanumerics with single spaces, and also try the query with spaces removed.
const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

const VIS_RANK: Record<string, number> = { public: 2, internal: 1 };

export interface Scored { project: Project; score: number }

// ponytail: keyword scoring, no embeddings. "Electronic recycling" won't find
// "e-waste"; the admin types a second word. Add synonyms/semantic search if that bites.
export function rankForTopic(projects: Project[], query: string): Scored[] {
  const q = norm(query).trim();
  if (!q) return [];
  const words = q.split(" ");
  const phrases = [...new Set([q, q.replace(/ /g, "")])];
  // Whole words, plus a prefix match for one long word ("recycl" in "recycling").
  // Never a raw substring for a phrase: "e waste" is inside "food waste".
  const has = (text: string, w: string) => norm(text).includes(` ${w} `) || (!w.includes(" ") && w.length >= 4 && norm(text).includes(` ${w}`));
  const fields = (p: Project): [string, number][] => [
    [p.title, 4],
    [(p.topics ?? []).join(" | "), 4],
    [p.partner ?? "", 2],
    [(p.aliases ?? []).join(" | "), 2],
    [p.blurb ?? "", 1],
    [p.clientDesc ?? "", 1],
    [(p.tech ?? []).join(" | "), 1],
  ];
  const out: Scored[] = [];
  for (const p of projects) {
    let score = 0;
    for (const [text, w] of fields(p)) {
      if (!text) continue;
      // Every word must appear: "public health" matching "public" alone found 218 projects.
      if (phrases.some((ph) => has(text, ph))) score += w * 3;
      else if (words.length > 1 && words.every((x) => has(text, x))) score += w;
    }
    if (score > 0) out.push({ project: p, score });
  }
  // Ties: public first (the links work for outsiders), then has a blurb, then newest.
  const newest = (p: Project) => Math.max(0, ...p.runs.map((r) => semesterRank(r.term)));
  return out.sort((a, b) =>
    b.score - a.score ||
    (VIS_RANK[b.project.visibility ?? ""] ?? 0) - (VIS_RANK[a.project.visibility ?? ""] ?? 0) ||
    Number(!!b.project.blurb) - Number(!!a.project.blurb) ||
    newest(b.project) - newest(a.project));
}

// First sentences of the cleaned blurb, whole sentences only, up to `max` chars.
export function excerpt(blurb: string, max = 320): string {
  const s = cleanBlurb(blurb).replace(/•\s*/g, "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  // Split only where a sentence really ends (punctuation, space, capital), so
  // "housingnavigatorma.org" or "e.g." doesn't cut a sentence in half.
  const sentences = s.split(/(?<=[.!?])\s+(?=[A-Z"“(])/);
  let out = "";
  for (const x of sentences) {
    if ((out + " " + x).length > max) break;
    out = out ? `${out} ${x}` : x;
  }
  return out.trim() || s.slice(0, max - 1).trimEnd() + "…";
}

// "Fall 2024" or "Spring 2023 – Fall 2024" from the project's runs.
export function termSpan(p: Project): string {
  const terms = [...new Set(p.runs.map((r) => r.term).filter(Boolean))].sort((a, b) => semesterRank(a) - semesterRank(b));
  if (!terms.length) return "";
  return terms.length === 1 ? terms[0] : `${terms[0]} – ${terms[terms.length - 1]}`;
}

// ── Saved one-pagers (/api/one-pager/saved) ──────────────────────────────────

export const ONE_PAGER_PICKS = 3;

/** The edited wording, exactly as shown, keyed by project id. */
export interface OnePagerContent {
  intro: string;
  projects: Record<string, string>;
  clients: Record<string, string>;
}
export interface OnePagerInput { topic: string; projectIds: string[]; content: OnePagerContent }
export interface SavedOnePager extends OnePagerInput {
  id: string; // bigserial: node-postgres returns it as a string
  /** ::text, so it round-trips to the microsecond for the overwrite check. */
  updatedAt: string;
}

const MAX_INTRO = 2000;
const MAX_TEXT = 4000;

/** Checks a Save body. Wording is kept only for the picked ids, so the record holds
 *  nothing the sheet would not print. */
export function readOnePagerBody(b: unknown): OnePagerInput | { error: string } {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const topic = typeof o.topic === "string" ? o.topic.trim() : "";
  if (!topic || topic.length > 100) return { error: "Give a topic of 1 to 100 characters." };
  const ids = Array.isArray(o.projectIds) ? o.projectIds : [];
  if (!ids.length || ids.length > ONE_PAGER_PICKS || new Set(ids).size !== ids.length
      || !ids.every((x) => typeof x === "string" && x && x.length <= 200)) {
    return { error: `Pick 1 to ${ONE_PAGER_PICKS} projects.` };
  }
  const c = (o.content && typeof o.content === "object" ? o.content : {}) as Record<string, unknown>;
  const intro = typeof c.intro === "string" ? c.intro : "";
  if (intro.length > MAX_INTRO) return { error: `Keep the intro under ${MAX_INTRO} characters.` };
  const pick = (m: unknown): Record<string, string> | null => {
    const src = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const id of ids as string[]) {
      const v = Object.hasOwn(src, id) ? src[id] : undefined;
      if (v == null) continue;
      if (typeof v !== "string" || v.length > MAX_TEXT) return null;
      out[id] = v;
    }
    return out;
  };
  const projects = pick(c.projects);
  const clients = pick(c.clients);
  if (!projects || !clients) return { error: `Keep each paragraph under ${MAX_TEXT} characters.` };
  return { topic, projectIds: ids as string[], content: { intro, projects, clients } };
}
