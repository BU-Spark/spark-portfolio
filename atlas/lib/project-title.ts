// New projects are named "Client: Project" (e.g. "GOSPEL: Christian Supremacy
// Tracker"). PMs type the two separately; this joins them. Pure, client-safe.

/** "[GOSPEL]" → "GOSPEL": PD templates leave the placeholder brackets in. */
export function cleanPartner(partner: string): string {
  return partner.trim().replace(/^\[\s*(.*?)\s*\]$/, "$1");
}

export function clientTitle(title: string, partner: string): string {
  const t = title.trim();
  const c = cleanPartner(partner);
  if (!t || !c) return t;
  // ponytail: a title that already has "X: Y" is left alone, even if X isn't the client.
  if (t.includes(": ")) return t;
  // Drop a client name the PM already typed in front ("GOSPEL Christian…", "[GOSPEL] - …").
  const lead = new RegExp(`^\\[?${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]?(?=[\\s:–—-]|$)[\\s:–—-]*`, "i");
  const rest = t.replace(lead, "").trim();
  return `${c}: ${rest || t}`;
}
