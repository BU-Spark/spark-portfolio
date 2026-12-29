// Filter seed shape + URL-param parsing. Plain module (NO "use client") so the
// server gallery page can call parseFilterParams while the client useFilters
// hook reuses the same type.

export interface InitialFilters {
  query?: string;
  disciplines?: string[];
  programs?: string[];
  clientTypes?: string[];
  terms?: string[];
  topics?: string[];
  sort?: "term" | "az";
  view?: "grid" | "list";
}

// Parse Next.js searchParams (string | string[] | undefined per key) into the
// seed shape. Multi-value facets use repeated query params (?topic=A&topic=B)
// so values containing commas (e.g. "Health, Medicine & Wellbeing") round-trip
// intact; unknown sort/view values fall back.
export function parseFilterParams(
  sp: Record<string, string | string[] | undefined>
): InitialFilters {
  const one = (v: string | string[] | undefined): string =>
    Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
  // Repeated params (?topic=A&topic=B) never split on commas so topics containing
  // commas (e.g. "Health, Medicine & Wellbeing") stay intact. For legacy
  // bookmarked URLs on comma-free facets (?discipline=UX,Data+Viz), still split.
  const list = (v: string | string[] | undefined, allowCommaSplit = false): string[] => {
    if (v === undefined) return [];
    const raw = Array.isArray(v) ? v : allowCommaSplit ? v.split(",") : [v];
    return [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
  };
  const sortRaw = one(sp.sort);
  const viewRaw = one(sp.view);
  return {
    query: one(sp.q) || undefined,
    disciplines: list(sp.discipline, true),
    programs: list(sp.program, true),
    clientTypes: list(sp.clientType, true),
    terms: list(sp.term, true),
    topics: list(sp.topic, false),
    sort: sortRaw === "az" ? "az" : "term",
    view: viewRaw === "list" ? "list" : "grid",
  };
}

// Serialize filter/sort/view state to URLSearchParams using repeated keys for
// multi-value facets so values with commas round-trip cleanly.
export function serializeFilterParams(filters: InitialFilters): URLSearchParams {
  const params = new URLSearchParams();
  const q = filters.query?.trim();
  if (q) params.set("q", q);
  for (const v of filters.disciplines ?? []) if (v) params.append("discipline", v);
  for (const v of filters.programs ?? []) if (v) params.append("program", v);
  for (const v of filters.clientTypes ?? []) if (v) params.append("clientType", v);
  for (const v of filters.terms ?? []) if (v) params.append("term", v);
  for (const v of filters.topics ?? []) if (v) params.append("topic", v);
  if (filters.sort && filters.sort !== "term") params.set("sort", filters.sort);
  if (filters.view && filters.view !== "grid") params.set("view", filters.view);
  return params;
}
