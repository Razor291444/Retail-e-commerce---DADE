import { Platform } from "react-native";

export function resolveGatewayUrl(): string {
  const override = process.env.EXPO_PUBLIC_API_GATEWAY_URL;
  if (override) return override;
  if (Platform.OS === "android") return "http://10.0.2.2";
  return "http://localhost";
}

export const environment = {
  gatewayUrl: resolveGatewayUrl(),
  restBasePath: process.env.EXPO_PUBLIC_REST_BASE_PATH || "/v1",
  authBasePath: process.env.EXPO_PUBLIC_AUTH_BASE_PATH || "/v1/auth",
  graphqlPath: process.env.EXPO_PUBLIC_GRAPHQL_PATH || "/v1/graphql",
  timeoutMs: Number(process.env.EXPO_PUBLIC_API_TIMEOUT_MS || 8000),
  useMockFallback: process.env.EXPO_PUBLIC_USE_MOCK_FALLBACK === "true",
  paymentSimulationEnabled:
    process.env.EXPO_PUBLIC_PAYMENT_SIMULATION_ENABLED === "true",
};
