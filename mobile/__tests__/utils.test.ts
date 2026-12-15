import { calculateB2bUnitPriceCents, formatCentsToEur } from "../src/utils/format";
import { mapApiError } from "../src/utils/errors";

describe("formatting and B2B tiers", () => {
  it("formats cents as French euros", () => {
    expect(formatCentsToEur(11489)).toMatch(/114,89.*€/);
  });
  it("selects the largest reached tier", () => {
    const tiers = [
      { quantityCases: 1, unitPriceCents: 299 },
      { quantityCases: 5, unitPriceCents: 279 },
      { quantityCases: 10, unitPriceCents: 249 },
    ];
    expect(calculateB2bUnitPriceCents(tiers, 7)).toBe(279);
  });
  it("maps HTTP errors to UI guidance", () => {
    expect(mapApiError(401)).toContain("session a expiré");
    expect(mapApiError(403)).not.toContain("403");
    expect(mapApiError(409)).toContain("conflit");
    expect(mapApiError(422)).toContain("pas valides");
    expect(mapApiError(429)).toContain("Trop de tentatives");
    expect(mapApiError(503)).not.toContain("Circuit Breaker");
  });
});
