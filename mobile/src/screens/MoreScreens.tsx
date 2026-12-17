import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList, MainTabsParamList } from "../navigation/types";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useNavigation } from "@react-navigation/native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { CameraView, useCameraPermissions } from "expo-camera";
import { theme } from "../theme/tokens";
import { Card } from "../components/common/Card";
import { SubmitButton } from "../components/common/States";
import { StatusBadge } from "../components/common/StatusBadge";
import { formatCentsToEur } from "../utils/format";
import { useCart } from "../store/CartContext";
import { clearOrderIdempotencyKey, getOrCreateOrderIdempotencyKey } from "../api/idempotency";
import { sendClickstreamEvent } from "../api/clickstream";
import { apiRequest } from "../api/httpClient";
import { useAuth } from "../store/AuthContext";

export function QrScanScreen({ navigation }: BottomTabScreenProps<MainTabsParamList, "Scan">) {
  const [permission, requestPermission] = useCameraPermissions();
  const [barcode, setBarcode] = useState("");
  const lastScan = useRef("");
  const open = (code: string) => {
    if (!/^\d{8,14}$/.test(code) || lastScan.current === code) return;
    lastScan.current = code; // la caméra relit le même code plusieurs fois par seconde
    setTimeout(() => { lastScan.current = ""; }, 3000);
    sendClickstreamEvent("QR_SCAN", { barcode: code }).catch(() => undefined);
    navigation.navigate("Catalog", { barcode: code });
  };
  if (!permission) return <View style={styles.page}><Text>Chargement de la caméra…</Text></View>;
  return (
    <View style={styles.page}>
      {permission.granted ? (
        <CameraView style={styles.camera} onBarcodeScanned={({ data }) => open(data)} />
      ) : (
        <TouchableOpacity style={styles.button} onPress={requestPermission}><Text style={styles.buttonText}>Autoriser la caméra</Text></TouchableOpacity>
      )}
      <TextInput style={styles.input} value={barcode} onChangeText={setBarcode} placeholder="Ou saisir le code-barres" keyboardType="number-pad" />
      <TouchableOpacity style={styles.button} onPress={() => open(barcode.trim())}><Text style={styles.buttonText}>Rechercher</Text></TouchableOpacity>
    </View>
  );
}

export function CheckoutScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const cart = useCart();
  const { tokenPair } = useAuth();
  const [loading, setLoading] = useState(false);
  const [key, setKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [completedOrderId, setCompletedOrderId] = useState<number | null>(null);

  async function pay() {
    if (!cart.items.length || loading) return;
    setLoading(true);
    setMessage("Commande en cours de traitement…");
    setRetryable(false);
    try {
      const idempotencyKey = key || await getOrCreateOrderIdempotencyKey();
      setKey(idempotencyKey);
      const created = await apiRequest<{ id: number; status: string }>("/orders", {
        method: "POST",
        body: JSON.stringify({
          items: cart.items.map((item) => ({
            product_id: item.product.productId,
            quantity: item.quantity,
          })),
        }),
      }, idempotencyKey);
      if (created.status !== "PAID") {
        setMessage(`Résultat à vérifier pour la commande #${created.id}. Reprenez avec la même clé, sans créer une nouvelle commande.`);
        setRetryable(true);
        return;
      }
      await clearOrderIdempotencyKey(201);
      setCompletedOrderId(created.id);
      setKey("");
      cart.clear();
      navigation.navigate("OrderTracking", { orderId: created.id });
    } catch (cause) {
      const status =
        typeof cause === "object" && cause !== null && "status" in cause &&
        typeof cause.status === "number" ? cause.status : undefined;
      if (status === 409 || status === 422) {
        await clearOrderIdempotencyKey(status);
        setKey("");
      }
      if (status === 401) {
        setMessage("Votre session a expiré. Reconnectez-vous pour continuer.");
      } else if (status === 403) {
        setMessage("Ce compte ne permet pas de passer une commande.");
      } else if (status === 409) {
        setMessage("Le stock ou le catalogue a changé. Vérifiez votre panier.");
      } else if (status === 422) {
        setMessage("Paiement refusé. Vous n’avez pas été débité. Au-dessus de 200 €, les commandes sont refusées.");
      } else if (status === 503 || status === 429 || !status) {
        setMessage("Résultat à vérifier auprès du service avant une nouvelle tentative. Vous pouvez reprendre avec la même clé sans créer de doublon.");
        setRetryable(true);
      } else {
        setMessage("La commande n’a pas pu être confirmée. Réessayez après avoir vérifié votre panier.");
      }
    } finally {
      setLoading(false);
    }
  }
  return (
    <ScrollView style={styles.page}>
      <Text style={styles.title}>Finaliser la commande</Text>
      <Text style={styles.total}>Total : {formatCentsToEur(cart.totalCents)}</Text>
      {!tokenPair ? (
        <Card>
          <Text style={styles.muted}>Vous pouvez parcourir le marché sans compte. Connectez-vous uniquement pour confirmer votre commande.</Text>
          <TouchableOpacity style={styles.button} onPress={() => navigation.navigate("Login")}>
            <Text style={styles.buttonText}>Se connecter pour commander</Text>
          </TouchableOpacity>
        </Card>
      ) : null}
      {message ? <Text style={styles.warning} accessibilityRole="alert">{message}</Text> : null}
      {completedOrderId !== null ? (
        <Card>
          <Text style={styles.name}>Commande #{completedOrderId} confirmée.</Text>
        </Card>
      ) : tokenPair ? (
        <SubmitButton
          label={retryable ? "Réessayer la confirmation" : "Confirmer la commande"}
          loading={loading}
          disabled={!cart.items.length || loading}
          onPress={() => void pay()}
        />
      ) : null}
    </ScrollView>
  );
}

export function OrderTrackingScreen({ route }: NativeStackScreenProps<RootStackParamList, "OrderTracking">) {
  const orderId = route.params.orderId;
  type TrackedOrder = {
    id: number;
    status: string;
    total_cents: number;
    created_at: string;
    items: { product_id: number; product_name: string; quantity: number; unit_price_cents: number }[];
  };
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const refreshOrder = useCallback(async () => {
    setError(null);
    try {
      const result = await apiRequest<TrackedOrder>(`/orders/${orderId}`);
      setOrder(result);
      setLastUpdated(new Date());
    } catch (cause: unknown) {
      const status =
        typeof cause === "object" && cause !== null && "status" in cause &&
        typeof cause.status === "number" ? cause.status : undefined;
      setError(
        status === 401 ? "Votre session a expiré. Reconnectez-vous."
        : status === 403 ? "Vous ne pouvez pas consulter cette commande."
        : status === 404 ? "Cette commande est introuvable."
        : "Impossible de charger le suivi de la commande.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orderId]);

  useEffect(() => {
    setLoading(true);
    void refreshOrder();
    const timer = setInterval(() => void refreshOrder(), 15_000);
    return () => clearInterval(timer);
  }, [refreshOrder]);

  return (
    <ScrollView
      style={styles.page}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void refreshOrder();
          }}
        />
      }
    >
      <Text style={styles.title}>Commande #{orderId}</Text>
      {loading ? <Text style={styles.muted}>Chargement du suivi…</Text> : null}
      {lastUpdated ? (
        <Text style={styles.muted}>
          Mis à jour à {lastUpdated.toLocaleTimeString("fr-FR")}
        </Text>
      ) : null}
      {error ? <Text style={styles.warning} accessibilityRole="alert">{error}</Text> : null}
      {order ? (
        <>
          <Card>
            <View style={styles.orderHeader}>
              <StatusBadge status={order.status} />
              <Text style={styles.price}>{formatCentsToEur(order.total_cents)}</Text>
            </View>
            <Text style={styles.muted}>
              {new Date(order.created_at).toLocaleString("fr-FR")}
            </Text>
          </Card>
          {order.items.map((item, index) => (
            <Card key={`${item.product_id}-${index}`}>
              <Text style={styles.name}>{item.product_name}</Text>
              <Text style={styles.muted}>
                {item.quantity} × {formatCentsToEur(item.unit_price_cents)}
              </Text>
            </Card>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: theme.bg, padding: 16 }, title: { fontSize: 24, color: theme.ink, fontWeight: "700", marginBottom: 16 }, name: { color: theme.ink, fontWeight: "700" }, price: { fontFamily: theme.fontMono, fontWeight: "700", marginTop: 6 }, muted: { color: theme.muted }, orderHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }, camera: { flex: 1, borderRadius: theme.radius.md }, input: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12, marginVertical: 12 }, button: { backgroundColor: theme.accent, borderRadius: theme.radius.md, padding: 14, alignItems: "center", marginVertical: 8 }, buttonText: { color: "#FFF", fontWeight: "700" }, warning: { color: theme.warn, backgroundColor: theme.warnBg, padding: 12, borderRadius: theme.radius.md, marginVertical: 8 }, total: { fontFamily: theme.fontMono, fontWeight: "700", fontSize: 18, marginVertical: 10 } });
