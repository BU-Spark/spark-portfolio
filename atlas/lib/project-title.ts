// New projects are named "Client: Project" (e.g. "[GOSPEL]: Christian Supremacy
// Tracker"). PMs type the two separately; this joins them. The client is used
// exactly as entered, brackets included (that is how GOSPEL writes its name).
// Pure, client-safe.

export function clientTitle(title: string, partner: string): string {
  const t = title.trim();
  const c = partner.trim();
  if (!t || !c) return t;
  // ponytail: a title that already has "X: Y" is left alone, even if X isn't the client.
  if (t.includes(": ")) return t;
  // Drop a client name the PM already typed in front, with or without its brackets
  // ("GOSPEL Christian…", "[GOSPEL] - …").
  const core = c.replace(/^\[\s*(.*?)\s*\]$/, "$1").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lead = new RegExp(`^\\[?${core}\\]?(?=[\\s:–—-]|$)[\\s:–—-]*`, "i");
  const rest = t.replace(lead, "").trim();
  return `${c}: ${rest || t}`;
}
