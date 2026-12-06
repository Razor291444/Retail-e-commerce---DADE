import type { CartItem, TerroirTier } from "../types/models";

export function formatCentsToEur(cents: number): string {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);
}

export function calculateB2bUnitPriceCents(tiers: TerroirTier[], quantityCases: number): number {
  const ordered = [...tiers].sort((a, b) => b.quantityCases - a.quantityCases);
  return ordered.find((tier) => quantityCases >= tier.quantityCases)?.unitPriceCents ?? tiers[0]?.unitPriceCents ?? 0;
}

export function calculateCartTotalCents(items: CartItem[]): number {
  return items.reduce((total, item) => {
    const tiers = item.product.terroirB2b?.tiers;
    const unit = item.mode === "B2B" && tiers?.length ? calculateB2bUnitPriceCents(tiers, item.quantity) : item.product.priceCents;
    return total + unit * item.quantity;
  }, 0);
}

export function createUuidV4(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === "x" ? random : (random & 3) | 8;
    return value.toString(16);
  });
}
