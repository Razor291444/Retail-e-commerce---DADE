import { NativeModules, Platform } from "react-native";

/** Ordinateur qui sert l'application : c'est aussi lui qui fait tourner Market. */
function developmentHost(): string | undefined {
  if (Platform.OS === "web") return globalThis.location?.hostname;
  const script: string | undefined = NativeModules.SourceCode?.scriptURL;
  return script?.match(/^https?:\/\/([^/:]+)/)?.[1];
}

export function resolveGatewayUrl(): string {
  const override = process.env.EXPO_PUBLIC_API_GATEWAY_URL;
  if (override) return override;
  const host = developmentHost();
  if (host && host !== "localhost" && host !== "127.0.0.1") return `http://${host}`;
  return Platform.OS === "android" ? "http://10.0.2.2" : "http://localhost";
}

export const environment = {
  gatewayUrl: resolveGatewayUrl(),
  restBasePath: process.env.EXPO_PUBLIC_REST_BASE_PATH || "/v1",
  authBasePath: process.env.EXPO_PUBLIC_AUTH_BASE_PATH || "/v1/auth",
  graphqlPath: process.env.EXPO_PUBLIC_GRAPHQL_PATH || "/v1/graphql",
  timeoutMs: Number(process.env.EXPO_PUBLIC_API_TIMEOUT_MS || 8000),
};
