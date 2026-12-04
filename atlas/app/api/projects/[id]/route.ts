// Single-project admin API.
//   GET    → full record (incl. admin-only students/teamId) for the edit form
//   PATCH  → partial update of project-level fields + runs
//   DELETE → remove the project
// GET is any admin (reads are shared so mis-filed projects get noticed); PATCH and
// DELETE require the project's owning team. Moving a project between teams is
// super-only and handled as its own branch, not as a patch field.
import { revalidateTag } from "next/cache";
import { requireAdmin, requireProject, requireSuper } from "@/lib/actor";
import {
  getGallerySettings,
  getProjectAdmin,
  getProjectOrgs,
  removeProject,
  setProjectOwnerOrg,
  updateProject,
  type ProjectPatch,
} from "@/lib/db";
import { ORGS } from "@/lib/authz";
import type { Run } from "@/lib/types";
import {
  disciplineFromCourse,
  SURFACE_KEYS,
  PROJECT_STATUSES,
  VISIBILITIES,
} from "@/lib/data";
import { parseAliases, publishBlockers } from "@/lib/project";
import { canonicalTerm } from "@/lib/semester";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // Any admin: the record carries ownerOrg so the edit form can render itself
  // read-only for another team's project rather than 403-ing the whole page.
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { id } = await params;
  const project = await getProjectAdmin(id);
  if (!project) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ project });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const g = await requireProject(id);
  if (!g.ok) return g.res;
  // requireProject skips the lookup for supers, and updateProject is a bare
  // UPDATE — so without this a super's PATCH on a missing id answered ok.
  if (g.actor.isSuper && !(await getProjectOrgs([id])).has(id)) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }

  const patch: ProjectPatch = {};
  if (typeof body.title === "string") patch.title = body.title.trim();
  if (typeof body.blurb === "string") patch.blurb = body.blurb.trim();
  if (typeof body.partner === "string") patch.partner = body.partner.trim();
  if (body.contact !== undefined)
    patch.contact = body.contact ? String(body.contact).trim() : null;
  // Admin-only contacts: [{name, email, role?}]. Cleaning/blank-drop happens in updateProject.
  if (Array.isArray(body.contacts))
    patch.contacts = (body.contacts as Record<string, unknown>[]).map((c) => ({
      name: String(c?.name ?? "").trim(),
      email: String(c?.email ?? "").trim(),
      role: String(c?.role ?? "").trim().slice(0, 80),
    }));
  if (typeof body.clientType === "string") patch.clientType = body.clientType.trim();
  if (Array.isArray(body.tech))
    patch.tech = (body.tech as unknown[]).map(String).filter(Boolean);
  if (Array.isArray(body.images))
    patch.images = (body.images as unknown[]).map(String).filter(Boolean);
  if (body.repoUrl !== undefined)
    patch.repoUrl = body.repoUrl ? String(body.repoUrl).trim() : null;
  if (body.prodUrl !== undefined)
    patch.prodUrl = body.prodUrl ? String(body.prodUrl).trim() : null;
  if (typeof body.codePrivate === "boolean") patch.codePrivate = body.codePrivate;
  // These render as public hrefs, so only accept http(s) — never javascript:/data:.
  const httpOk = (u: string) => /^https?:\/\//i.test(u.trim());
  // The client ORG's website (hyperlinked on the public page).
  if (body.clientUrl !== undefined) {
    const u = body.clientUrl ? String(body.clientUrl).trim() : "";
    patch.clientUrl = u && httpOk(u) ? u : null;
  }
  // Final presentation / report (public links on the project page).
  for (const k of ["presentationUrl", "reportUrl"] as const) {
    if (body[k] === undefined) continue;
    const u = body[k] ? String(body[k]).trim() : "";
    patch[k] = u && httpOk(u) ? u : null;
  }
  // "About the client" blurb — plain text, rendered in an expandable dropdown.
  if (body.clientDesc !== undefined)
    patch.clientDesc = body.clientDesc ? String(body.clientDesc).trim() : null;
  // Which galleries this project surfaces on — whitelist to known keys; never
  // let it be emptied to nothing (default back to Spark so it stays visible).
  //
  // Deliberately NOT super-gated. surfaces is visibility, not authority: adding
  // the other gallery grants that team nothing, since editing is governed by
  // owner_org. Gating it would force every "show this on /cds too" through a super
  // admin for no security gain — and cross-tagging is exactly how the existing 23
  // dual-surface projects came to be.
  if (Array.isArray(body.surfaces)) {
    const s = (body.surfaces as unknown[]).map(String).filter((v) => SURFACE_KEYS.includes(v));
    patch.surfaces = s.length ? [...new Set(s)] : ["spark"];
  }
  // Visibility: hidden | internal | public. Validated so an unknown value is a clean
  // 400 rather than a CHECK-constraint 500. updateProject keeps the legacy `published`
  // boolean in step, so callers must send one or the other, never both.
  if (body.visibility !== undefined) {
    const next = String(body.visibility).trim();
    if (!VISIBILITIES.includes(next as never)) {
      return Response.json({ error: "Unknown visibility." }, { status: 400 });
    }
    patch.visibility = next;
  }
  // Pipeline state. Validated against the vocabulary so an unknown value is a
  // clean 400 rather than a CHECK-constraint 500. Not super-gated and not tied to
  // `published`: marking work complete is not a visibility decision, and a complete
  // project can legitimately stay unpublished while it waits for a screenshot.
  if (body.status !== undefined) {
    const next = String(body.status).trim();
    if (!PROJECT_STATUSES.includes(next as never)) {
      return Response.json({ error: "Unknown project status." }, { status: 400 });
    }
    patch.status = next;
  }
  if (Array.isArray(body.topics)) {
    const topics = [...new Set((body.topics as unknown[]).map((t) => String(t).trim()).filter(Boolean))];
    // Topics come from the admin-editable list in Settings (so not a DB CHECK).
    // A topic already on the project stays allowed, so removing one from Settings
    // never blocks unrelated edits to projects that still carry it.
    const [settings, current] = await Promise.all([getGallerySettings(), getProjectAdmin(id)]);
    // Case-insensitive, stored in the Settings spelling ("criminal justice…" → "Criminal Justice…").
    const allowed = new Map([...(current?.topics ?? []), ...(settings.topics ?? [])].map((t) => [t.toLowerCase(), t]));
    const unknown = topics.filter((t) => !allowed.has(t.toLowerCase()));
    if (unknown.length) {
      return Response.json(
        { error: `Unknown topic: ${unknown.join(", ")}. Topics come from Admin → Settings.` },
        { status: 400 }
      );
    }
    patch.topics = [...new Set(topics.map((t) => allowed.get(t.toLowerCase())!))];
  }
  // Alternate names. Validated here; trimmed/deduped against the title in updateProject.
  if (body.aliases !== undefined) {
    const a = parseAliases(body.aliases);
    if ("error" in a) return Response.json({ error: a.error }, { status: 400 });
    patch.aliases = a.aliases;
  }
  if (Array.isArray(body.datasets))
    patch.datasets = (body.datasets as Record<string, unknown>[])
      .map((d) => ({
        label: String(d?.label ?? "").trim(),
        url: String(d?.url ?? "").trim(),
      }))
      // Keep named datasets; a URL is optional but if present must be http(s)
      // (renders as a public href, so block javascript:/data:).
      .filter((d) => d.label && (!d.url || httpOk(d.url)));
  // Admin-only Google Drive folder link (empty → null so it can be cleared).
  if (body.driveUrl !== undefined)
    patch.driveUrl = body.driveUrl ? String(body.driveUrl).trim() : null;
  // Admin-only raw tech-stack note.
  if (body.techNote !== undefined)
    patch.techNote = body.techNote ? String(body.techNote).trim() : null;
  if (typeof body.blurbLocked === "boolean") patch.blurbLocked = body.blurbLocked;
  // NOTE: team roles + PD link are now PER-SEMESTER — parsed inside each run below,
  // not at the project level. updateProject cleans the role names (drops N/A etc).
  if (typeof body.featured === "boolean") patch.featured = body.featured;
  if (typeof body.published === "boolean") patch.published = body.published;
  if (Array.isArray(body.runs)) {
    const str = (v: unknown): string | null => {
      const s = String(v ?? "").trim();
      return s || null;
    };
    const runs: Run[] = (body.runs as Record<string, unknown>[])
      .map((r) => ({
        term: canonicalTerm(String(r.term ?? "")),
        course: String(r.course ?? "").trim(),
        discipline: disciplineFromCourse(String(r.course ?? "").trim()) || String(r.discipline ?? "").trim(),
        students: Array.isArray(r.students)
          ? (r.students as unknown[]).map(String).filter(Boolean)
          : [],
        teamId: r.teamId ? String(r.teamId).trim() : null,
        // Admin-only per-semester team roles + PD link.
        sparkProgramLead: str(r.sparkProgramLead),
        pm: str(r.pm),
        tpm: str(r.tpm),
        seniorAdvisor: str(r.seniorAdvisor),
        techAdvisor: str(r.techAdvisor),
        eir: str(r.eir),
        eirIsInstructor: r.eirIsInstructor === true,
        classInstructors: Array.isArray(r.classInstructors)
          ? (r.classInstructors as unknown[]).map((s) => String(s).trim()).filter(Boolean)
          : [],
        pdUrl: str(r.pdUrl),
      }))
      .filter((r) => r.term && r.course);
    patch.runs = runs;
  }

  // Server-side publish gate: if the request is enabling publish, verify the
  // merged state (current + patch) has what it needs. Mirrors the client-side
  // canPublish check so direct API calls can't bypass it.
  // Covers BOTH ways of leaving draft: the legacy boolean and an explicit visibility
  // of internal/public. Gating only `published` would let a direct
  // {"visibility":"public"} call put a blurb-less project straight on the gallery.
  if (patch.published === true || (patch.visibility && patch.visibility !== "hidden")) {
    const current = await getProjectAdmin(id);
    if (current) {
      const mergedBlurb = patch.blurb ?? current.blurb ?? "";
      const mergedRuns = patch.runs ?? current.runs ?? [];
      const blockers = publishBlockers({ blurb: mergedBlurb, runs: mergedRuns });
      if (blockers.length) {
        return Response.json(
          { error: `Cannot publish: missing ${blockers.join(", ")}` },
          { status: 422 }
        );
      }
    }
  }

  // Ownership transfer is its own super-only operation, deliberately kept OUT of
  // ProjectPatch: that interface is also consumed by the PD importer and the inbox
  // merge path, so an ownership field on it would be a bypass with two existing
  // callers.
  //
  // Authorized and validated up here so a rejected transfer changes nothing, but
  // APPLIED last. The two writes share no transaction, so ordering decides which
  // half can be left stranded: transferring first means a throw in updateProject
  // leaves the project sitting in its new team with the old field values, a 500
  // that gives the caller no hint the move landed, and no revalidateTag. Patching
  // first means the same failure simply leaves ownership untouched.
  let nextOrg: string | null = null;
  if (body.ownerOrg !== undefined) {
    const sg = await requireSuper();
    if (!sg.ok) return sg.res;
    nextOrg = String(body.ownerOrg).trim();
    if (!ORGS.includes(nextOrg as never)) {
      return Response.json({ error: "Unknown team." }, { status: 400 });
    }
  }

  await updateProject(id, patch);
  if (nextOrg) await setProjectOwnerOrg(id, nextOrg);
  revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const g = await requireProject(id);
  if (!g.ok) return g.res;
  await removeProject(id);
  revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true });
}
