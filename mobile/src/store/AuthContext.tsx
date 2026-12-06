import React, { createContext, ReactNode, useContext, useEffect, useState } from "react";
import type { RbacRole, TokenPair } from "../types/models";
import { deleteStoredValue, getStoredValue, setStoredValue } from "../utils/storage";

type AuthContextValue = { tokenPair: TokenPair | null; role: RbacRole | null; login: (tokenPair: TokenPair) => Promise<void>; logout: () => Promise<void> };
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [tokenPair, setTokenPair] = useState<TokenPair | null>(null);
  useEffect(() => { void Promise.all([getStoredValue("remarket.access_token"), getStoredValue("remarket.refresh_token")]).then(([accessToken, refreshToken]) => { if (accessToken && refreshToken) setTokenPair({ accessToken, refreshToken, role: "customer" }); }); }, []);
  async function login(pair: TokenPair) {
    await setStoredValue("remarket.access_token", pair.accessToken);
    await setStoredValue("remarket.refresh_token", pair.refreshToken);
    setTokenPair(pair);
  }
  async function logout() {
    await deleteStoredValue("remarket.access_token");
    await deleteStoredValue("remarket.refresh_token");
    setTokenPair(null);
  }
  return <AuthContext.Provider value={{ tokenPair, role: tokenPair?.role || null, login, logout }}>{children}</AuthContext.Provider>;
}
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
