import { describe, expect, it } from "vitest";
import { applyChoices, hasProjectColumn, mapHeaders, parseCSV, parseLines, parseRows } from "./csv";

describe("CSV header mapping", () => {
  it("imports the PM tracker's own export", () => {
    const csv =
      "Project,Organization,Course/Track,GFolder,PD Links,GitHub,PM,Description\n" +
      "Food Map,City of Boston,DS539: DS Practicum,https://drive.google.com/x,https://docs.google.com/document/d/1,https://github.com/a/b,Ana,text\n";
    const raw = parseCSV(csv);
    const keys = mapHeaders(raw[0]);
    expect(keys).toEqual(["project", "client", "course", "gfolder", "pdUrl", "github", "pm", null]);
    expect(parseRows(raw)).toEqual([
      {
        project: "Food Map",
        client: "City of Boston",
        course: "DS539",
        gfolder: "https://drive.google.com/x",
        pdUrl: "https://docs.google.com/document/d/1",
        github: "https://github.com/a/b",
        pm: "Ana",
      },
    ]);
  });

  it("prefers the earliest synonym, not the earliest column", () => {
    expect(mapHeaders(["Client(s) Name & Email", "Organization"])).toEqual([null, "client"]);
  });

  it("reads the name from the PD chip label when there is no Project column", () => {
    const raw = [["PD Links", "PM"], ["D4 App: UX/SE SP'25 Project Description", "Bo"]];
    expect(hasProjectColumn(mapHeaders(raw[0]))).toBe(true);
    expect(parseRows(raw)).toEqual([{ project: "D4 App", pm: "Bo" }]);
  });

  it("flags a file with no project column", () => {
    expect(hasProjectColumn(mapHeaders(["Name", "PM"]))).toBe(false);
  });

  it("maps a column the admin chose, never onto a field another column holds", () => {
    const raw = [["Name", "Staff POC", "PM", "Notes"], ["Food Map", "M. Chen", "Ana", "x"]];
    const keys = applyChoices(mapHeaders(raw[0]), { 0: "project", 1: "pm", 3: "skip" });
    expect(keys).toEqual(["project", null, "pm", null]);
    expect(hasProjectColumn(keys)).toBe(true);
    expect(parseLines(raw, keys)).toEqual([{ row: { project: "Food Map", pm: "Ana" }, line: 2 }]);
  });
});
