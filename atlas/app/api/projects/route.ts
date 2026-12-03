// Admin project API.
//   GET  → { total, projects }  (every project incl. drafts, for the manager)
//   POST → create a project from the admin form
// Both require an authenticated admin session.
import { revalidateTag } from "next/cache";
import { requireAdmin } from "@/lib/actor";
import {
  addProject,
  getProjectsForList,
  type NewProject,
} from "@/lib/db";
import { disciplineFromCourse, VISIBILITIES } from "@/lib/data";
import { canonicalTerm } from "@/lib/semester";
import { parseAliases, publishBlockers } from "@/lib/project";

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 40);
}

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  // Admin list projection — includes admin-only fields (team roles) for filtering.
  const projects = await getProjectsForList();
  return Response.json({ total: projects.length, projects });
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }

  const str = (k: string) => String(body[k] ?? "").trim();
  const arr = (k: string): string[] =>
    Array.isArray(body[k]) ? (body[k] as unknown[]).map(String).filter(Boolean) : [];
  // Admin-only contacts: [{name, email}]. Final trim/blank-drop happens in addProject.
  const contacts = Array.isArray(body.contacts)
    ? (body.contacts as Record<string, unknown>[]).map((c) => ({
        name: String(c?.name ?? "").trim(),
        email: String(c?.email ?? "").trim(),
      }))
    : [];

  // Admin sends a project + a `runs` array (one run for a manual add).
  const rawRuns = Array.isArray(body.runs)
    ? (body.runs as Record<string, unknown>[])
    : [];
  const runStr = (v: unknown): string | null => {
    const s = String(v ?? "").trim();
    return s || null;
  };
  const runs = rawRuns
    .map((r) => ({
      term: canonicalTerm(String(r.term ?? "")),
      course: String(r.course ?? "").trim(),
      discipline: disciplineFromCourse(String(r.course ?? "").trim()) || String(r.discipline ?? "").trim(),
      students: Array.isArray(r.students)
        ? (r.students as unknown[]).map(String).filter(Boolean)
        : [],
      teamId: r.teamId ? String(r.teamId).trim() : null,
      // Admin-only per-semester team roles + PD link (cleaned in addProject).
      sparkProgramLead: runStr(r.sparkProgramLead),
      pm: runStr(r.pm),
      tpm: runStr(r.tpm),
      seniorAdvisor: runStr(r.seniorAdvisor),
      techAdvisor: runStr(r.techAdvisor),
      eir: runStr(r.eir),
      eirIsInstructor: r.eirIsInstructor === true,
      classInstructors: Array.isArray(r.classInstructors)
        ? (r.classInstructors as unknown[]).map((s) => String(s).trim()).filter(Boolean)
        : [],
      pdUrl: runStr(r.pdUrl),
    }))
    .filter((r) => r.term && r.course);

  if (!str("title")) {
    return Response.json({ error: "Missing required: title" }, { status: 400 });
  }
  let aliases: string[] = [];
  if (body.aliases !== undefined) {
    const a = parseAliases(body.aliases);
    if ("error" in a) return Response.json({ error: a.error }, { status: 400 });
    aliases = a.aliases;
  }
  if (!runs.length) {
    return Response.json(
      { error: "At least one run with term, course, and discipline is required" },
      { status: 400 }
    );
  }

  const project: NewProject = {
    id: `${slugify(str("title"))}-${Date.now().toString(36)}`,
    title: str("title"),
    blurb: str("blurb"),
    clientType: str("clientType"),
    partner: str("partner"),
    contact: str("contact") || null,
    contacts,
    tech: arr("tech"),
    aliases, // normalised against the title in addProject
    images: arr("images"), // S3 object keys
    runs,
    repoUrl: str("repoUrl") || null,
    prodUrl: str("prodUrl") || null,
    featured: false,
    published: typeof body.published === "boolean" ? body.published : true,
    custom: true,
    // Ownership comes from the signed-in admin, NEVER from the request. A
    // client-supplied owner_org would let anyone create projects owned by the
    // other team. addProject also derives `surfaces` from this, so a CDS admin's
    // project lands in the CDS gallery rather than defaulting to Spark's.
    ownerOrg: g.actor.org,
    // A brand-new project is scoped before it is worked on, so default to
    // 'pending' — but let the create form say otherwise, since projects are often
    // entered mid-semester when work is already under way. addProject validates it.
    status: typeof body.status === "string" ? body.status : "pending",
    // Fail-closed in addProject if absent/unknown. A newly created project is never
    // put straight on the public gallery from here — the create form offers draft or
    // ready, and opting in is a separate deliberate action.
    visibility: typeof body.visibility === "string" ? body.visibility : undefined,
  };

  // Same publish gate as PATCH: anything that is not stored as a draft needs a
  // description. Without this a blurb-less project is created BU-visible and then
  // every later edit-form save 422s on the PATCH gate. Resolves visibility exactly
  // as addProject does, so the gate judges what will actually be stored.
  const storedVisibility = VISIBILITIES.includes((project.visibility ?? "") as never)
    ? project.visibility
    : project.published === true
      ? "internal"
      : "hidden";
  if (storedVisibility !== "hidden") {
    const blockers = publishBlockers({ blurb: project.blurb, runs });
    if (blockers.length) {
      return Response.json(
        { error: `Cannot publish: missing ${blockers.join(", ")}. Add it, or set Visibility to Draft.` },
        { status: 422 }
      );
    }
  }

  await addProject(project);
  revalidateTag("projects", { expire: 0 }); // refresh the cached public gallery/detail
  return Response.json({ ok: true, id: project.id });
}
