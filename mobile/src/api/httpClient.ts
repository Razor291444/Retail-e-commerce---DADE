import { environment } from "../config/environment";
import { DeviceEventEmitter } from "react-native";
import { createUuidV4 } from "../utils/format";
import { deleteStoredValue, getStoredValue, setStoredValue } from "../utils/storage";
import type { ApiErrorShape, RbacRole } from "../types/models";
import { mapApiError } from "../utils/errors";

let refreshPromise: Promise<string | null> | null = null;

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  try {
    const body = await response.text();
    if (!body.trim()) throw new Error("empty response");
    return JSON.parse(body) as T;
  } catch {
    throw {
      status: response.status >= 400 ? response.status : 502,
      code: "INVALID_RESPONSE",
      message: "Le service a renvoyé une réponse inattendue. Vérifiez la passerelle API puis réessayez.",
    } satisfies ApiErrorShape;
  }
}

function networkError(cause: unknown): ApiErrorShape {
  const timedOut = cause instanceof Error && cause.name === "AbortError";
  return {
    status: timedOut ? 408 : 503,
    message: timedOut
      ? mapApiError(408)
      : "Impossible de joindre les services. Vérifiez votre connexion puis réessayez.",
    code: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
  };
}

export async function getAccessToken(): Promise<string | null> {
  return getStoredValue("remarket.access_token");
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const refreshToken = await getStoredValue("remarket.refresh_token");
    if (!refreshToken) return null;
    try {
      const response = await fetchWithTimeout(
        `${environment.gatewayUrl}${environment.authBasePath}/refresh`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Request-ID": createUuidV4() },
          body: JSON.stringify({ refresh_token: refreshToken }),
        },
        environment.timeoutMs,
      );
      if (!response.ok) return null;
      const data = await readJsonResponse<{
        access_token: string;
        refresh_token?: string;
        roles?: RbacRole[];
      }>(response);
      await setStoredValue("remarket.access_token", data.access_token);
      if (data.refresh_token) await setStoredValue("remarket.refresh_token", data.refresh_token);
      if (data.roles) await setStoredValue("remarket.roles", JSON.stringify(data.roles));
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function revokeSession(): Promise<void> {
  let refreshToken = await getStoredValue("remarket.refresh_token");
  if (!refreshToken) return;
  let accessToken = await getAccessToken();

  const sendLogout = async (): Promise<Response> => {
    const headers = new Headers({
      "Content-Type": "application/json",
      "X-Request-ID": createUuidV4(),
    });
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    return fetchWithTimeout(
      `${environment.gatewayUrl}${environment.authBasePath}/logout`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ refresh_token: refreshToken }),
      },
      environment.timeoutMs,
    );
  };

  let response = await sendLogout();
  if (response.status === 401) {
    accessToken = await refreshAccessToken();
    refreshToken = await getStoredValue("remarket.refresh_token");
    if (!accessToken || !refreshToken) {
      throw new Error("Session expirée");
    }
    response = await sendLogout();
  }
  if (!response.ok) {
    throw new Error(`Déconnexion impossible (${response.status})`);
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  idempotencyKey?: string,
  basePath = environment.restBasePath,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  headers.set("X-Request-ID", createUuidV4());
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  const token = await getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const directPath =
    path.startsWith("/api/") || path.startsWith("/graphql")
      ? path
      : `${basePath}${path}`;
  const targetUrl = `${environment.gatewayUrl}${directPath}`;
  let response: Response;
  try {
    response = await fetchWithTimeout(targetUrl, { ...init, headers }, environment.timeoutMs);
  } catch (cause) {
    throw networkError(cause);
  }

  if (response.status === 401 && !path.includes("/auth/")) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) {
      await deleteStoredValue("remarket.access_token");
      await deleteStoredValue("remarket.refresh_token");
      await deleteStoredValue("remarket.roles");
      DeviceEventEmitter.emit("remarket:session-expired");
      throw { status: 401, message: "Session expirée ou code invalide" } satisfies ApiErrorShape;
    }
    headers.set("Authorization", `Bearer ${refreshed}`);
    try {
      response = await fetchWithTimeout(targetUrl, { ...init, headers }, environment.timeoutMs);
    } catch (cause) {
      throw networkError(cause);
    }
  }

  if (!response.ok) {
    let payload: { message?: unknown; detail?: unknown; code?: unknown } = {};
    try {
      payload = await readJsonResponse<typeof payload>(response);
    } catch {}
    const message =
      typeof payload.message === "string"
        ? payload.message
        : typeof payload.detail === "string"
          ? payload.detail
          : mapApiError(response.status);
    throw {
      status: response.status,
      code: typeof payload.code === "string" ? payload.code : undefined,
      message,
      retryAfterSeconds: Number(response.headers.get("Retry-After") || 0) || undefined,
    } satisfies ApiErrorShape;
  }
  return response.status === 204 ? (undefined as T) : readJsonResponse<T>(response);
}