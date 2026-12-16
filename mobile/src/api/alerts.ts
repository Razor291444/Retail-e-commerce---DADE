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

export async function fetchActiveAlerts(options: {
  search?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<{ items: AlertItem[]; total: number }> {
  const params = new URLSearchParams({
    active_only: "true",
    limit: String(options.limit ?? 20),
    offset: String(options.offset ?? 0),
  });
  if (options.search?.trim()) params.set("search", options.search.trim());
  return apiRequest<{ items: AlertItem[]; total: number }>(
    `/api/alerts?${params.toString()}`,
  );
}