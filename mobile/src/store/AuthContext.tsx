import React, { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { DeviceEventEmitter } from "react-native";
import type { RbacRole, TokenPair } from "../types/models";
import { deleteStoredValue, getStoredValue, setStoredValue } from "../utils/storage";
import { revokeSession } from "../api/httpClient";

type AuthContextValue = { tokenPair: TokenPair | null; role: RbacRole | null; login: (tokenPair: TokenPair) => Promise<void>; logout: () => Promise<void> };
const AuthContext = createContext<AuthContextValue | null>(null);
const allRoles: readonly RbacRole[] = ["admin", "catalog_manager", "analyst", "logistics", "service_account", "customer"];

function isRbacRole(value: unknown): value is RbacRole {
  return typeof value === "string" && allRoles.some((role) => role === value);
}

function parseRoles(value: string | null): RbacRole[] {
  if (!value) return ["customer"];
  try {
    const stored = JSON.parse(value) as unknown;
    if (Array.isArray(stored)) {
      const valid = stored.filter(isRbacRole);
      if (valid.length) return valid;
    }
  } catch {
    return ["customer"];
  }
  return ["customer"];
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [tokenPair, setTokenPair] = useState<TokenPair | null>(null);
  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(
      "remarket:session-expired",
      () => setTokenPair(null),
    );
    void Promise.all([
      getStoredValue("remarket.access_token"),
      getStoredValue("remarket.refresh_token"),
      getStoredValue("remarket.roles"),
    ]).then(([accessToken, refreshToken, storedRoles]) => {
      if (accessToken && refreshToken) {
        const userRoles = parseRoles(storedRoles);
        setTokenPair({
          accessToken,
          refreshToken,
          roles: userRoles,
          role: userRoles.includes("customer") ? "customer" : userRoles[0],
        });
      }
    });
    return () => subscription.remove();
  }, []);
  async function login(pair: TokenPair) {
    await setStoredValue("remarket.access_token", pair.accessToken);
    await setStoredValue("remarket.refresh_token", pair.refreshToken);
    await setStoredValue("remarket.roles", JSON.stringify(pair.roles));
    setTokenPair(pair);
  }
  async function logout() {
    let revocationError: unknown;
    try {
      await revokeSession();
    } catch (cause) {
      revocationError = cause;
    }
    const cleared = await Promise.allSettled([
      deleteStoredValue("remarket.access_token"),
      deleteStoredValue("remarket.refresh_token"),
      deleteStoredValue("remarket.roles"),
    ]);
    setTokenPair(null);
    if (revocationError) throw revocationError;
    if (cleared.some((result) => result.status === "rejected")) {
      throw new Error("La session locale n’a pas pu être entièrement effacée.");
    }
  }
  return <AuthContext.Provider value={{ tokenPair, role: tokenPair?.role || null, login, logout }}>{children}</AuthContext.Provider>;
}
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
