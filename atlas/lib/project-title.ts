// New projects are named "Client: Project" (e.g. "[GOSPEL]: Christian Supremacy
// Tracker"). PMs type the two separately; this joins them. The client is used
// exactly as entered, brackets included (that is how GOSPEL writes its name).
// Pure, client-safe.

// BU naming: "BU", and schools by code. Applied to the client as typed.
const BU_NAMES: Record<string, string> = {
  "boston university": "BU",
  "boston university college of fine arts": "BU CFA", "bu college of fine arts": "BU CFA",
  "boston university college of communication": "BU COM", "bu college of communication": "BU COM",
  "boston university school of public health": "BU SPH", "bu school of public health": "BU SPH",
  "boston university school of medicine": "BU MED", "bu school of medicine": "BU MED",
  "boston university chobanian & avedisian school of medicine": "BU MED", "bu chobanian & avedisian school of medicine": "BU MED",
  "boston university school of law": "BU LAW", "bu school of law": "BU LAW", "bu law": "BU LAW",
  "boston university metropolitan college": "BU MET", "bu metropolitan college": "BU MET", "bu met college": "BU MET",
  "boston university sargent college": "BU SAR", "sargent college": "BU SAR", "bu sargent college": "BU SAR",
  "boston university college of engineering": "BU ENG", "bu college of engineering": "BU ENG", "bu engineering": "BU ENG",
  "boston university college of arts and sciences": "BU CAS", "bu college of arts and sciences": "BU CAS",
};

/** The client as stored and shown: trimmed, with BU's short names. */
export function clientName(partner: string): string {
  const c = partner.trim().replace(/\s+/g, " ");
  const bu = BU_NAMES[c.toLowerCase()];
  if (bu) return bu;
  return c.replace(/^Boston University\b/, "BU");
}

export function clientTitle(title: string, partner: string): string {
  const t = title.trim();
  const c = clientName(partner);
  if (!t || !c) return t;
  // ponytail: a title that already has "X: Y" is left alone, even if X isn't the client.
  if (t.includes(": ")) return t;
  // Drop a client name the PM already typed in front, with or without its brackets
  // ("GOSPEL Christian…", "[GOSPEL] - …").
  const core = c.replace(/^\[\s*(.*?)\s*\]$/, "$1").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lead = new RegExp(`^\\[?${core}\\]?(?=[\\s:|–—-]|$)[\\s:|–—-]*`, "i");
  let rest = t.replace(lead, "").trim();
  // "UmpScores App" → "UmpScores: UmpScores App", not "UmpScores: App".
  if (rest !== t && rest.split(/\s+/).length < 2) rest = t;
  return `${c}: ${rest}`;
}

/**
 * The project a typed "merge into…" value names: an exact id, a datalist pick
 * ("Title (id)"), or a title that matches exactly one project, ignoring case.
 * Null otherwise, so the caller keeps Merge disabled instead of sending free text
 * the server can only 404 on.
 */
export function resolveProjectPick<T extends { id: string; title: string }>(input: string, projects: T[]): T | null {
  const s = input.trim();
  if (!s) return null;
  const tail = s.match(/\(([^()]+)\)$/)?.[1];
  const byId = projects.find((p) => p.id === s) ?? (tail ? projects.find((p) => p.id === tail) : undefined);
  if (byId) return byId;
  const k = s.toLowerCase();
  const hits = projects.filter((p) => p.title.trim().toLowerCase() === k);
  return hits.length === 1 ? hits[0] : null;
}
