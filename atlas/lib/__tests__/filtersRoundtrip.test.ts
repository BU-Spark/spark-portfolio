import { describe, expect, it } from "vitest";
import { parseFilterParams, serializeFilterParams, type InitialFilters } from "@/lib/filters";
import { SPARK_TOPICS } from "@/lib/data";

/**
 * Mimics how Next.js populates `searchParams` from a URL query string:
 * a key appearing once becomes `string`, appearing multiple times becomes `string[]`.
 */
function toNextSearchParams(params: URLSearchParams): Record<string, string | string[] | undefined> {
  const reparsed = new URLSearchParams(params.toString());
  const out: Record<string, string | string[] | undefined> = {};
  for (const key of new Set(reparsed.keys())) {
    const all = reparsed.getAll(key);
    out[key] = all.length > 1 ? all : all[0];
  }
  return out;
}

describe("filter URL serialization & parsing roundtrip", () => {
  const commaTopics = SPARK_TOPICS.filter((t) => t.includes(","));

  it("covers all 12 official SPARK_TOPICS including the 6 with commas", () => {
    expect(SPARK_TOPICS).toHaveLength(12);
    expect(commaTopics).toHaveLength(6);
  });

  it("round-trips each of the 12 SPARK_TOPICS individually without comma splitting", () => {
    for (const topic of SPARK_TOPICS) {
      const params = serializeFilterParams({ topics: [topic] });
      const sp = toNextSearchParams(params);
      expect(typeof sp.topic).toBe("string");
      const parsed = parseFilterParams(sp);
      expect(parsed.topics).toEqual([topic]);
    }
  });

  it("round-trips multiple comma-containing topics via repeated query params", () => {
    const selected = [
      "Health, Medicine & Wellbeing",
      "Government, Politics & Public Policy",
      "Media, Technology & Communication",
    ];
    const params = serializeFilterParams({ topics: selected });
    expect(params.getAll("topic")).toEqual(selected);

    const sp = toNextSearchParams(params);
    expect(Array.isArray(sp.topic)).toBe(true);
    const parsed = parseFilterParams(sp);
    expect(parsed.topics).toEqual(selected);
  });

  it("round-trips all 12 SPARK_TOPICS selected simultaneously", () => {
    const params = serializeFilterParams({ topics: SPARK_TOPICS });
    const sp = toNextSearchParams(params);
    const parsed = parseFilterParams(sp);
    expect(parsed.topics).toEqual(SPARK_TOPICS);
  });

  it("round-trips all facets, query, sort, and view together", () => {
    const input: InitialFilters = {
      query: "health equity",
      disciplines: ["UX", "Data Visualization"],
      programs: ["Spark! UX Practicum", "Justice Media Co-Lab"],
      clientTypes: ["Government", "Nonprofit"],
      terms: ["Spring 2026", "Fall 2025"],
      topics: commaTopics,
      sort: "az",
      view: "list",
    };
    const params = serializeFilterParams(input);
    const parsed = parseFilterParams(toNextSearchParams(params));
    expect(parsed).toEqual(input);
  });

  it("omits default sort/view and falls back cleanly on unknown values", () => {
    const params = serializeFilterParams({ sort: "term", view: "grid" });
    expect(params.toString()).toBe("");

    const parsed = parseFilterParams({ sort: "bogus", view: "table" });
    expect(parsed.sort).toBe("term");
    expect(parsed.view).toBe("grid");
    expect(parsed.topics).toEqual([]);
  });
});
