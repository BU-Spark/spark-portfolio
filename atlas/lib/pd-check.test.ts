// Fixtures are hand-written in the shape of the Google Docs plain-text export
// (BOM, tab-led table cells). All names and emails are fictional.
import { describe, it, expect } from "vitest";
import { parsePdHeader, checkPd, judgePdFields, parsePd, quote, fixListText, syncHolds } from "./pd-check";

const HEADER = "﻿Acme Foundation: Data Portal\nSpring 2026 SWE Project Description\nSPARK – CDS – COURSE/TRACK: DS519 \nLink to Notion Here\n________________\n\n";
const DESC =
  "Client Name and Description\nAcme Foundation is a nonprofit that runs community data programs.\n" +
  "Description \nAcme wants a public data portal so residents can explore neighbourhood statistics without a spreadsheet.\n\n";
const END = "Ideal Output & Final Deliverables\nA deployed web application.\n\n";
const TECH = "Project Details\n\tPreferred Tech Stack\n\t* React\n* PostgreSQL\n\tBackground Readings\n\tNone\n\n";
const row = (role: string, first: string, last: string, email: string) =>
  `\t${role}\n\t${first}\n${first ? "" : "\n"}\t${last}\n${last ? "" : "\n"}\t${email}\n${email ? "" : "\n"}`;
const TABLE = (rows: string) => `Contact Information\nRole \n\tFirst Name\n\tLast Name\n\tEmail\n${rows}`;
const GOOD_ROWS =
  row("Client", "Jane", "Doe", "jane@example.org") +
  row("PM", "John", "Roe", "john@example.org") +
  row("TPM", "Alex", "Poe", "alex@example.org");
const make = (p: Partial<Record<"header" | "desc" | "end" | "tech" | "rows" | "tail", string>> = {}) =>
  (p.header ?? HEADER) + (p.desc ?? DESC) + (p.end ?? END) + (p.tech ?? TECH) + TABLE(p.rows ?? GOOD_ROWS) + (p.tail ?? "");
const codes = (text: string, term = "Spring 2026", extra = {}) =>
  checkPd(text, { term, ...extra }).findings.map((f) => f.code);

describe("parsePdHeader", () => {
  it("reads the real export header (BOM, Client: Project, track, course)", () => {
    expect(parsePdHeader(HEADER)).toEqual({
      title: "Acme Foundation: Data Portal",
      client: "Acme Foundation",
      project: "Data Portal",
      term: "Spring 2026",
      track: "SWE",
      course: "DS519",
    });
  });
  it("skips a leading 'Project Description' line and reads bracketed terms/courses", () => {
    const h = parsePdHeader("Project Description\nBeta Org: Flood Maps\n[Fall 2025] Data Science Project Description\nSPARK – [CDS] – [DS539]\n");
    expect(h).toMatchObject({ title: "Beta Org: Flood Maps", term: "Fall 2025", track: "DS", course: "DS539" });
  });
  it("takes the client from a parenthetical line and normalises DS488/688", () => {
    const h = parsePdHeader("Safety App\n(Example Campus Office)\nSpring 2026 UX Project Description\nSPARK – CDS – COURSE/TRACK: DS488/688\n");
    expect(h).toMatchObject({ title: "Safety App", client: "Example Campus Office", course: "DS488", track: "UX" });
  });
  it("prefixes a bare course number and strips a trailing 'Project Description' from the title", () => {
    const h = parsePdHeader("Gamma Streets Project Description\nSpring 2026 Project Description\nSPARK – CDS – 594\n");
    expect(h).toMatchObject({ title: "Gamma Streets", course: "DS594", track: "DV" });
  });
});

describe("checkPd", () => {
  it("passes a clean PD with only info findings, and previews what Atlas stores", () => {
    const r = checkPd(make(), { term: "Spring 2026" });
    expect(r.verdict).toBe("ok");
    expect(r.findings.every((f) => f.severity === "info")).toBe(true);
    expect(r.fields).toMatchObject({ partner: "Acme Foundation", discipline: "SWE", tech: ["React", "PostgreSQL"] });
    expect(r.fields.blurb).toMatch(/^Acme wants a public data portal/);
    expect(r.fields.roles.pm).toEqual({ name: "John Roe", email: "john@example.org" });
    expect(r.fixList).toBe("");
  });
  it("blocks a PD written for another term (reused old PD)", () => {
    const r = checkPd(make(), { term: "Fall 2026" });
    expect(r.verdict).toBe("fix");
    expect(r.findings[0]).toMatchObject({ code: "term.mismatch", severity: "blocker", quote: "Spring 2026" });
    expect(r.fixList).toContain("[Header]");
  });
  it("blocks a PD with no Description heading, without a duplicate blurb.missing", () => {
    const c = codes(make({ desc: "Client Name and Description\nAcme is a nonprofit.\n\n" }));
    expect(c).toContain("structure.no_description");
    expect(c).not.toContain("blurb.missing");
  });
  it("warns when no end heading bounds the description", () => {
    expect(codes(make({ end: "", tech: "" }))).toContain("structure.no_end");
    expect(codes(make())).not.toContain("structure.no_end");
  });
  it("treats an unassigned PM at the start of term as a warning, never a blocker", () => {
    const r = checkPd(make({ rows: row("Client", "Jane", "Doe", "jane@example.org") + row("PM", "", "", "") }), { term: "Spring 2026" });
    expect(r.verdict).toBe("warn");
    expect(r.findings.find((f) => f.code === "contacts.staff_empty")?.fix).toMatch(/when assigned/);
  });
  it("blocks a PD with no Client row", () => {
    expect(checkPd(make({ rows: row("PM", "John", "Roe", "john@example.org") }), { term: "Spring 2026" }).findings[0].code)
      .toBe("contacts.no_client");
  });
  it("only warns about a missing Client row when no contact table was read, or the text was pasted", () => {
    const pm = make({ rows: row("PM", "John", "Roe", "john@example.org") });
    const f = (t: string, source?: "file" | "paste") =>
      checkPd(t, { term: "Spring 2026", source }).findings.find((x) => x.code === "contacts.no_client")?.severity;
    expect(f(pm, "paste")).toBe("warning");
    expect(f(pm.replace(/contact information/gi, "People"))).toBe("warning");
  });
  it("flags student-facing text, logistics, emails, duplicated paste and comment anchors in the blurb", () => {
    const s = "Students will build a dashboard that tracks every neighbourhood indicator across the city.";
    const c = codes(make({
      desc: `Description\n${s}\n${s}\nWe meet every Wednesday at 9:00am; contact jane@example.org.[a]\n\n`,
    }));
    expect(c).toEqual(expect.arrayContaining([
      "blurb.student_facing", "blurb.logistics", "blurb.email", "blurb.duplicated", "blurb.comment_anchor",
    ]));
  });
  it("notes lines the blurb cleaner trims", () => {
    const r = checkPd(make({ desc: DESC + "Client Note: internal only\nmore notes\n\n" }), { term: "Spring 2026" });
    expect(r.findings.find((f) => f.code === "blurb.trimmed")).toMatchObject({ severity: "info", quote: "Client Note: internal only" });
  });
  it("flags an unfilled tech template prompt (and not also tech.missing)", () => {
    const c = codes(make({ tech: "\tPreferred Tech Stack\n\t* If a client works with a specific tech stack or programs, please list here.\n\tBackground Readings\n" }));
    expect(c).toContain("tech.template");
    expect(c).not.toContain("tech.missing");
  });
  it("flags placeholder, first-name-only, two-people, handle and missing-email contact rows", () => {
    const rows =
      row("Client", "Jane", "Doe", "jane@example.org") +
      row("PM", "Sam", "", "sam@example.org") +
      row("TPM", "Alex", "Poe", "") +
      row("Mentor", "Mentor", "Mentor", "") +
      row("EIR", "jdoe123", "Smith", "j@example.org") +
      "\tClient\n\tAna\nBen\n\tLee\nKim\n\tana@example.org\n";
    const c = codes(make({ rows }));
    expect(c).toEqual(expect.arrayContaining([
      "contacts.first_name_only", "contacts.no_email", "contacts.placeholder", "contacts.handle_in_name", "contacts.two_people",
    ]));
  });
  it("treats N/A cells as blank, not as a person", () => {
    const c = codes(make({ rows: GOOD_ROWS + row("EIR", "N/A", "N/A", "N/A") }));
    expect(c.filter((x) => x.startsWith("contacts."))).toEqual([]);
  });
  it("warns when the client organisation is just the contact person", () => {
    const c = codes(make({ header: HEADER.replace("Acme Foundation: Data Portal", "Jane Doe: Data Portal") }));
    expect(c).toContain("partner.is_person");
  });
  it("checks links: PD link is a folder, repo on a branch, Drive folder found", () => {
    const tail = "\nKey links https://github.com/example/portal/tree/dev and https://drive.google.com/drive/folders/abc123\n";
    const r = checkPd(make({ tail }), { term: "Spring 2026", pdUrl: "https://drive.google.com/drive/folders/zzz" });
    const c = r.findings.map((f) => f.code);
    expect(c).toEqual(expect.arrayContaining(["links.pd_is_folder", "links.drive"]));
    expect(r.fields.repoUrl).toBe("https://github.com/example/portal");
  });
  it("warns on meeting notes from another term but not on pre-semester planning", () => {
    expect(codes(make({ tail: "\nClient Meeting Notes\nDate: Jan 24, 2024\n" }))).toContain("notes.other_term");
    expect(codes(make({ tail: "\nClient Meeting Notes\nNov 5, 2025: kickoff\n" }))).not.toContain("notes.other_term");
  });
  it("flags pasted text as lower fidelity and still reads its contact rows", () => {
    const pasted = make().replace(/\t/g, "");
    const r = checkPd(pasted, { term: "Spring 2026", source: "paste" });
    expect(r.findings.map((f) => f.code)).toContain("input.pasted");
    expect(r.verdict).toBe("ok");
  });
});

describe("judgePdFields", () => {
  it("runs on stored fields without the raw text", () => {
    const f = parsePd(make());
    expect(judgePdFields({ ...f, repoUrl: "https://github.com/example/portal/tree/main" }, { term: "Spring 2026" })
      .map((x) => x.code)).toContain("links.repo_branch");
  });
});

describe("helpers", () => {
  it("caps quotes at 120 chars", () => {
    expect(quote("x".repeat(300))).toHaveLength(120);
  });
  it("fix list leaves out info findings", () => {
    expect(fixListText("T", [{ code: "a", severity: "info", section: "Links", message: "", fix: "" }])).toBe("");
  });
});

describe("syncHolds", () => {
  it("holds a description with an email, logistics, template text or a double paste", () => {
    expect(syncHolds("We build a tool. Email jane@example.org with questions.", "").blurb).toHaveLength(1);
    expect(syncHolds("The team meets every Wednesday at 9:00am at the school.", "").blurb.length).toBeGreaterThan(0);
    const twice = "The project maps every eviction filing in the city since 2019. ";
    expect(syncHolds(twice + twice, "").blurb).toHaveLength(1);
  });

  it("lets ordinary third-person text through, including 'Students will…'", () => {
    expect(syncHolds("Students will build a dashboard that helps the city track repairs.", "• Python").blurb).toEqual([]);
  });

  it("holds a tech note with credentials or contact details", () => {
    expect(syncHolds("", "DATABASE_URL=postgresql://u:secret@db.proxy.example.net:5432/x").tech).toHaveLength(1);
    expect(syncHolds("", "• React\n• Postgres").tech).toEqual([]);
  });
});

describe("logistics rule: credentials, not app features", () => {
  it("does not hold a description of an app with a login screen", () => {
    expect(syncHolds("The app has account creation and login with phone numbers, and a profile page.", "").blurb).toEqual([]);
  });
  it("still holds a description that hands out a password", () => {
    expect(syncHolds("Use the shared account. Password: hunter2 for the dashboard.", "").blurb.length).toBeGreaterThan(0);
  });
});
