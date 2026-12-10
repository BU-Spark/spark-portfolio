// Server half of the PM close-out: the token-gated read-and-validate step shared
// by "save draft" and "submit". The pure rules are in lib/closeout.ts.
import "server-only";
import { getOpenUploadRequest, getProjectAdmin, getGallerySettings, getProgramLeads } from "@/lib/db";
import { checkRateLimit, clientIp } from "@/lib/ratelimit";
import { coerceDraft, googleDocId, pdSharingFromResponse, pdSharingProblem, validateCloseout, type CloseoutDraft, type PdSharing, type Problem } from "@/lib/closeout";
import { buEmail } from "@/lib/closeout-start";
import { auth } from "@/auth";
import { ORGS } from "@/lib/authz";
import { boardLeadToKeep } from "@/lib/wrapups";

/**
 * The signed-in @bu.edu email, or null. IDENTITY ONLY — it grants nothing: admin
 * authority is actor()/requireAdmin, and a token's authority is the token. Used to
 * start a close-out on /closeout and to record who submitted one.
 */
export async function sessionEmail(): Promise<string | null> {
  return buEmail((await auth())?.user?.email);
}

/**
 * The team PM-started close-outs belong to: CLOSEOUT_ORG, validated against ORGS
 * like IMPORT_ORG / DIGEST_ORG, never taken from the request. Defaults to spark.
 */
export function closeoutOrg(): string {
  const v = (process.env.CLOSEOUT_ORG || "spark").trim();
  return (ORGS as readonly string[]).includes(v) ? v : "spark";
}

const MAX_BODY = 100_000; // a 40-row team plus a long description is ~10KB

const fail = (status: number, error: string) => ({ res: Response.json({ error }, { status }) });

/**
 * Live close-out link + rate limit + bounded body + coerce + validate. The draft
 * returned is the ONLY thing a caller may store; the raw body is never used.
 */
export async function readCloseoutBody(
  req: Request,
  token: string
): Promise<{ res: Response } | { draft: CloseoutDraft; problems: Problem[]; leadChangedTo: string | null }> {
  const open = await getOpenUploadRequest(token);
  if (!open || open.kind !== "closeout") return fail(410, "This link has expired or was already submitted.");

  if (!(await checkRateLimit(`closeout:${token}:${clientIp(req)}`))) {
    return fail(429, "Too many saves — please wait a moment and try again.");
  }

  const text = await req.text();
  if (text.length > MAX_BODY) return fail(413, "That form is too large to save.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "Invalid body");
  }
  // The current form always shows the client cards, so its saves have "asked" them.
  const draft: CloseoutDraft = { ...coerceDraft((body as { draft?: unknown } | null)?.draft), clientFieldsV: 1 };
  // An admin changed the lead on the Wrap-ups board after this form loaded: keep
  // theirs instead of the form's stale copy, and tell the form (leadChangedTo).
  // ponytail: read-then-write, not one SQL statement; the window is one request.
  const leadChangedTo = boardLeadToKeep(open.draft, draft.programLead, (body as { leadBase?: unknown } | null)?.leadBase);
  if (leadChangedTo !== null) draft.programLead = leadChangedTo;

  // projectId null: a PM-started close-out for a project not in Atlas yet. Its
  // title/partner/course come from the draft (required), not from a project.
  const [project, settings, programLeads] = await Promise.all([
    open.projectId ? getProjectAdmin(open.projectId) : null,
    getGallerySettings(),
    getProgramLeads(),
  ]);
  if (open.projectId && !project) return fail(410, "The project for this link no longer exists.");
  const problems = validateCloseout(draft, {
    topicVocabulary: settings.topics ?? [],
    programLeads,
    runs: project?.runs ?? [],
    newProject: project ? undefined : { term: open.term ?? "" },
    requirePd: true,
  });
  // Only a link that passed the format checks is fetched.
  if (draft.pdUrl && !problems.some((p) => p.field === "pdUrl")) {
    const s = await checkPdSharing(draft.pdUrl);
    const p = pdSharingProblem(s);
    if (p) problems.push(p);
  }
  return { draft, problems, leadChangedTo };
}

/** Ask Google, anonymously, whether the PD opens for anyone with the link. */
async function checkPdSharing(url: string): Promise<PdSharing | "not-doc"> {
  const id = googleDocId(url);
  if (!id) return "not-doc";
  try {
    const res = await fetch(`https://docs.google.com/document/d/${id}/export?format=txt`, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    return pdSharingFromResponse(res.status, res.headers.get("location"));
  } catch {
    return "unknown";
  }
}
