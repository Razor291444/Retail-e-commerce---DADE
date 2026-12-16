import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList, MainTabsParamList } from "../navigation/types";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { CameraView, useCameraPermissions } from "expo-camera";
import { theme } from "../theme/tokens";
import { Card } from "../components/common/Card";
import { EmptyState, SubmitButton } from "../components/common/States";
import { StatusBadge } from "../components/common/StatusBadge";
import { formatCentsToEur } from "../utils/format";
import { useCart } from "../store/CartContext";
import { clearOrderIdempotencyKey, getOrCreateOrderIdempotencyKey } from "../api/idempotency";
import { sendClickstreamEvent } from "../api/clickstream";
import { apiRequest } from "../api/httpClient";
import { fetchActiveAlerts, type AlertItem } from "../api/alerts";

export function QrScanScreen({ navigation }: BottomTabScreenProps<MainTabsParamList, "Scan">) {
  const [permission, requestPermission] = useCameraPermissions();
  const [barcode, setBarcode] = useState("");
  if (!permission) return <View style={styles.page}><Text>Chargement de la caméra…</Text></View>;
  if (!permission.granted) return <View style={styles.page}><Text style={styles.title}>Permission caméra</Text><Text style={styles.muted}>Autorisez la caméra ou saisissez un code-barres EAN ci-dessous.</Text><TouchableOpacity style={styles.button} onPress={requestPermission}><Text style={styles.buttonText}>Autoriser</Text></TouchableOpacity><TextInput style={styles.input} value={barcode} onChangeText={setBarcode} placeholder="Code-barres EAN" keyboardType="number-pad" /><TouchableOpacity style={styles.button} onPress={() => { void sendClickstreamEvent("QR_SCAN", { barcode }); navigation.navigate("Catalog"); }}><Text style={styles.buttonText}>Rechercher</Text></TouchableOpacity></View>;
  return <View style={styles.page}><CameraView style={styles.camera} onBarcodeScanned={({ data }) => { void sendClickstreamEvent("QR_SCAN", { barcode: data }); }} /><TextInput style={styles.input} value={barcode} onChangeText={setBarcode} placeholder="Saisie manuelle EAN" keyboardType="number-pad" /></View>;
}

export function CartScreen({ navigation }: BottomTabScreenProps<MainTabsParamList, "Cart">) {
  const cart = useCart();
  return <View style={styles.page}><Text style={styles.title}>Panier</Text>{cart.items.length ? <><ScrollView>{cart.items.map((item) => <Card key={item.product.productId}><Text style={styles.name}>{item.product.name}</Text><Text style={styles.price}>{formatCentsToEur(item.product.priceCents)}</Text><View style={styles.quantity}><TouchableOpacity onPress={() => cart.setQuantity(item.product.productId, item.quantity - 1)}><Text style={styles.quantityButton}>−</Text></TouchableOpacity><Text style={styles.quantityText}>{item.quantity}</Text><TouchableOpacity onPress={() => cart.setQuantity(item.product.productId, item.quantity + 1)}><Text style={styles.quantityButton}>+</Text></TouchableOpacity></View></Card>)}</ScrollView>{cart.totalCents > 20000 && <Text style={styles.warning}>Au-dessus de 200 €, le Paiement sera refusé et la Saga compense la réservation.</Text>}<Text style={styles.total}>Total : {formatCentsToEur(cart.totalCents)}</Text><TouchableOpacity style={styles.button} onPress={() => navigation.getParent()?.navigate("Checkout")}><Text style={styles.buttonText}>Continuer vers le paiement</Text></TouchableOpacity></> : <EmptyState title="Votre panier est vide" action="Parcourir le catalogue" onAction={() => navigation.navigate("Catalog")} />}</View>;
}

export function AlertsScreen() {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const items = await fetchActiveAlerts();
        if (active) {
          setAlerts(items);
          setError("");
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Alertes indisponibles.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return <ScrollView style={styles.page}><Text style={styles.title}>Alertes actives</Text><Text style={styles.muted}>Actualisées toutes les 15 secondes depuis le service Alertes.</Text>{loading ? <Text style={styles.muted}>Chargement des alertes…</Text> : null}{error ? <Text style={styles.warning}>{error}</Text> : null}{alerts.length ? alerts.map((alert) => <Card key={alert.id}><Text style={styles.name}>{alert.title}</Text><Text style={styles.muted}>{alert.message}</Text><Text style={styles.alertMeta}>{alert.source} · {new Date(alert.occurred_at).toLocaleString()}</Text><Text style={alert.severity === "critical" ? styles.warning : styles.alertSeverity}>{alert.severity.toUpperCase()}</Text></Card>) : !loading && !error ? <Text style={styles.muted}>Aucune alerte active.</Text> : null}</ScrollView>;
}

export function CheckoutScreen() {
  const cart = useCart();
  const [loading, setLoading] = useState(false);
  const [key, setKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [completedOrderId, setCompletedOrderId] = useState<number | null>(null);

  async function pay() {
    if (!cart.items.length || loading) return;
    setLoading(true);
    setMessage(null);
    setRetryable(false);
    try {
      const idempotencyKey = key || await getOrCreateOrderIdempotencyKey();
      setKey(idempotencyKey);
      void sendClickstreamEvent("CHECKOUT_STARTED");
      const created = await apiRequest<{ id: number }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          items: cart.items.map((item) => ({
            product_id: item.product.productId,
            quantity: item.quantity,
          })),
        }),
      }, idempotencyKey);
      await clearOrderIdempotencyKey(201);
      setCompletedOrderId(created.id);
      setKey("");
      cart.clear();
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
        setMessage("La commande ne peut pas être traitée. Vérifiez les produits et les quantités.");
      } else {
        setMessage("La confirmation n’a pas abouti. Vous pouvez réessayer sans risque de doublon.");
        setRetryable(true);
      }
    } finally {
      setLoading(false);
    }
  }
  return (
    <ScrollView style={styles.page}>
      <Text style={styles.title}>Finaliser la commande</Text>
      <Text style={styles.total}>Total : {formatCentsToEur(cart.totalCents)}</Text>
      {message ? <Text style={styles.warning} accessibilityRole="alert">{message}</Text> : null}
      {completedOrderId !== null ? (
        <Card>
          <Text style={styles.name}>Commande #{completedOrderId} confirmée.</Text>
        </Card>
      ) : (
        <SubmitButton
          label={retryable ? "Réessayer la confirmation" : "Confirmer la commande"}
          loading={loading}
          disabled={!cart.items.length}
          onPress={() => void pay()}
        />
      )}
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
      const result = await apiRequest<TrackedOrder>(`/api/orders/${orderId}`);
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
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: theme.bg, padding: 16 }, title: { fontSize: 24, color: theme.ink, fontWeight: "700", marginBottom: 16 }, name: { color: theme.ink, fontWeight: "700" }, price: { fontFamily: theme.fontMono, fontWeight: "700", marginTop: 6 }, muted: { color: theme.muted }, orderHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }, alertMeta: { color: theme.muted, fontSize: 12, marginTop: 8 }, alertSeverity: { color: theme.accent, fontWeight: "700", marginTop: 6 }, camera: { flex: 1, borderRadius: theme.radius.md }, input: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12, marginVertical: 12 }, button: { backgroundColor: theme.accent, borderRadius: theme.radius.md, padding: 14, alignItems: "center", marginVertical: 8 }, buttonText: { color: "#FFF", fontWeight: "700" }, quantity: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: 8 }, quantityButton: { fontSize: 24, color: theme.accent, paddingHorizontal: 12 }, quantityText: { fontFamily: theme.fontMono }, warning: { color: theme.warn, backgroundColor: theme.warnBg, padding: 12, borderRadius: theme.radius.md, marginVertical: 8 }, total: { fontFamily: theme.fontMono, fontWeight: "700", fontSize: 18, marginVertical: 10 } });
