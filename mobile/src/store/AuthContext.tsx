import React, { createContext, ReactNode, useContext, useEffect, useState } from "react";
import * as SecureStore from "expo-secure-store";
import type { RbacRole, TokenPair } from "../types/models";

type AuthContextValue = { tokenPair: TokenPair | null; role: RbacRole | null; login: (tokenPair: TokenPair) => Promise<void>; logout: () => Promise<void> };
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [tokenPair, setTokenPair] = useState<TokenPair | null>(null);
  useEffect(() => { void Promise.all([SecureStore.getItemAsync("remarket.access_token"), SecureStore.getItemAsync("remarket.refresh_token")]).then(([accessToken, refreshToken]) => { if (accessToken && refreshToken) setTokenPair({ accessToken, refreshToken, role: "customer" }); }); }, []);
  async function login(pair: TokenPair) {
    await SecureStore.setItemAsync("remarket.access_token", pair.accessToken);
    await SecureStore.setItemAsync("remarket.refresh_token", pair.refreshToken);
    setTokenPair(pair);
  }
  async function logout() {
    await SecureStore.deleteItemAsync("remarket.access_token");
    await SecureStore.deleteItemAsync("remarket.refresh_token");
    setTokenPair(null);
  }
  return <AuthContext.Provider value={{ tokenPair, role: tokenPair?.role || null, login, logout }}>{children}</AuthContext.Provider>;
}
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
