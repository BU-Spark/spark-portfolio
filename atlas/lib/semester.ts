// Pure semester ranking — kept out of the (server-only) import route so it's
// unit-testable. Ranks a "Season YYYY" string so the PD importer can keep the
// LATEST semester's blurb: later calendar term → higher number; unparseable → 0.
const TERM_IDX: Record<string, number> = { spring: 1, summer: 2, fall: 3 };

export function semesterRank(semester: string | undefined | null): number {
  const m = (semester || "").match(/(spring|summer|fall)\s*(\d{4})/i);
  if (!m) return 0;
  return parseInt(m[2], 10) * 10 + (TERM_IDX[m[1].toLowerCase()] || 0);
}

/** True when two term strings name the same semester (rank-based, format-tolerant). */
export function termsEqual(a: string | undefined | null, b: string | undefined | null): boolean {
  const ra = semesterRank(a), rb = semesterRank(b);
  if (ra && rb) return ra === rb;
  return (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();
}

/** The Spark term a date falls in: Jan–May Spring, Jun–Aug Summer, Sep–Dec Fall. */
export function currentTerm(d: Date = new Date()): string {
  const m = d.getMonth();
  return `${m <= 4 ? "Spring" : m <= 7 ? "Summer" : "Fall"} ${d.getFullYear()}`;
}

/** "Season YYYY" for any string semesterRank can read ("fall 2026", "Fall2026 (draft)"),
 *  or "" when it names no term. Stored values use this spelling. */
export function canonicalTerm(s: string | undefined | null): string {
  const m = (s || "").match(/(spring|summer|fall)\s*(\d{4})/i);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}` : "";
}
