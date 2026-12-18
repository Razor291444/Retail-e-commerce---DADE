export type RbacRole = "admin" | "catalog_manager" | "analyst" | "logistics" | "service_account" | "customer";
export type NutriScore = "A" | "B" | "C" | "D" | "E";
export type SagaStatus = "PENDING" | "AWAITING_PAYMENT" | "PAID" | "PREPARING" | "DELIVERED" | "PAYMENT_FAILED" | "CANCELLED";

export type TerroirTier = { quantityCases: number; unitPriceCents: number };
export interface Product {
  productId: number;
  barcode: string;
  name: string;
  category: string;
  priceCents: number;
  status: "active" | "inactive";
  nutriscore?: NutriScore;
  stockQuantity?: number;
  allergens?: string[];
  nutrition100g?: Nutrition100g;
  terroirB2b?: { producer: string; department: string; harvestDate: string; tiers: TerroirTier[] };
}
export interface Nutrition100g {
  energyKcal: number;
  energyKj: number;
  fatG: number;
  saturatedFatG: number;
  carbohydratesG: number;
  sugarsG: number;
  proteinG: number;
  saltG: number;
  allergens: string[];
}
export interface CartItem { product: Product; quantity: number; mode: "B2C" | "B2B"; }
export interface OrderLine { productId: number; name: string; quantity: number; unitPriceCents: number; }
export interface Order { id: number; reference: string; status: SagaStatus; totalCents: number; lines: OrderLine[]; createdAt: string; }
export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  role: RbacRole;
  roles: RbacRole[];
}
export interface ApiErrorShape { status: number; code?: string; message: string; retryAfterSeconds?: number; }
