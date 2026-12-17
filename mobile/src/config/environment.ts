import { NativeModules, Platform } from "react-native";
import { deleteStoredValue, getStoredValue, setStoredValue } from "../utils/storage";

const SERVER_KEY = "zando.server";

/** Ordinateur qui sert l'application pendant le développement : c'est aussi lui qui fait tourner Zando. */
function developmentHost(): string | undefined {
  if (Platform.OS === "web") return globalThis.location?.hostname;
  const script: string | undefined = NativeModules.SourceCode?.scriptURL;
  return script?.match(/^https?:\/\/([^/:]+)/)?.[1];
}

/** Vide : application installée (APK) à qui on n'a pas encore donné l'adresse du serveur. */
export function resolveGatewayUrl(): string {
  const override = process.env.EXPO_PUBLIC_API_GATEWAY_URL;
  if (override) return override.replace(/\/+$/, "");
  const host = developmentHost();
  if (host && host !== "localhost" && host !== "127.0.0.1") return `http://${host}`;
  if (Platform.OS === "web" || host) return Platform.OS === "android" ? "http://10.0.2.2" : "http://localhost";
  return "";
}

export const environment = {
  gatewayUrl: resolveGatewayUrl(),
  restBasePath: process.env.EXPO_PUBLIC_REST_BASE_PATH || "/v1",
  authBasePath: process.env.EXPO_PUBLIC_AUTH_BASE_PATH || "/v1/auth",
  graphqlPath: process.env.EXPO_PUBLIC_GRAPHQL_PATH || "/v1/graphql",
  timeoutMs: Number(process.env.EXPO_PUBLIC_API_TIMEOUT_MS || 8000),
};

/** « 192.168.1.20 » devient « http://192.168.1.20 ». Vide si l'adresse n'a pas de sens. */
export function normalizeServer(text: string): string {
  const value = text.trim().replace(/\/+$/, "");
  const url = /^https?:\/\//i.test(value) ? value : `http://${value}`;
  return /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(url) ? url.toLowerCase() : "";
}

/** À appeler avant d'afficher l'application : l'adresse choisie par la personne passe en premier. */
export async function loadServer(): Promise<void> {
  if (Platform.OS === "web") return;
  const stored = await getStoredValue(SERVER_KEY).catch(() => null);
  if (stored) environment.gatewayUrl = stored;
}

export async function saveServer(url: string): Promise<void> {
  environment.gatewayUrl = url || resolveGatewayUrl();
  await (url ? setStoredValue(SERVER_KEY, url) : deleteStoredValue(SERVER_KEY));
}
