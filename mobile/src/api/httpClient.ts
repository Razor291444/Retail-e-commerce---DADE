import * as SecureStore from "expo-secure-store";
import { environment } from "../config/environment";
import { createUuidV4 } from "../utils/format";
import type { ApiErrorShape } from "../types/models";

let refreshPromise: Promise<string | null> | null = null;

export async function getAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync("remarket.access_token");
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const refreshToken = await SecureStore.getItemAsync("remarket.refresh_token");
    if (!refreshToken) return null;
    try {
      const response = await fetch(`${environment.gatewayUrl}${environment.restBasePath}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Request-ID": createUuidV4() },
        body: JSON.stringify({ refresh_token: refreshToken }),
        signal: AbortSignal.timeout(environment.timeoutMs),
      });
      if (!response.ok) return null;
      const data = await response.json() as { access_token: string; refresh_token?: string };
      await SecureStore.setItemAsync("remarket.access_token", data.access_token);
      if (data.refresh_token) await SecureStore.setItemAsync("remarket.refresh_token", data.refresh_token);
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}, idempotencyKey?: string): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  headers.set("X-Request-ID", createUuidV4());
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  const token = await getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${environment.gatewayUrl}${environment.restBasePath}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(environment.timeoutMs),
    });
  } catch {
    throw { status: 503, message: "Service temporairement indisponible (Circuit Breaker ouvert). Aucun débit effectué, réservation annulée", code: "NETWORK_ERROR" } satisfies ApiErrorShape;
  }

  if (response.status === 401) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) {
      await SecureStore.deleteItemAsync("remarket.access_token");
      await SecureStore.deleteItemAsync("remarket.refresh_token");
      throw { status: 401, message: "Session expirée ou code invalide" } satisfies ApiErrorShape;
    }
    headers.set("Authorization", `Bearer ${refreshed}`);
    response = await fetch(`${environment.gatewayUrl}${environment.restBasePath}${path}`, { ...init, headers, signal: AbortSignal.timeout(environment.timeoutMs) });
  }

  if (!response.ok) {
    let payload: { message?: string; detail?: string; code?: string } = {};
    try { payload = await response.json(); } catch {}
    throw {
      status: response.status,
      code: payload.code,
      message: payload.message || payload.detail || response.statusText,
      retryAfterSeconds: Number(response.headers.get("Retry-After") || 0) || undefined,
    } satisfies ApiErrorShape;
  }
  return response.status === 204 ? undefined as T : response.json();
}
