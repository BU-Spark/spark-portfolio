// Public, token-gated finalize step. The PM clicks "Submit for review" → moves
// the request from 'open' to 'submitted' so it enters the admin queue. Guarded
// in SQL to reject an empty set or an already-closed/expired link.
//
// Close-out links send their form here too: validated server-side, refused with
// the problems list on any blocker, otherwise stored + submitted in one write.
// Then two best-effort emails: "waiting for you" to the chosen lead, and a receipt
// to the PM. The response says (yes/no only) whether each went out.
import {
  submitUploadRequest,
  getUploadRequest,
  submitCloseout,
  getProjectAdmin,
  claimLeadNotice,
  releaseLeadNotice,
  getProgramLeads,
  listContributors,
} from "@/lib/db";
import { readCloseoutBody, sessionEmail } from "@/lib/closeout-server";
import { diffCloseout, hasBlockers, type CloseoutDraft, type Problem } from "@/lib/closeout";
import { pmNameFor } from "@/lib/closeout-start";
import { termsEqual } from "@/lib/semester";
import { emailConfigured, sendWrapUpNotice, wrapUpSummary } from "@/lib/email";
import type { UploadRequest } from "@/lib/types";

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

/**
 * What the two submit emails need: the title, the PM's and lead's names, the PM's
 * address, and the lead's one-line summary. The diff is the one the review page
 * shows (app/api/closeout/[token]/route.ts GET), counted.
 */
async function submitContext(row: UploadRequest, draft: CloseoutDraft, problems: Problem[], submitter: string | null) {
  // Each lookup degrades on its own: a failed one costs a name or a count, never the email.
  const [project, leads, contributors] = await Promise.all([
    row.projectId ? getProjectAdmin(row.projectId).catch(() => null) : null,
    getProgramLeads().catch(() => []),
    row.projectId ? listContributors(row.projectId).catch(() => []) : [],
  ]);
  const run = project?.runs.find((x) => termsEqual(x.term, row.term));
  const diff = diffCloseout(
    {
      blurb: project?.blurb ?? "",
      tech: project?.tech ?? [],
      topics: project?.topics ?? [],
      repoUrl: project?.repoUrl ?? "",
      prodUrl: project?.prodUrl ?? "",
      contacts: project?.contacts ?? [],
      clientUrl: project?.clientUrl ?? "",
      clientDesc: project?.clientDesc ?? "",
      codePrivate: project?.codePrivate ?? false,
      presentationUrl: run?.presentationUrl ?? "",
      reportUrl: run?.reportUrl ?? "",
      pdUrl: run?.pdUrl ?? "",
    },
    contributors
      .filter((c) => termsEqual(c.term, row.term))
      .map((c) => ({ firstName: c.firstName ?? "", lastName: c.lastName ?? "", githubUsername: c.githubUsername ?? "", email: c.email ?? "" })),
    draft
  );
  const pmEmail = submitter ?? row.emailedTo ?? row.recipient ?? null;
  return {
    projectTitle: project?.title || draft.title || "a project",
    pmEmail,
    pmName: pmNameFor(draft, pmEmail) ?? (run?.pm?.trim() || null),
    leadName: leads.find((l) => l.email === draft.programLead.trim().toLowerCase())?.name ?? null,
    summary: wrapUpSummary({
      fields: diff.fields.length,
      added: diff.contributors.added.length,
      screenshots: row.images.filter(Boolean).length,
      required: problems.filter((x) => x.severity === "blocker").length,
      headsUp: problems.filter((x) => x.severity === "warning").length,
      newProject: !project,
    }),
  };
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  const row = await getUploadRequest(token);
  if (row?.kind === "closeout") {
    const r = await readCloseoutBody(req, token);
    if ("res" in r) return r.res;
    // Never send it to a lead the PM isn't looking at: an admin changed it since.
    if (typeof r.leadChangedTo === "string") {
      return Response.json(
        { error: "Spark staff changed your program lead since you opened this form. Check it, then submit again.", lead: r.leadChangedTo, leadChanged: true, problems: r.problems },
        { status: 409 }
      );
    }
    if (hasBlockers(r.problems)) {
      return Response.json(
        { error: "Fix the highlighted problems before submitting.", problems: r.problems },
        { status: 422 }
      );
    }
    // Who submitted, when signed in (the /closeout path). A token-only submit (an
    // emailed link, no session) records nothing, as before.
    const submitter = await sessionEmail();
    if (!(await submitCloseout(token, r.draft, r.draft.programLead, submitter))) {
      return Response.json({ error: "This link has expired or was already submitted." }, { status: 410 });
    }
    // Best-effort from here: the submit has landed, so a failed lookup or send only
    // changes what the response reports.
    const base = baseUrl(req);
    const ctx = emailConfigured()
      ? await submitContext(row, r.draft, r.problems, submitter).catch((e) => {
          console.error("submit emails: lookup failed", e instanceof Error ? e.message : e);
          return null;
        })
      : null;
    // Tell the chosen lead it is waiting. claimLeadNotice stops a reopen → resubmit
    // loop from emailing the lead each time; release the claim if Resend fails so
    // lead notifications aren't permanently suppressed.
    let leadEmailed = false;
    if (ctx && r.draft.programLead && (await claimLeadNotice(token).catch(() => false))) {
      try {
        leadEmailed = (
          await sendWrapUpNotice({
            kind: "submitted",
            to: r.draft.programLead,
            url: `${base}/admin/closeout/${encodeURIComponent(token)}`,
            projectTitle: ctx.projectTitle,
            term: row.term,
            toName: ctx.leadName,
            fromName: ctx.pmName,
            summary: ctx.summary,
          })
        ).sent;
      } catch (e) {
        console.error("submit emails: lead send threw", e instanceof Error ? e.message : e);
        leadEmailed = false;
      }
      if (!leadEmailed) {
        await releaseLeadNotice(token).catch(() => {});
      }
    }
    // The PM's receipt, on every submit: a resubmit after a send-back is a new hand-off.
    let receiptEmailed = false;
    if (ctx?.pmEmail) {
      receiptEmailed = (
        await sendWrapUpNotice({
          kind: "receipt",
          to: ctx.pmEmail,
          url: `${base}/contribute/${encodeURIComponent(token)}`,
          projectTitle: ctx.projectTitle,
          term: row.term,
          toName: ctx.pmName,
          leadName: ctx.leadName,
          leadEmailed,
        })
      ).sent;
    }
    // Only yes/no: neither address is for a token-only caller.
    return Response.json({ ok: true, problems: r.problems, leadEmailed, receiptEmailed });
  }

  const ok = await submitUploadRequest(token);
  if (!ok) {
    return Response.json(
      { error: "Add at least one screenshot before submitting (or the link has expired)." },
      { status: 400 }
    );
  }
  return Response.json({ ok: true });
}
