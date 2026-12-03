// Server half of the PM close-out: the token-gated read-and-validate step shared
// by "save draft" and "submit". The pure rules are in lib/closeout.ts.
import "server-only";
import { getOpenUploadRequest, getProjectAdmin, getGallerySettings, getProgramLeads } from "@/lib/db";
import { checkRateLimit, clientIp } from "@/lib/ratelimit";
import { coerceDraft, validateCloseout, type CloseoutDraft, type Problem } from "@/lib/closeout";

const MAX_BODY = 100_000; // a 40-row team plus a long description is ~10KB

const fail = (status: number, error: string) => ({ res: Response.json({ error }, { status }) });

/**
 * Live close-out link + rate limit + bounded body + coerce + validate. The draft
 * returned is the ONLY thing a caller may store; the raw body is never used.
 */
export async function readCloseoutBody(
  req: Request,
  token: string
): Promise<{ res: Response } | { draft: CloseoutDraft; problems: Problem[] }> {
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
  const draft = coerceDraft((body as { draft?: unknown } | null)?.draft);

  const [project, settings, programLeads] = await Promise.all([
    getProjectAdmin(open.projectId),
    getGallerySettings(),
    getProgramLeads(),
  ]);
  if (!project) return fail(410, "The project for this link no longer exists.");
  const problems = validateCloseout(draft, {
    topicVocabulary: settings.topics ?? [],
    programLeads,
    runs: project.runs,
  });
  return { draft, problems };
}
