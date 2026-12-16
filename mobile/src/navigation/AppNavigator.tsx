import React from "react";
import { Alert, Pressable, Text } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import type { AuthStackParamList, MainTabsParamList, RootStackParamList } from "./types";
import { LoginScreen, OtpVerifyScreen } from "../screens/auth/LoginScreen";
import { AlertsScreen, QrScanScreen } from "../screens/MoreScreens";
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
  const { logout } = useAuth();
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
        headerRight: () => (
          <Pressable
            onPress={() => void handleLogout()}
            accessibilityRole="button"
            accessibilityLabel="Se déconnecter"
            hitSlop={10}
          >
            <Text style={{ color: theme.accent, fontWeight: "700" }}>Déconnexion</Text>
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
      <Tabs.Screen name="Catalog" component={CatalogScreen} options={{ title: 'Catalogue', tabBarLabel: 'Marché' }} />
      <Tabs.Screen name="Scan" component={QrScanScreen} options={{ title: 'Scanner', tabBarLabel: 'Scanner' }} />
      <Tabs.Screen name="Cart" component={CartScreen} options={{ title: 'Panier', tabBarLabel: 'Panier' }} />
      <Tabs.Screen name="Orders" component={OrdersListScreen} options={{ title: 'Commandes', tabBarLabel: 'Commandes' }} />
      <Tabs.Screen name="Alerts" component={AlertsScreen} options={{ title: 'Alertes', tabBarLabel: 'Alertes' }} />
    </Tabs.Navigator>
  );
}
export function AppNavigator() {
  const { tokenPair } = useAuth();
  return (
    <NavigationContainer>
      {!tokenPair ? (
        <Auth.Navigator
          screenOptions={{
            headerStyle: { backgroundColor: theme.card },
            headerTintColor: theme.ink,
            headerTitleStyle: { fontWeight: '700' },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: theme.bg },
          }}
        >
          <Auth.Screen name="Login" component={LoginScreen} options={{ title: 'Connexion' }} />
          <Auth.Screen name="OtpVerify" component={OtpVerifyScreen} options={{ title: 'Vérification OTP' }} />
        </Auth.Navigator>
      ) : (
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
          <Root.Screen name="ProductDetail" component={ProductDetailScreen} options={{ title: 'Fiche produit' }} />
          <Root.Screen name="Checkout" component={CheckoutScreen} options={{ title: 'Paiement' }} />
          <Root.Screen name="OrderTracking" component={OrderTrackingScreen} options={{ title: 'Suivi de commande' }} />
        </Root.Navigator>
      )}
    </NavigationContainer>
  );
}
