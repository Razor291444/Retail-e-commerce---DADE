import React from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import type { AuthStackParamList, MainTabsParamList, RootStackParamList } from "./types";
import { LoginScreen, OtpVerifyScreen } from "../screens/auth/LoginScreen";
import { QrScanScreen } from "../screens/MoreScreens";
import { CatalogScreen } from "../screens/catalog/CatalogScreen";
import { ProductDetailScreen } from "../screens/catalog/ProductDetailScreen";
import { CartScreen } from "../screens/cart/CartScreen";
import { CheckoutScreen } from "../screens/orders/CheckoutScreen";
import { OrdersListScreen } from "../screens/orders/OrdersListScreen";
import { OrderTrackingScreen } from "../screens/orders/OrderTrackingScreen";
import { useAuth } from "../store/AuthContext";
import { theme } from "../theme/tokens";

const Auth = createNativeStackNavigator<AuthStackParamList>();
const Tabs = createBottomTabNavigator<MainTabsParamList>();
const Root = createNativeStackNavigator<RootStackParamList>();

function MainTabs() {
  return <Tabs.Navigator screenOptions={{ headerStyle: { backgroundColor: theme.headerDark }, headerTintColor: "#FFF", tabBarActiveTintColor: theme.accent }}><Tabs.Screen name="Catalog" component={CatalogScreen} options={{ title: "Catalogue" }} /><Tabs.Screen name="Scan" component={QrScanScreen} options={{ title: "Scanner" }} /><Tabs.Screen name="Cart" component={CartScreen} options={{ title: "Panier" }} /><Tabs.Screen name="Orders" component={OrdersListScreen} options={{ title: "Commandes" }} /></Tabs.Navigator>;
}
export function AppNavigator() {
  const { tokenPair } = useAuth();
  return <NavigationContainer>{!tokenPair ? <Auth.Navigator><Auth.Screen name="Login" component={LoginScreen} options={{ title: "Connexion" }} /><Auth.Screen name="OtpVerify" component={OtpVerifyScreen} options={{ title: "Vérification OTP" }} /></Auth.Navigator> : <Root.Navigator><Root.Screen name="MainTabs" component={MainTabs} options={{ headerShown: false }} /><Root.Screen name="ProductDetail" component={ProductDetailScreen} options={{ title: "Fiche produit" }} /><Root.Screen name="Checkout" component={CheckoutScreen} options={{ title: "Paiement" }} /><Root.Screen name="OrderTracking" component={OrderTrackingScreen} options={{ title: "Suivi de commande" }} /></Root.Navigator>}</NavigationContainer>;
}
