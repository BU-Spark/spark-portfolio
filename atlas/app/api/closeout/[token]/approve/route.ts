// Admin: sign off a submitted close-out. Only the program lead the PM chose, or a
// super admin. Writes only the whitelisted fields (lib/db.ts approveCloseout); body
// carries the final ordered screenshot set, validated against the project + request.
import { revalidateTag } from "next/cache";
import { loadCloseout } from "@/lib/closeout-review";
import { approveCloseout } from "@/lib/db";
import { hasBlockers } from "@/lib/closeout";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;
  if (!c.canApprove) {
    return Response.json({ error: `Only ${c.leadName ?? "the chosen program lead"} or a super admin can sign this off.` }, { status: 403 });
  }
  if (c.request.status !== "submitted") {
    return Response.json({ error: "This close-out is not waiting on sign-off." }, { status: 409 });
  }
  // Re-checked at sign-off: the vocabulary or the description rules may have moved
  // since the PM submitted.
  if (hasBlockers(c.problems)) {
    return Response.json({ error: "This close-out has blocking problems — send it back.", problems: c.problems }, { status: 422 });
  }

  let images: unknown;
  let submittedAt: unknown;
  try {
    ({ images, submittedAt } = await req.json());
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const keys = Array.isArray(images) ? images.slice(0, 16).map(String) : [];

  const { draft } = c;
  const r = await approveCloseout(token, c.actor, {
    blurb: draft.blurb,
    tech: draft.tech,
    topics: draft.topics,
    repoUrl: draft.repoUrl,
    prodUrl: draft.prodUrl,
    contributors: draft.contributors,
    images: keys,
    // The version the approver saw; approveCloseout refuses if the PM resubmitted since.
    submittedAt: typeof submittedAt === "string" ? submittedAt : "",
  });
  if (!r.ok) return Response.json({ error: r.error }, { status: 400 });
  revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true });
}
