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

function createRequestId(): string {
  return crypto.randomUUID();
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

  const token = window.localStorage.getItem("remarket.access_token");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`/v1${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(8000),
    });
  } catch (cause) {
    const message =
      cause instanceof DOMException && cause.name === "TimeoutError"
        ? "La requête a expiré. Réessayez."
        : "API indisponible. Vérifiez votre connexion puis réessayez.";
    throw new ApiError(message, 0, "NETWORK_ERROR");
  }

  if (!response.ok) {
    let payload: { message?: string; detail?: string; code?: string } = {};
    try {
      payload = await response.json();
    } catch {
      // Some proxies return an empty or non-JSON error body.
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
