import { describe, expect, it } from "vitest";
import { clientTitle, resolveProjectPick } from "./project-title";

describe("clientTitle", () => {
  it("joins client and project", () => {
    expect(clientTitle("Food Pantry Finder", "City of Boston")).toBe("City of Boston: Food Pantry Finder");
  });
  it("keeps the client's brackets and drops a prefix the PM already typed", () => {
    expect(clientTitle("GOSPEL Christian Supremacy Tracker", "[GOSPEL]")).toBe("[GOSPEL]: Christian Supremacy Tracker");
    expect(clientTitle("[gospel] - Hate Tracker", "GOSPEL")).toBe("GOSPEL: Hate Tracker");
  });
  it("keeps a title that is already formatted", () => {
    expect(clientTitle("NOVO MOBILITY: Moto-Taxi Ecosystem", "NOVO MOBILITY")).toBe("NOVO MOBILITY: Moto-Taxi Ecosystem");
  });
  it("does not eat a word that only starts like the client", () => {
    expect(clientTitle("APLLication Tracker", "APLL")).toBe("APLL: APLLication Tracker");
  });
  it("treats | as a separator and keeps a lone leftover word with its name", () => {
    expect(clientTitle("See Jane | Representation Database", "See Jane")).toBe("See Jane: Representation Database");
    expect(clientTitle("UmpScores App", "UmpScores")).toBe("UmpScores: UmpScores App");
  });
  it("shortens BU names to BU and school codes", () => {
    expect(clientTitle("1984 Generative Graphics", "Boston University College of Fine Arts")).toBe("BU CFA: 1984 Generative Graphics");
    expect(clientTitle("Tracker", "Boston University School of Public Health")).toBe("BU SPH: Tracker");
    expect(clientTitle("Survey Analysis", "Boston University Athletics")).toBe("BU Athletics: Survey Analysis");
  });
  it("needs both parts", () => {
    expect(clientTitle("Tracker", "")).toBe("Tracker");
  });
});

describe("resolveProjectPick", () => {
  const ps = [
    { id: "food-finder", title: "City of Boston: Food Finder" },
    { id: "twin-a", title: "Twin" },
    { id: "twin-b", title: "twin" },
    { id: "phase", title: "Mapper (Phase 2)" },
  ];
  it("resolves an id, a datalist pick and a unique title", () => {
    expect(resolveProjectPick("food-finder", ps)?.id).toBe("food-finder");
    expect(resolveProjectPick("City of Boston: Food Finder (food-finder)", ps)?.id).toBe("food-finder");
    expect(resolveProjectPick("  city of boston: food finder ", ps)?.id).toBe("food-finder");
    expect(resolveProjectPick("Mapper (Phase 2)", ps)?.id).toBe("phase");
  });
  it("refuses free text, blanks and ambiguous titles", () => {
    expect(resolveProjectPick("Food Finder", ps)).toBeNull();
    expect(resolveProjectPick("", ps)).toBeNull();
    expect(resolveProjectPick("TWIN", ps)).toBeNull();
  });
});
