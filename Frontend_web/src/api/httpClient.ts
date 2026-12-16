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

function defaultErrorMessage(status: number): string {
  if (status === 401) return "Votre session a expiré. Reconnectez-vous.";
  if (status === 403) return "Votre compte ne permet pas cette action.";
  if (status === 404) return "La ressource demandée est introuvable.";
  if (status === 409) return "Cette opération est en conflit avec les données actuelles.";
  if (status === 422) return "Les informations fournies ne sont pas valides.";
  if (status === 429) return "Trop de requêtes. Patientez avant de réessayer.";
  if (status >= 500) return "Un service requis est momentanément indisponible.";
  return "La requête n’a pas pu être traitée.";
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  try {
    const body = await response.text();
    if (!body.trim()) throw new Error("empty response");
    return JSON.parse(body) as T;
  } catch {
    throw new ApiError(
      "Le service a renvoyé une réponse inattendue. Vérifiez la passerelle API puis réessayez.",
      response.status >= 400 ? response.status : 502,
      "INVALID_RESPONSE",
    );
  }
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
      const data = await readJsonResponse<{
        access_token: string;
        refresh_token?: string;
      }>(response);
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

export async function refreshStoredSession(): Promise<boolean> {
  return Boolean(await refreshAccessToken());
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
      payload = await readJsonResponse<typeof payload>(response);
    } catch {
      // Use the status-based message for non-JSON error pages.
    }
    throw new ApiError(
      payload.message || payload.detail || defaultErrorMessage(response.status),
      response.status,
      payload.code,
      Number(response.headers.get("Retry-After") || 0) || undefined,
    );
  }

  if (response.status === 204) return undefined as T;
  return readJsonResponse<T>(response);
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

