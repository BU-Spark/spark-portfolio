// Admin: sign off a submitted close-out. Only the program lead the PM chose, or a
// super admin. Writes only the whitelisted fields (lib/db.ts approveCloseout); body
// carries the final ordered screenshot set, validated against the project + request.
//
// A PM-started request with NO project needs a decision in the body:
//   { as: "new" }                      create the project (hidden, complete), or
//   { as: "attach", attachTo: "<id>" } attach to an existing project of the same team.
// Either way it is one transaction with the normal approve.
import { revalidateTag } from "next/cache";
import { loadCloseout } from "@/lib/closeout-review";
import { requireProject } from "@/lib/actor";
import { approveCloseout, getPeopleMap, getProjectAdmin, type CloseoutTarget } from "@/lib/db";
import { answeredClientQuestions, hasBlockers } from "@/lib/closeout";
import { newProjectRun, pmNameFor } from "@/lib/closeout-start";
import { clientName, clientTitle } from "@/lib/project-title";
import { emailConfigured, sendWrapUpNotice } from "@/lib/email";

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

  let body: { images?: unknown; submittedAt?: unknown; as?: unknown; attachTo?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const keys = Array.isArray(body.images) ? body.images.slice(0, 16).map(String) : [];
  const { draft } = c;

  let target: CloseoutTarget = { kind: "existing" };
  if (!c.project) {
    const pmEmail = c.request.startedBy ?? c.request.submittedBy ?? c.request.recipient;
    const directory = (await getPeopleMap()).values();
    const run = newProjectRun(draft, c.request.term ?? "", pmNameFor(draft, pmEmail, directory));
    if (body.as === "new") {
      target = { kind: "create", title: clientTitle(draft.title, draft.partner), partner: clientName(draft.partner), run };
    } else if (body.as === "attach" && typeof body.attachTo === "string" && body.attachTo) {
      // The approver must be able to edit the project too; approveCloseout also
      // requires it to belong to the request's team.
      const pg = await requireProject(body.attachTo);
      if (!pg.ok) return pg.res;
      target = { kind: "attach", projectId: body.attachTo, run };
    } else {
      return Response.json({ error: "This is a new project — choose Approve as new, or attach it to an existing project." }, { status: 400 });
    }
  }

  const r = await approveCloseout(
    token,
    c.actor,
    {
      blurb: draft.blurb,
      tech: draft.tech,
      topics: draft.topics,
      repoUrl: draft.repoUrl,
      prodUrl: draft.prodUrl,
      contributors: draft.contributors,
      client: answeredClientQuestions(draft)
        ? {
            contacts: draft.clientContacts,
            clientUrl: draft.clientUrl,
            clientDesc: draft.clientDesc,
            codePrivate: draft.codePublic ? draft.codePublic === "no" : null,
            presentationUrl: draft.presentationUrl,
            reportUrl: draft.reportUrl,
            pdUrl: draft.pdUrl,
            course: draft.course,
          }
        : undefined,
      images: keys,
      // The version the approver saw; approveCloseout refuses if the PM resubmitted since.
      submittedAt: typeof body.submittedAt === "string" ? body.submittedAt : "",
    },
    target
  );
  if (!r.ok) return Response.json({ error: r.error }, { status: 400 });
  revalidateTag("projects", { expire: 0 });

  // Tell the PM it is done. Best-effort: approval already committed, and a send
  // that fails or never happens only changes what the response reports.
  const to = c.request.submittedBy ?? c.request.emailedTo ?? c.request.recipient;
  let emailed = false;
  if (to && emailConfigured()) {
    // The project as it stands now: created, attached to, or the one it always had.
    const p = await getProjectAdmin(r.projectId).catch(() => null);
    emailed = (
      await sendWrapUpNotice({
        kind: "approved",
        to,
        // The PM's own read-only signed-off view, not the project page: that one is
        // not open to them until someone decides who sees the project.
        url: `${baseUrl(req)}/contribute/${encodeURIComponent(token)}`,
        projectTitle: p?.title || (target.kind === "create" ? target.title : draft.title) || "your project",
        term: c.request.term,
        fromName: c.leadName && c.leadName.includes("@") ? null : c.leadName,
      })
    ).sent;
  }
  return Response.json({ ok: true, projectId: r.projectId, emailed, to: emailed ? to : null });
}

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}
