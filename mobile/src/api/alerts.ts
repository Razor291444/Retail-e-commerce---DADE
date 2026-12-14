import { environment } from "../config/environment";
import { getAccessToken } from "./httpClient";

export type AlertItem = {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  source: string;
  occurred_at: string;
  details: Record<string, unknown>;
};

export async function fetchActiveAlerts(): Promise<AlertItem[]> {
  const headers = new Headers();
  const token = await getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(
    `${environment.gatewayUrl}/api/alerts?active_only=true&limit=50`,
    { headers, signal: AbortSignal.timeout(environment.timeoutMs) },
  );
  if (!response.ok) {
    throw new Error(`Impossible de charger les alertes (${response.status}).`);
  }
  const result = await response.json() as { items: AlertItem[] };
  return result.items;
}