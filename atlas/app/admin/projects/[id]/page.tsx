// Admin project page: ONE page for viewing and editing (/admin/edit/[id] redirects
// here). This server half gates, reads everything the page shows in one round,
// and hands it to the client ProjectPage. Another team's project renders
// read-only; its wrap-up tokens are dropped, since a token is a capability.
import { notFound } from "next/navigation";
import {
  getDistinctTerms,
  getGallerySettings,
  getPeopleMap,
  getProgramLeads,
  getProjectAdmin,
  getProjectsForList,
  listContributors,
  listProjectMerges,
} from "@/lib/db";
import { projectCompletionChecks, projectRequests } from "@/lib/queries/project-page";
import { actor } from "@/lib/actor";
import { canEdit, canMerge, isAdminActor } from "@/lib/authz";
import { COURSE_NAMES, SPARK_CLIENT_TYPES, SPARK_TERMS, SPARK_TOPICS } from "@/lib/data";
import { emailConfigured } from "@/lib/email";
import { normalizeName } from "@/lib/gdocs";
import { semesterRank } from "@/lib/semester";
import { MISSING_FIELDS, type MissingKey } from "@/lib/missing-info";
import { pickNextMissing } from "./form";
import ProjectPage, { type NextMissing } from "./ProjectPage";

export const dynamic = "force-dynamic";

// A failed side read must not take the page down: the form is still usable.
const soft = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

export default async function AdminProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  // Gate HERE, before any read. The admin layout is not a data boundary: Next
  // renders layout and page concurrently, so a signed-in non-admin could otherwise
  // receive this page's RSC payload.
  const a = await actor();
  if (!isAdminActor(a)) notFound();
  const project = await getProjectAdmin(id);
  if (!project) notFound();
  const editable = canEdit(a, project.ownerOrg ?? "spark");

  const missingKey = typeof sp.missing === "string" && MISSING_FIELDS.some((f) => f.key === sp.missing)
    ? (sp.missing as MissingKey)
    : null;

  let historyFailed = false;
  const [contributors, requests, checks, merges, leads, settings, dbTerms, people, listed] = await Promise.all([
    soft(listContributors(id), []),
    projectRequests(id).catch(() => ((historyFailed = true), [])),
    projectCompletionChecks(id).catch(() => ((historyFailed = true), [])),
    listProjectMerges(id).catch(() => ((historyFailed = true), [])),
    soft(getProgramLeads(), []),
    soft(getGallerySettings(), null),
    soft(getDistinctTerms(), [] as string[]),
    soft(getPeopleMap(), new Map<string, { email: string | null }>()),
    missingKey ? soft(getProjectsForList(), []) : Promise.resolve([]),
  ]);

  // Emails for the names on the semester cards only (mailto hints, PM for "Ask the
  // PM"), not the whole directory.
  const emails: Record<string, string> = {};
  for (const r of project.runs) {
    for (const n of [r.pm, r.sparkProgramLead, r.tpm, r.seniorAdvisor, r.techAdvisor, r.eir]) {
      const key = n ? normalizeName(n) : "";
      const e = key ? people.get(key)?.email : null;
      if (n && e) emails[n] = e;
    }
  }

  const seen = new Set(dbTerms);
  const terms = [...dbTerms, ...SPARK_TERMS.filter((t) => !seen.has(t))].sort((x, y) => semesterRank(y) - semesterRank(x));

  let nextMissing: NextMissing | null = null;
  if (missingKey) {
    const mine = listed.filter((p) => canEdit(a, p.ownerOrg ?? "spark"));
    const pick = pickNextMissing(mine, id, missingKey);
    const field = MISSING_FIELDS.find((f) => f.key === missingKey)!;
    nextMissing = { key: missingKey, label: field.label, anchor: field.anchor, ...pick };
  }

  return (
    <ProjectPage
      // Plain JSON: dates and class instances don't cross into a client component.
      project={JSON.parse(JSON.stringify(project))}
      contributors={JSON.parse(JSON.stringify(contributors))}
      requests={editable ? requests : requests.map((r) => ({ ...r, token: "" }))}
      checks={checks}
      // Undo needs canMerge across both teams (restoreFromTrash checks it again).
      merges={merges.map((m) => (m.blocker || canMerge(a, project.ownerOrg ?? "spark", m.ownerOrg) ? m : { ...m, blocker: "team" as const }))}
      historyFailed={historyFailed}
      leads={leads}
      clientTypes={settings?.clientTypes?.length ? settings.clientTypes : SPARK_CLIENT_TYPES}
      topicOptions={settings?.topics?.length ? settings.topics : SPARK_TOPICS}
      courseOptions={[...new Set([...Object.keys(COURSE_NAMES), ...Object.keys(settings?.courseNames ?? {})])].sort()}
      courseNames={settings?.courseNames}
      terms={terms}
      emails={emails}
      emailReady={emailConfigured()}
      nextMissing={nextMissing}
      editable={editable}
      isSuper={a.isSuper}
    />
  );
}
