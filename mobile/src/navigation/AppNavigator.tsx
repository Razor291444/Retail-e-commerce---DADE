import React from "react";
import { Alert, Image, Pressable, Text } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { MainTabsParamList, RootStackParamList } from "./types";
import { LoginScreen } from "../screens/auth/LoginScreen";
import { AlertsScreen, QrScanScreen } from "../screens/MoreScreens";
import { CatalogScreen } from "../screens/catalog/CatalogScreen";
import { ProductDetailScreen } from "../screens/catalog/ProductDetailScreen";
import { CartScreen } from "../screens/cart/CartScreen";
import { CheckoutScreen } from "../screens/orders/CheckoutScreen";
import { OrdersListScreen } from "../screens/orders/OrdersListScreen";
import { OrderTrackingScreen } from "../screens/orders/OrderTrackingScreen";
import { useAuth } from "../store/AuthContext";
import { theme } from "../theme/tokens";

const Tabs = createBottomTabNavigator<MainTabsParamList>();
const Root = createNativeStackNavigator<RootStackParamList>();

function MainTabs({ navigation }: NativeStackScreenProps<RootStackParamList, "MainTabs">) {
  const { logout, tokenPair } = useAuth();
  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      Alert.alert(
        "Déconnexion effectuée",
        "La session locale a été effacée, mais sa révocation côté serveur a échoué.",
      );
    }
  };
  return (
    <Tabs.Navigator
      sceneContainerStyle={{ backgroundColor: theme.bg }}
      screenOptions={{
        headerStyle: { backgroundColor: theme.card },
        headerTintColor: theme.ink,
        headerTitleStyle: { fontWeight: '700' },
        headerShadowVisible: false,
        headerRight: () => tokenPair ? (
          <Pressable
            onPress={() => void handleLogout()}
            accessibilityRole="button"
            accessibilityLabel="Se déconnecter"
            hitSlop={10}
          >
            <Text style={{ color: theme.accent, fontWeight: "700" }}>Déconnexion</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => navigation.navigate("Login")}
            accessibilityRole="button"
            accessibilityLabel="Se connecter"
            hitSlop={10}
          >
            <Text style={{ color: theme.accent, fontWeight: "700" }}>Connexion</Text>
          </Pressable>
        ),
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.subtle,
        tabBarStyle: {
          height: 66,
          paddingTop: 7,
          paddingBottom: 8,
          borderTopColor: theme.line,
          backgroundColor: theme.card,
        },
        tabBarLabelStyle: { fontSize: 10, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="Catalog" component={CatalogScreen} options={{ title: 'Catalogue', tabBarLabel: 'Marché', tabBarIcon: ({ focused }) => <Image source={require("../../assets/navigation/home.png")} style={{ width: 25, height: 25, opacity: focused ? 1 : 0.62 }} accessibilityLabel="Marché" /> }} />
      <Tabs.Screen name="Scan" component={QrScanScreen} options={{ title: 'Scanner', tabBarLabel: 'Scanner', tabBarIcon: ({ focused }) => <Image source={require("../../assets/navigation/qr.png")} style={{ width: 25, height: 25, opacity: focused ? 1 : 0.62 }} accessibilityLabel="Scanner QR" /> }} />
      <Tabs.Screen name="Cart" component={CartScreen} options={{ title: 'Panier', tabBarLabel: 'Panier', tabBarIcon: ({ focused }) => <Image source={require("../../assets/navigation/cart.png")} style={{ width: 25, height: 25, opacity: focused ? 1 : 0.62 }} accessibilityLabel="Panier" /> }} />
      <Tabs.Screen name="Orders" component={OrdersListScreen} options={{ title: 'Commandes', tabBarLabel: 'Commandes', tabBarIcon: ({ focused }) => <Image source={require("../../assets/navigation/orders.png")} style={{ width: 25, height: 25, opacity: focused ? 1 : 0.62 }} accessibilityLabel="Commandes" /> }} />
      <Tabs.Screen name="Alerts" component={AlertsScreen} options={{ title: 'Alertes', tabBarLabel: 'Alertes', tabBarIcon: ({ focused }) => <Image source={require("../../assets/navigation/alerts.png")} style={{ width: 25, height: 25, opacity: focused ? 1 : 0.62 }} accessibilityLabel="Alertes" /> }} />
    </Tabs.Navigator>
  );
}
export function AppNavigator() {
  return (
    <NavigationContainer>
      <Root.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: theme.card },
          headerTintColor: theme.ink,
          headerTitleStyle: { fontWeight: '700' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: theme.bg },
        }}
      >
        <Root.Screen name="MainTabs" component={MainTabs} options={{ headerShown: false }} />
        <Root.Screen name="Login" component={LoginScreen} options={{ title: 'Connexion' }} />
        <Root.Screen name="ProductDetail" component={ProductDetailScreen} options={{ title: 'Fiche produit' }} />
        <Root.Screen name="Checkout" component={CheckoutScreen} options={{ title: 'Paiement' }} />
        <Root.Screen name="OrderTracking" component={OrderTrackingScreen} options={{ title: 'Suivi de commande' }} />
      </Root.Navigator>
    </NavigationContainer>
  );
}
