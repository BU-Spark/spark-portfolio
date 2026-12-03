import { describe, it, expect } from "vitest";
import { parseTechStack, cleanTechNote, PD_SECTION_HEADINGS } from "./tech";
import { extractTechStack } from "./gdocs";

describe("parseTechStack", () => {
  it("clean bullet list → one tag per item (PD Image #5)", () => {
    const r = parseTechStack("* ArcGIS\n* Python");
    expect(r.tags).toEqual(["ArcGIS", "Python"]);
    expect(r.mode).toBe("list");
    expect(r.raw).toContain("ArcGIS");
  });

  it("prose inside a bullet → dictionary match, not the whole sentence (Image #4)", () => {
    const r = parseTechStack(
      "- Client prefer R but okay with Python (the FA25 team worked with Python)"
    );
    expect(r.tags).toEqual(["Python", "R"]); // dictionary order: Python before R
    expect(r.mode).toBe("prose");
    // The raw nuance is preserved for the admin note.
    expect(r.raw).toMatch(/prefer R/);
  });

  it("comma-separated tags on one line are split", () => {
    const r = parseTechStack("Python, R, SQL");
    expect(r.tags).toEqual(["Python", "R", "SQL"]);
    expect(r.mode).toBe("list");
  });

  it("does NOT split a comma'd sentence into junk tags", () => {
    const r = parseTechStack(
      "We used Python, mostly because the client was comfortable with it."
    );
    expect(r.tags).toEqual(["Python"]);
    expect(r.mode).toBe("prose");
  });

  it("multi-word literal tags survive (Power BI, scikit-learn)", () => {
    const r = parseTechStack("• Power BI\n• scikit-learn\n• Tableau");
    expect(r.tags).toEqual(["Power BI", "scikit-learn", "Tableau"]);
  });

  it("strips trailing parenthetical notes from literal tags", () => {
    const r = parseTechStack("• Python (preferred)\n• ArcGIS");
    expect(r.tags).toEqual(["Python", "ArcGIS"]);
  });

  it("dedupes case-insensitively", () => {
    const r = parseTechStack("• Python\n• python\n• PYTHON");
    expect(r.tags).toEqual(["Python"]);
  });

  it("empty / whitespace cell → empty mode, no tags", () => {
    expect(parseTechStack("   ").mode).toBe("empty");
    expect(parseTechStack("").tags).toEqual([]);
  });

  it("does not match single 'R' inside other words", () => {
    const r = parseTechStack("This project relates to research and reporting.");
    expect(r.tags).not.toContain("R");
  });

  it("mixed list: clean tags + a prose line both contribute", () => {
    const r = parseTechStack(
      "* ArcGIS\n* The team will likely also use Python for ETL"
    );
    expect(r.tags).toContain("ArcGIS");
    expect(r.tags).toContain("Python");
  });
});

describe("PD noise (contact table, headings, template)", () => {
  const contact = [
    "Role", "First Name", "Last Name", "Email",
    "EIR", "Jane", "Doe", "jane@bu.edu",
    "Teammate – DS", "Sam", "Lee", "sam@bu.edu",
    "Program Lead", "Alex", "Kim", "alex@client.org",
    "________________",
    "Tab 2",
    "Client Meeting Template Date: Attendance:",
  ].join("\n");

  it("contact table after real tech yields only the real tech, and the note stops before it", () => {
    const r = parseTechStack(`• Python\n• React\n${contact}`);
    expect(r.tags).toEqual(["Python", "React"]);
    expect(r.raw).toBe("• Python\n• React");
    expect(r.raw).not.toMatch(/@|Role|Meeting/);
  });

  it("stops the tech note at meeting notes even without a contact table", () => {
    expect(cleanTechNote("Python\nMeeting 6: talked to client\nJane")).toBe("Python");
    expect(cleanTechNote("Python\nQuick recap\nstuff")).toBe("Python");
  });

  it("through extractTechStack: doc with contact table after the tech cell", () => {
    const doc = `Preferred Tech Stack\nArcGIS, Python\n${contact}`;
    const r = parseTechStack(extractTechStack(doc));
    expect(r.tags).toEqual(["ArcGIS", "Python"]);
    expect(r.raw).not.toMatch(/jane@bu\.edu/);
  });

  it("unfilled template example 'e.g. Tableau, PowerBI' yields nothing", () => {
    const r = parseTechStack(
      "List of tools/ tech stack preferred by client e.g. Tableau, PowerBI, Flourish, etc."
    );
    expect(r.tags).toEqual([]);
    expect(r.raw).toBe("");
    expect(parseTechStack("e.g. Tableau, PowerBI").tags).toEqual([]);
  });

  it("drops template instructions and comment anchors from the note", () => {
    const r = parseTechStack(
      "If a client works with a specific tech stack or programs, please list here\n/ Design System[b]\n[b]\nFigma[a]\nInclude links to recommended libraries"
    );
    expect(r.raw).toBe("Figma");
    expect(r.tags).toEqual(["Figma"]);
  });

  it("drops the template sentence that follows the 'please list here' instruction", () => {
    const tpl =
      "In most cases, the client will not have this and our tech stake will be based on both (a) Spark! Tech Stack and (b) recommendations emerging from research on what approach makes most sense given client budget and capacity";
    expect(cleanTechNote(`If a client works with a specific tech stack or programs, please list here.\n${tpl}`)).toBe("");
    expect(cleanTechNote(`• ${tpl.toUpperCase()}\n• Python`)).toBe("• Python");
  });

  it("drops lone placeholder lines from the note", () => {
    expect(cleanTechNote("(Confirm with Client)")).toBe("");
    expect(cleanTechNote("* TBD")).toBe("");
    expect(cleanTechNote("• TBD")).toBe("");
    expect(cleanTechNote("• Python\n• TBD\n(confirm with client)\n• R")).toBe("• Python\n• R");
    // Only a WHOLE-line placeholder goes; prose that mentions one stays.
    expect(cleanTechNote("Python (confirm with client)")).toBe("Python (confirm with client)");
    expect(cleanTechNote("Database TBD")).toBe("Database TBD");
  });

  it("a note that is only a template header and stray punctuation is empty", () => {
    expect(cleanTechNote("/ Design System\n\t.\n\tData")).toBe("");
    expect(parseTechStack("/ Design System\n\t.\n\tData")).toEqual({ tags: [], raw: "", mode: "empty" });
    // "Data" inside a real line, or heading a list of sources, is untouched.
    expect(cleanTechNote("• Python\n• Data Studio")).toBe("• Python\n• Data Studio");
    expect(cleanTechNote("Data:\n• Census ACS\nTools:\n• Python")).toBe("Data:\n• Census ACS\nTools:\n• Python");
  });

  it("keeps a 'Questions' section and whatever follows it", () => {
    // Real cells carry project questions here, sometimes with more stack after them.
    const note = "• Python\n• R\nQuestions:\n• AWS or on-prem?\nFrontend\n• React";
    expect(cleanTechNote(note)).toBe(note);
  });

  it("'Python, Jupyter Notebooks' splits into two tags", () => {
    expect(parseTechStack("Python, Jupyter Notebooks").tags).toEqual(["Python", "Jupyter Notebooks"]);
    expect(parseTechStack("• Python, Jupyter Notebooks (for EDA)").tags).toEqual([
      "Python",
      "Jupyter Notebooks",
    ]);
  });

  it("rejects section headings and bare junk", () => {
    const r = parseTechStack([...PD_SECTION_HEADINGS, "TBD", "Data", "See Figma", "PM", "React"].join("\n"));
    expect(r.tags).toEqual(["React"]);
  });

  it("strips trailing qualifiers and stray punctuation", () => {
    expect(parseTechStack("• SQL if needed\n• Python )").tags).toEqual(["SQL", "Python"]);
  });
});

describe("cleanTechNote: template lines and trailing sections (2026-12-03 sweep)", () => {
  it("drops template prompts and logistics lines found in real PDs", () => {
    expect(cleanTechNote("• Python\nAny branding or design assets the students need? (logo, colors, etc)")).toBe("• Python");
    expect(cleanTechNote("• Current brand guidelines, marketing strategies\n• Figma")).toBe("• Figma");
    expect(cleanTechNote("• Please speak with Professor X for guidance\n• R")).toBe("• R");
    expect(cleanTechNote("• Python, Excel, PowerBI\nBU access to Power BI (Windows Only)")).toBe("• Python, Excel, PowerBI");
    expect(cleanTechNote("React\nNOTE: client owns the repo")).toBe("React");
  });

  it("cuts at an old-template section that is never tech", () => {
    expect(cleanTechNote("• Pandas\nProblem to be solved\nI run a small lab and")).toBe("• Pandas");
    expect(cleanTechNote("• Python\nSuggested steps:\n1. Scrape the site")).toBe("• Python");
  });
});
