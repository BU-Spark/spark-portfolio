// Rail entries and which one is lit, kept apart from AdminRail so it is testable.
export interface Entry {
  href: string;
  label: string;
  /** Other path prefixes that light this entry. */
  also?: string[];
  exact?: boolean;
}

// Where each sub-page lives follows the design's routing map (map.html): the review
// page and the suggestion review are reached from Home rows; Add projects hangs off
// Projects; screenshot requests are part of Wrap-ups.
export const ENTRIES: Entry[] = [
  { href: "/admin", label: "Home", exact: true, also: ["/admin/approvals", "/admin/suggestions", "/admin/closeout/"] },
  { href: "/admin/projects", label: "Projects", also: ["/admin/import", "/admin/new", "/admin/inbox", "/admin/edit", "/admin/deleted-projects"] },
  { href: "/admin/closeout", label: "Wrap-ups", exact: true, also: ["/admin/uploads", "/admin/bulk-uploads"] },
  { href: "/admin/scoping", label: "Scoping" },
  { href: "/admin/people", label: "People" },
  { href: "/admin/settings", label: "Settings", also: ["/admin/users"] },
];
export const TOOLS: Entry = { href: "/admin/one-pager", label: "Tools" };

/** Which entry is lit for this path (its href), or null. */
export function activeEntry(pathname: string): string | null {
  const under = (p: string) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p || pathname.startsWith(p + "/"));
  for (const e of [...ENTRIES, TOOLS]) {
    const self = e.exact ? pathname === e.href : under(e.href);
    if (self || (e.also ?? []).some(under)) return e.href;
  }
  return null;
}
