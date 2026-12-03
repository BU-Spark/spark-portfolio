import { describe, it, expect } from "vitest";
import { pdFillSuggestions, type PdFillValues } from "./pd-fill";

const EMPTY: PdFillValues = { blurb: "", tech: [], techNote: "", repoUrl: "" };
const PD: PdFillValues = {
  blurb: "Acme wants a public data portal so residents can explore neighbourhood statistics.",
  tech: ["React", "PostgreSQL"],
  techNote: "• React\n• PostgreSQL",
  repoUrl: "https://github.com/BU-Spark/acme-portal",
};

describe("pdFillSuggestions", () => {
  it("suggests every field the PD has, with current → PD", () => {
    const s = pdFillSuggestions({ ...EMPTY, blurb: "old" }, PD);
    expect(s.map((x) => x.field)).toEqual(["blurb", "tech", "techNote", "repoUrl"]);
    expect(s[0]).toMatchObject({ current: "old", value: PD.blurb, held: [], same: false });
  });

  it("skips fields the PD has no value for", () => {
    expect(pdFillSuggestions(EMPTY, EMPTY)).toEqual([]);
    expect(pdFillSuggestions(EMPTY, { ...EMPTY, techNote: "• Python" }).map((x) => x.field)).toEqual(["techNote"]);
  });

  it("offers a repo only when it is an http(s) GitHub repo URL", () => {
    const repo = (u: string) => pdFillSuggestions(EMPTY, { ...EMPTY, repoUrl: u });
    expect(repo("https://gitlab.com/a/b")).toEqual([]);
    expect(repo("ftp://github.com/a/b")).toEqual([]);
    expect(repo("https://github.com/a")).toEqual([]);
    expect(repo("http://github.com/a/b")).toHaveLength(1);
  });

  it("carries syncHolds reasons: blurb holds on the blurb, tech holds on note and tags", () => {
    const s = pdFillSuggestions(EMPTY, {
      ...PD,
      blurb: "We build a tool. Email jane@example.org with questions.",
      techNote: "DATABASE_URL=postgresql://u:secret@db.proxy.example.net:5432/x",
    });
    const by = Object.fromEntries(s.map((x) => [x.field, x.held.length]));
    expect(by).toEqual({ blurb: 1, tech: 1, techNote: 1, repoUrl: 0 });
  });

  it("flags values the form already holds", () => {
    const s = pdFillSuggestions({ ...PD, tech: ["React", "PostgreSQL"] }, PD);
    expect(s.every((x) => x.same)).toBe(true);
  });
});
