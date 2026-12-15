export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const ACCESS_TOKEN_KEY = "remarket.access_token";
const REFRESH_TOKEN_KEY = "remarket.refresh_token";

const GATEWAY_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env
    ?.VITE_API_GATEWAY_URL?.replace(/\/$/, "") ?? "";

function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (normalized.startsWith("/api/") || normalized.startsWith("/graphql")) {
    return `${GATEWAY_BASE}${normalized}`;
  }
  return `${GATEWAY_BASE}/v1${normalized}`;
}

export function getStoredAccessToken(): string | null {
  return (
    window.localStorage.getItem(ACCESS_TOKEN_KEY) ??
    window.localStorage.getItem("access_token")
  );
}

export function storeAuthTokens(
  accessToken: string,
  refreshToken?: string,
): void {
  window.localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  window.localStorage.setItem("access_token", accessToken);
  if (refreshToken) {
    window.localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    window.localStorage.setItem("refresh_token", refreshToken);
  }
}

export function clearAuthTokens(): void {
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  window.localStorage.removeItem("access_token");
  window.localStorage.removeItem("refresh_token");
}

function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const refreshToken =
      window.localStorage.getItem(REFRESH_TOKEN_KEY) ??
      window.localStorage.getItem("refresh_token");
    if (!refreshToken) return null;
    try {
      const response = await fetch(apiUrl("/auth/refresh"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Request-ID": createRequestId(),
        },
        body: JSON.stringify({ refresh_token: refreshToken }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as {
        access_token: string;
        refresh_token?: string;
      };
      storeAuthTokens(data.access_token, data.refresh_token);
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function requestJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("X-Request-ID", createRequestId());
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const token = getStoredAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(8000),
    });
  } catch (cause) {
    const message =
      cause instanceof DOMException && cause.name === "TimeoutError"
        ? "La requête a expiré. Réessayez."
        : "Service temporairement indisponible. Vérifiez votre connexion et réessayez.";
    throw new ApiError(message, 503, "NETWORK_ERROR");
  }

  if (response.status === 401 && !path.startsWith("/auth/")) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      headers.set("Authorization", `Bearer ${refreshed}`);
      response = await fetch(apiUrl(path), {
        ...init,
        headers,
        signal: init.signal ?? AbortSignal.timeout(8000),
      });
    } else {
      clearAuthTokens();
      window.dispatchEvent(new CustomEvent("remarket:session-expired"));
    }
  }

  if (!response.ok) {
    let payload: { message?: string; detail?: string; code?: string } = {};
    try {
      payload = await response.json();
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(
      payload.message || payload.detail || response.statusText,
      response.status,
      payload.code,
      Number(response.headers.get("Retry-After") || 0) || undefined,
    );
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const httpClient = {
  get: <T>(path: string, init?: RequestInit) =>
    requestJson<T>(path, { ...init, method: "GET" }),
  post: <T>(path: string, body?: unknown, init?: RequestInit) =>
    requestJson<T>(path, {
      ...init,
      method: "POST",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  put: <T>(path: string, body?: unknown, init?: RequestInit) =>
    requestJson<T>(path, {
      ...init,
      method: "PUT",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  patch: <T>(path: string, body?: unknown, init?: RequestInit) =>
    requestJson<T>(path, {
      ...init,
      method: "PATCH",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  delete: <T>(path: string, init?: RequestInit) =>
    requestJson<T>(path, { ...init, method: "DELETE" }),
};

