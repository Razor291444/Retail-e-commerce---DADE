import React, { useEffect, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { loadServer } from "./src/config/environment";
import { AuthProvider } from "./src/store/AuthContext";
import { CartProvider } from "./src/store/CartContext";
import { NetworkProvider } from "./src/store/NetworkContext";
import { AppNavigator } from "./src/navigation/AppNavigator";

export default function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void loadServer().finally(() => setReady(true)); }, []);
  if (!ready) return null;
  return <SafeAreaProvider><NetworkProvider><CartProvider><AuthProvider><StatusBar style="dark" /><AppNavigator /></AuthProvider></CartProvider></NetworkProvider></SafeAreaProvider>;
}
