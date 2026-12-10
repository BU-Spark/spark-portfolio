// Where each approval kind's work gets done. Shared by /admin/approvals and the
// home To do card so a row always opens the item itself, not a list of items.
import type { ApprovalKind } from "@/lib/db";

export const APPROVAL_KINDS: Record<ApprovalKind, { label: string; href: (ref: string) => string; cta: string }> = {
  // ref is the upload_requests token; the review page shows ShotsReview for kind 'screenshots'.
  screenshots: { label: "Screenshots to review", href: (ref) => `/admin/closeout/${encodeURIComponent(ref)}`, cta: "Review" },
  // ref is the token; the detail page shows old → new and who may sign off.
  closeout: { label: "Semester close-outs to sign off", href: (ref) => `/admin/closeout/${encodeURIComponent(ref)}`, cta: "Review" },
  // ref is the project id for publish / nudge / draft.
  publish: { label: "Ready to publish", href: (ref) => `/admin/projects/${encodeURIComponent(ref)}`, cta: "Open" },
  nudge: { label: "Waiting on a PM", href: (ref) => `/admin/projects/${encodeURIComponent(ref)}`, cta: "Chase" },
  inbox: { label: "Tracker rows to triage", href: () => "/admin/inbox", cta: "Triage" },
  draft: { label: "Drafts not yet published", href: (ref) => `/admin/projects/${encodeURIComponent(ref)}`, cta: "Open" },
  // ref is the suggestion id.
  suggestion: { label: "Community suggestions", href: (ref) => `/admin/suggestions/${encodeURIComponent(ref)}`, cta: "Review" },
};

// Unknown kinds (a new source the UI hasn't been taught) fall back to the queue.
export function approvalLink(kind: string, ref: string) {
  const k = (APPROVAL_KINDS as Record<string, (typeof APPROVAL_KINDS)[ApprovalKind]>)[kind];
  return k
    ? { label: k.label, href: k.href(ref), cta: k.cta }
    : { label: kind.charAt(0).toUpperCase() + kind.slice(1).replace(/[-_]/g, " "), href: "/admin/approvals", cta: "Open" };
}
