// Gallery settings — the admin-editable discipline/client-type vocabularies and
// which facets show in the sidebar.
//   GET  → current settings (public; the gallery + admin forms read it)
//   PUT  → save settings (admin session required)
import { revalidateTag } from "next/cache";
import { requireAdmin, requireSuper } from "@/lib/actor";
import { getGallerySettings, saveGallerySettings, getProgramLeads } from "@/lib/db";
import { cleanProgramLeads } from "@/lib/closeout";
import { cleanCourseNames } from "@/lib/data";
import type { GallerySettings } from "@/lib/types";

export async function GET(req: Request) {
  // Program leads (names + emails) are staff data, so they are never in the public
  // payload — the editor asks for them separately, signed in.
  if (new URL(req.url).searchParams.has("programLeads")) {
    const g = await requireAdmin();
    if (!g.ok) return g.res;
    return Response.json({ programLeads: await getProgramLeads() });
  }
  return Response.json(await getGallerySettings());
}

export async function PUT(req: Request) {
  // The vocabulary is shared by both galleries, so editing it is cross-org by
  // definition. GET stays public — the gallery reads facet names on every render.
  const g = await requireSuper();
  if (!g.ok) return g.res;

  let body: Partial<GallerySettings>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }

  // Sanitize: trim, drop blanks, de-dupe; coerce facet flags to booleans.
  const clean = (arr: unknown): string[] =>
    Array.isArray(arr)
      ? Array.from(
          new Set(
            arr.map((x) => String(x).trim()).filter((x) => x.length > 0)
          )
        )
      : [];

  // An explicitly emptied vocabulary can't be stored: getGallerySettings reads an
  // empty list back as the built-in defaults. Refuse it rather than report
  // "saved" and have the removed values reappear.
  const lists = { disciplines: "Disciplines", clientTypes: "Client types", programs: "Programs", topics: "Topics" } as const;
  for (const [k, label] of Object.entries(lists)) {
    const v = body[k as keyof typeof lists];
    if (v !== undefined && clean(v).length === 0) {
      return Response.json({ error: `${label} can't be empty; keep at least one value` }, { status: 400 });
    }
  }

  // Absent → keep what's stored. The main settings form never sends this field
  // (GET never returns it), so its saves cannot overwrite the leads editor's.
  let programLeads: NonNullable<GallerySettings["programLeads"]>;
  if (body.programLeads !== undefined) {
    const r = cleanProgramLeads(body.programLeads);
    if ("error" in r) return Response.json({ error: r.error }, { status: 400 });
    programLeads = r.leads;
  } else {
    programLeads = await getProgramLeads();
  }

  const current = await getGallerySettings();
  const next: GallerySettings = {
    disciplines: clean(body.disciplines).length
      ? clean(body.disciplines)
      : current.disciplines,
    clientTypes: clean(body.clientTypes).length
      ? clean(body.clientTypes)
      : current.clientTypes,
    programs: clean(body.programs).length ? clean(body.programs) : current.programs,
    topics: clean(body.topics).length ? clean(body.topics) : current.topics,
    facetOrder:
      Array.isArray(body.facetOrder) && body.facetOrder.length
        ? (body.facetOrder.filter((k) =>
            ["discipline", "topic", "program", "clientType", "term"].includes(String(k)),
          ) as GallerySettings["facetOrder"])
        : current.facetOrder,
    showFacets: {
      discipline: Boolean(body.showFacets?.discipline ?? current.showFacets.discipline),
      topic: Boolean(body.showFacets?.topic ?? current.showFacets.topic),
      program: Boolean(body.showFacets?.program ?? current.showFacets.program),
      clientType: Boolean(body.showFacets?.clientType ?? current.showFacets.clientType),
      term: Boolean(body.showFacets?.term ?? current.showFacets.term),
    },
    // Settings → Lists → Programs. Cleaned so only real overrides of the built-in
    // names are stored; absent → keep what's stored.
    courseNames:
      body.courseNames !== null &&
      typeof body.courseNames === "object" &&
      !Array.isArray(body.courseNames)
        ? cleanCourseNames(body.courseNames)
        : current.courseNames,
    intro:
      body.intro && typeof body.intro === "object"
        ? {
            eyebrow: String(body.intro.eyebrow ?? current.intro?.eyebrow ?? "").trim(),
            heading: String(body.intro.heading ?? current.intro?.heading ?? "").trim(),
            body: String(body.intro.body ?? current.intro?.body ?? "").trim(),
          }
        : current.intro,
    heroStats: Array.isArray(body.heroStats)
      ? body.heroStats.map((s) => {
          const raw = (s as { value?: unknown })?.value;
          const value =
            raw === "" || raw == null || !Number.isFinite(Number(raw))
              ? undefined
              : Number(raw);
          return {
            show: Boolean(s?.show),
            metric: s?.metric === "students" ? ("students" as const) : ("projects" as const),
            text: String(s?.text ?? "").trim(),
            ...(value === undefined ? {} : { value }),
          };
        })
      : current.heroStats,
    thumbBadge: ["discipline", "course", "program"].includes(String(body.thumbBadge))
      ? (body.thumbBadge as GallerySettings["thumbBadge"])
      : current.thumbBadge,
    programLeads,
  };

  await saveGallerySettings(next);
  revalidateTag("gallery-settings", { expire: 0 });
  revalidateTag("projects", { expire: 0 }); // discipline/clientType vocab affects gallery facets
  // Leads left out of the echo for the same reason GET leaves them out.
  return Response.json({ ok: true, settings: { ...next, programLeads: undefined } });
}
