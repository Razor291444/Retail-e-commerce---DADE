// Signale le panier à la plateforme : Spark détecte ainsi les paniers abandonnés, sur le site comme sur le mobile.
import { api } from "./api";

const KEY = "market.visit";
const visit = () => { let id = sessionStorage.getItem(KEY); if (!id) { id = crypto.randomUUID(); sessionStorage.setItem(KEY, id); } return id; };
export const track = (event: "CART_ADD" | "CHECKOUT_STARTED", data: Record<string, number> = {}) =>
  void api("/v1/clickstream-events", { method: "POST", body: { event, timestamp: new Date().toISOString(), session_id: visit(), data } }).catch(() => undefined);
