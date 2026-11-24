import React from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "./src/store/AuthContext";
import { CartProvider } from "./src/store/CartContext";
import { NetworkProvider } from "./src/store/NetworkContext";
import { AppNavigator } from "./src/navigation/AppNavigator";

export default function App() {
  return <SafeAreaProvider><NetworkProvider><CartProvider><AuthProvider><StatusBar style="light" /><AppNavigator /></AuthProvider></CartProvider></NetworkProvider></SafeAreaProvider>;
}
