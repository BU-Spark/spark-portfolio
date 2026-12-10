// The public project page renders only public fields, even when handed a record
// that (wrongly) carries admin-only ones. The public projection strips them first
// (lib/db.ts rowToProject); this is the second line.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ProjectView from "./ProjectView";
import type { Project } from "@/lib/types";

const project: Project = {
  id: "bus-equity",
  title: "City of Boston: Bus Equity",
  blurb: "Which Boston neighbourhoods wait longest for a bus?",
  partner: "City of Boston",
  clientType: "Government",
  tech: ["Python"],
  topics: ["Transit"],
  repoUrl: "javascript:alert(1)",
  prodUrl: "https://bus-equity.example.org",
  contacts: [{ name: "Contact Person", email: "contact@boston.gov" } as never],
  driveUrl: "https://drive.google.com/secret-folder",
  pdUrl: "https://docs.google.com/secret-pd",
  visibility: "internal",
  runs: [
    {
      term: "Fall 2026",
      course: "DS519",
      discipline: "Data Science",
      students: ["Student Name"],
      teamId: "TEAM-SECRET-42",
      pm: "Pm Person",
      presentationUrl: "https://slides.example.org",
    },
  ],
};

describe("ProjectView", () => {
  const html = renderToStaticMarkup(<ProjectView project={project} viewerEmail="viewer@bu.edu" />);

  it("never renders admin-only fields", () => {
    for (const secret of ["Student Name", "TEAM-SECRET-42", "Pm Person", "contact@boston.gov", "Contact Person", "secret-folder", "secret-pd"]) {
      expect(html).not.toContain(secret);
    }
  });

  it("drops a non-http repository link and shows the request line instead", () => {
    expect(html).not.toContain("javascript:");
    expect(html).toContain("Code available on request");
    expect(html).toContain("Live site or demo ↗");
  });

  it("tags a BU-visible project for a signed-in viewer", () => {
    expect(html).toContain("Not public yet");
    expect(html).toContain("By semester");
    expect(html).toContain("Final report: not yet");
  });
});
