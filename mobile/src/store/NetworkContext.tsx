import React, { createContext, ReactNode, useContext, useEffect, useState } from "react";
import NetInfo from "@react-native-community/netinfo";

const NetworkContext = createContext(true);
export function NetworkProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(true);
  useEffect(() => NetInfo.addEventListener((state) => setOnline(Boolean(state.isConnected))), []);
  return <NetworkContext.Provider value={online}>{children}</NetworkContext.Provider>;
}
export const useNetwork = () => useContext(NetworkContext);
