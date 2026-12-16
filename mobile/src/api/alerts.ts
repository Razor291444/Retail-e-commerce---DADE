import { apiRequest } from "./httpClient";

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
  const result = await apiRequest<{ items: AlertItem[] }>(
    "/api/alerts?active_only=true&limit=50",
  );
  return result.items;
}