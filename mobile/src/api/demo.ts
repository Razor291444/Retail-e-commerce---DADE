import type { Product } from "../types/models";

export const demoProducts: Product[] = [
  { productId: 1, barcode: "3017620422003", name: "Chocolat noir bio", category: "Épicerie", priceCents: 349, status: "active", nutriscore: "C", stockQuantity: 42, allergens: ["Lait", "Fruits à coque"] },
  { productId: 2, barcode: "3263859470008", name: "Pommes du verger local", category: "Fruits", priceCents: 299, status: "active", nutriscore: "A", stockQuantity: 18, allergens: [], terroirB2b: { producer: "Ferme des Alpes", department: "Isère", harvestDate: "12/11/2026", tiers: [{ quantityCases: 1, unitPriceCents: 299 }, { quantityCases: 5, unitPriceCents: 279 }, { quantityCases: 10, unitPriceCents: 249 }] } },
  { productId: 3, barcode: "3228857000906", name: "Yaourt fermier nature", category: "Frais", priceCents: 219, status: "active", nutriscore: "B", stockQuantity: 0, allergens: ["Lait"], terroirB2b: { producer: "Ferme du Lauragais", department: "Haute-Garonne", harvestDate: "11/11/2026", tiers: [{ quantityCases: 1, unitPriceCents: 219 }, { quantityCases: 5, unitPriceCents: 199 }, { quantityCases: 10, unitPriceCents: 179 }] } },
];
