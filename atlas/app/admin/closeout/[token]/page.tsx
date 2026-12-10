// /admin/closeout/[token]: one review page for both kinds of upload request.
//   kind 'closeout'    → the wrap-up review (ReviewClient, data from /api/closeout/[token])
//   kind 'screenshots' → the screenshot-request review (ShotsReview, loaded here)
// The layout shows "You don't have access" to a non-admin; this page still checks
// the actor itself before reading the DB (layout and page render concurrently).
import { actor } from "@/lib/actor";
import { canEdit, isAdminActor } from "@/lib/authz";
import { getPeopleMap, getProjectAdmin, getUploadRequest } from "@/lib/db";
import ReviewClient from "./ReviewClient";
import ShotsReview from "./ShotsReview";

export const dynamic = "force-dynamic";

export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const a = await actor();
  if (!isAdminActor(a)) return null;

  const r = await getUploadRequest(token);
  if (r?.kind === "screenshots" && r.projectId) {
    const p = await getProjectAdmin(r.projectId);
    // Another team's request falls through to the wrap-up loader, which answers "not here".
    if (p && canEdit(a, p.ownerOrg ?? "spark")) {
      const from = r.emailedTo ?? r.recipient;
      const people = await getPeopleMap().catch(() => null);
      const fromName = from && people
        ? [...people.values()].find((x) => (x.email ?? "").toLowerCase() === from.toLowerCase())?.name ?? null
        : null;
      return (
        <ShotsReview
          req={{
            token: r.token,
            projectId: r.projectId,
            projectTitle: p.title,
            status: r.status,
            term: r.term ?? null,
            submittedAt: r.submittedAt,
            reviewNote: r.reviewNote,
            expiresAt: r.expiresAt,
            emailedAt: r.emailedAt ?? null,
            emailedTo: r.emailedTo ?? null,
            recipient: r.recipient,
            images: r.images,
            projectImages: (p.images ?? []).filter((x): x is string => !!x),
            from,
            fromName,
          }}
        />
      );
    }
  }
  return <ReviewClient token={token} />;
}
