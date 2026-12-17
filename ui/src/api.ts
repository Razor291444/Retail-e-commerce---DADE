// Seul fichier qui parle au serveur : jeton, renouvellement de session et messages d'erreur.
export type Role = "admin" | "catalog_manager" | "analyst" | "logistics" | "service_account" | "customer";
export interface Session { email: string; roles: Role[] }
interface Tokens { email?: string; access_token: string; refresh_token: string; roles: Role[] }

const STORAGE = "market.session";
let accessToken = "";
let renewing: Promise<boolean> | null = null;
let onExpired: () => void = () => undefined;

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public body: Record<string, unknown> = {}) { super(message); }
}

const stored = (): (Session & { refresh: string }) | null => JSON.parse(sessionStorage.getItem(STORAGE) ?? "null");
const store = (email: string, tokens: Tokens) => {
  accessToken = tokens.access_token;       // gardé en mémoire seulement
  sessionStorage.setItem(STORAGE, JSON.stringify({ email, roles: tokens.roles, refresh: tokens.refresh_token }));
};
const forget = () => { accessToken = ""; sessionStorage.removeItem(STORAGE); };
export const whenSessionExpires = (callback: () => void) => { onExpired = callback; };
export const currentSession = (): Session | null => stored();

async function send(path: string, init: RequestInit, timeout: number): Promise<Response> {
  try {
    return await fetch(path, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new ApiError(0, "NETWORK", "Le serveur ne répond pas. Réessayez dans un instant.");
  }
}

async function read<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body as T;
  const message = body.message ?? (response.status === 429 ? "Trop de requêtes. Attendez une minute."
    : response.status >= 500 ? "Ce service est momentanément indisponible." : "La demande a été refusée.");
  throw new ApiError(response.status, body.code ?? `HTTP_${response.status}`, message, body);
}

const json = (method: string, body: unknown, token = ""): RequestInit => ({
  method, body: JSON.stringify(body),
  headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
});

export async function login(email: string, password: string): Promise<Session> {
  const tokens = await read<Tokens>(await send("/v1/auth/login", json("POST", { email, password }), 10_000));
  store(email, tokens);
  return { email, roles: tokens.roles };
}

/** « 06 12 34 56 78 » devient « +33612345678 ». Vide si le numéro n'est pas valide. */
export function internationalPhone(text: string): string {
  const digits = text.replace(/[\s.()-]/g, "").replace(/^00/, "+").replace(/^0(?=\d{9}$)/, "+33").replace(/^\+330/, "+33");
  return /^\+[1-9]\d{7,14}$/.test(digits) ? digits : "";
}

/** Vrai si un vrai SMS part, faux si le code s'affiche sur le téléphone de démonstration. */
export const requestCode = async (phone: string): Promise<boolean> =>
  (await read<{ real_sms: boolean }>(await send("/v1/auth/otp/request", json("POST", { phone_number: phone }), 15_000))).real_sms;

export async function loginWithCode(phone: string, code: string): Promise<Session> {
  const tokens = await read<Tokens>(await send("/v1/auth/otp/verify", json("POST", { phone_number: phone, code }), 10_000));
  store(tokens.email ?? phone, tokens);
  return { email: tokens.email ?? phone, roles: tokens.roles };
}

export async function logout(): Promise<void> {
  const session = stored(), token = accessToken;
  forget();
  if (session) await send("/v1/auth/logout", json("POST", { refresh_token: session.refresh }, token), 5_000).catch(() => undefined);
}

/** Un seul renouvellement à la fois : le jeton de renouvellement ne sert qu'une fois. */
function renew(): Promise<boolean> {
  renewing ??= (async () => {
    const session = stored();
    if (!session) return false;
    const response = await send("/v1/auth/refresh", json("POST", { refresh_token: session.refresh }), 10_000);
    if (!response.ok) return false;
    store(session.email, await response.json());
    return true;
  })().finally(() => { renewing = null; });
  return renewing;
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; headers?: Record<string, string>; timeout?: number } = {}): Promise<T> {
  const call = () => send(path, {
    method: options.method ?? "GET",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers: { Authorization: `Bearer ${accessToken}`, ...(options.body !== undefined && { "Content-Type": "application/json" }), ...options.headers },
  }, options.timeout ?? 15_000);
  if (!accessToken && !(await renew())) { forget(); onExpired(); throw new ApiError(401, "EXPIRED", "Session expirée, reconnectez-vous."); }
  let response = await call();
  if (response.status === 401) {
    if (!(await renew())) { forget(); onExpired(); throw new ApiError(401, "EXPIRED", "Session expirée, reconnectez-vous."); }
    response = await call();
  }
  return read<T>(response);
}

export async function graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const result = await api<{ data: T; errors?: { message: string; extensions?: { code?: string } }[] }>("/v1/graphql", { method: "POST", body: { query, variables } });
  const error = result.errors?.[0];
  if (error) throw new ApiError(200, error.extensions?.code ?? "GRAPHQL", error.message);
  return result.data;
}

export const productNames = async (ids: number[]): Promise<Map<number, string>> => {
  if (!ids.length) return new Map();
  const data = await graphql<{ products: { items: { productId: number; name: string }[] } }>(
    "query($ids: [Int!]) { products(filter: {productIds: $ids}, limit: 100) { items { productId name } } }", { ids: [...new Set(ids)] });
  return new Map(data.products.items.map((p) => [p.productId, p.name]));
};
