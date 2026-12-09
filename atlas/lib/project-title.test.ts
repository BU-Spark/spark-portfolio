import { describe, expect, it } from "vitest";
import { clientTitle, cleanPartner } from "./project-title";

describe("clientTitle", () => {
  it("joins client and project", () => {
    expect(clientTitle("Food Pantry Finder", "City of Boston")).toBe("City of Boston: Food Pantry Finder");
  });
  it("drops a client prefix the PM already typed, brackets included", () => {
    expect(clientTitle("GOSPEL Christian Supremacy Tracker", "[GOSPEL]")).toBe("GOSPEL: Christian Supremacy Tracker");
    expect(clientTitle("[gospel] - Tracker", "GOSPEL")).toBe("GOSPEL: Tracker");
  });
  it("keeps a title that is already formatted", () => {
    expect(clientTitle("NOVO MOBILITY: Moto-Taxi Ecosystem", "NOVO MOBILITY")).toBe("NOVO MOBILITY: Moto-Taxi Ecosystem");
  });
  it("does not eat a word that only starts like the client", () => {
    expect(clientTitle("APLLication Tracker", "APLL")).toBe("APLL: APLLication Tracker");
  });
  it("needs both parts", () => {
    expect(clientTitle("Tracker", "")).toBe("Tracker");
    expect(cleanPartner(" [GOSPEL] ")).toBe("GOSPEL");
  });
});
