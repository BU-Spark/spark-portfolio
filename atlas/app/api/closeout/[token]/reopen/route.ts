// Admin: reopen a signed-off wrap-up. Same people as approve (the chosen lead or a
// super). It goes back to waiting on that lead, who can edit it, send it back or
// approve it again. What the approval wrote to the project stays. Nobody is emailed.
import { loadCloseout } from "@/lib/closeout-review";
import { reopenApprovedCloseout } from "@/lib/db";

export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;
  if (!c.canApprove) {
    return Response.json({ error: `Only ${c.leadName ?? "the chosen program lead"} or a super admin can reopen this.` }, { status: 403 });
  }
  if (c.request.status !== "approved") {
    return Response.json({ error: "This wrap-up is not signed off." }, { status: 409 });
  }
  if (!(await reopenApprovedCloseout(token))) {
    return Response.json({ error: "It was reopened or deleted in the meantime. Reload." }, { status: 409 });
  }
  return Response.json({ ok: true });
}
