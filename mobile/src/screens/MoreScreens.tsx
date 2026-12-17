import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList, MainTabsParamList } from "../navigation/types";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { CameraView, useCameraPermissions } from "expo-camera";
import { theme } from "../theme/tokens";
import { Button } from "../components/common/Button";
import { Card } from "../components/common/Card";
import { TextField } from "../components/common/TextField";
import { PaymentPanel } from "../components/domain/PaymentPanel";
import { SubmitButton } from "../components/common/States";
import { StatusBadge } from "../components/common/StatusBadge";
import { formatCentsToEur } from "../utils/format";
import { cartSignature, useCart } from "../store/CartContext";
import { clearOrderIdempotencyKey, getOrCreateOrderIdempotencyKey } from "../api/idempotency";
import { sendClickstreamEvent } from "../api/clickstream";
import { apiRequest } from "../api/httpClient";
import { useAuth } from "../store/AuthContext";

export function QrScanScreen({ navigation }: BottomTabScreenProps<MainTabsParamList, "Scan">) {
  const [permission, requestPermission] = useCameraPermissions();
  const [barcode, setBarcode] = useState("");
  const lastScan = useRef("");
  const valid = /^\d{8,14}$/.test(barcode);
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
      <TextField
        label="Code-barres"
        required
        value={barcode}
        onChangeText={(text) => setBarcode(text.replace(/\D/g, "").slice(0, 14))}
        keyboardType="number-pad"
        hint={`8 à 14 chiffres, sans espace. ${barcode.length} saisi${barcode.length > 1 ? "s" : ""}.`}
        containerStyle={styles.field}
      />
      <Button label="Rechercher" disabled={!valid} onPress={() => open(barcode)} />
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
  const [createdOrderId, setCreatedOrderId] = useState<number | null>(null);

  /** Une commande non payée existe déjà : on la reprend si le panier est le même, sinon on l'annule. */
  async function releasePending(id: number): Promise<boolean> {
    const previous = await apiRequest<{ status: string; items: { product_id: number; quantity: number }[] }>(`/orders/${id}`)
      .catch((cause) => {
        if (cause?.status === 404 || cause?.status === 403) return null;      // commande d'un autre compte
        throw cause;
      });
    if (previous?.status === "PENDING") {
      setMessage(`La commande n° ${id} est encore en cours. Réessayez dans un instant.`);
      setRetryable(true);
      return false;
    }
    if (previous?.status === "AWAITING_PAYMENT") {
      if (cart.unchanged) {
        navigation.replace("OrderTracking", { orderId: id });
        return false;
      }
      await apiRequest(`/orders/${id}/cancel`, { method: "POST" });
    } else if (previous && ["PAID", "PREPARING", "DELIVERED"].includes(previous.status)) {
      cart.settle(previous.items);
      setMessage(`La commande n° ${id} est déjà payée. Vérifiez votre panier avant de commander à nouveau.`);
      return false;
    }
    cart.setPending(null);
    return true;
  }

  async function order() {
    if (!cart.items.length || loading) return;
    setLoading(true);
    setMessage("Commande en cours de traitement…");
    setRetryable(false);
    try {
      if (cart.pending && !(await releasePending(cart.pending.id))) return;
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
      if (created.status === "PENDING") {
        setMessage(`La commande n° ${created.id} est encore en cours. Réessayez : elle ne sera pas créée deux fois.`);
        setRetryable(true);
        return;
      }
      await clearOrderIdempotencyKey(201);
      setCreatedOrderId(created.id);
      setKey("");
      cart.setPending({ id: created.id, signature: cartSignature(cart.items) });      // le panier se vide au paiement
      navigation.replace("OrderTracking", { orderId: created.id });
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
        setMessage("La commande contient une valeur refusée. Vérifiez les quantités.");
      } else if (status === 503 || status === 429 || !status) {
        setMessage("Le service ne répond pas. Vous pouvez réessayer : la commande ne sera pas créée deux fois.");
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
      {cart.items.map((item) => (
        <View key={item.product.productId} style={styles.line}>
          <Text style={styles.lineName}>{item.quantity} × {item.product.name}</Text>
          <Text style={styles.price}>{formatCentsToEur(item.quantity * item.product.priceCents)}</Text>
        </View>
      ))}
      <Text style={styles.total}>Total : {formatCentsToEur(cart.totalCents)}</Text>
      {createdOrderId === null ? <Text style={[styles.muted, { marginBottom: 14 }]}>Confirmer réserve le stock. Vous payez à l’étape suivante.</Text> : null}
      {!tokenPair ? (
        <Card>
          <Text style={styles.muted}>Connectez-vous pour commander et payer. Votre panier est gardé.</Text>
          <TouchableOpacity style={styles.button} onPress={() => navigation.navigate("Login")}>
            <Text style={styles.buttonText}>Se connecter et commander</Text>
          </TouchableOpacity>
        </Card>
      ) : null}
      {message ? <Text style={styles.warning} accessibilityRole="alert">{message}</Text> : null}
      {createdOrderId !== null ? (
        <Card>
          <Text style={styles.name}>Commande n° {createdOrderId} créée.</Text>
        </Card>
      ) : tokenPair ? (
        <SubmitButton
          label={retryable ? "Réessayer la confirmation" : "Confirmer la commande"}
          loading={loading}
          disabled={!cart.items.length || loading}
          onPress={() => void order()}
        />
      ) : null}
    </ScrollView>
  );
}

const REASONS: Record<string, string> = {
  SIMULATION_REFUSED: "La banque a refusé la carte. Vous n’avez pas été débité.",
  AMOUNT_LIMIT_EXCEEDED_200_EUR: "Paiement refusé au-dessus de 200 €. Vous n’avez pas été débité.",
  PAYMENT_REFUSED: "Paiement refusé. Vous n’avez pas été débité.",
  CUSTOMER_CANCELLED: "Vous avez annulé cette commande.",
  STAFF_CANCELLED: "L’équipe Zando a annulé cette commande.",
  PAYMENT_EXPIRED: "Le délai de paiement est dépassé.",
  INSUFFICIENT_STOCK: "Il n’y avait plus assez de stock.",
  STOCK_UNAVAILABLE: "Le service Stock ne répondait pas.",
  PAYMENT_UNAVAILABLE: "Le service Paiement ne répondait pas. Vous n’avez pas été débité.",
  RECOVERED: "Commande fermée après une panne. Vous n’avez pas été débité.",
};

export function OrderTrackingScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, "OrderTracking">) {
  const orderId = route.params.orderId;
  type TrackedOrder = {
    id: number;
    status: string;
    total_cents: number;
    created_at: string;
    failure_reason?: string | null;
    payment_deadline?: string | null;
    items: { product_id: number; product_name: string; quantity: number; unit_price_cents: number }[];
  };
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const cart = useCart();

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

  const { pending, setPending, settle } = cart;
  useEffect(() => {
    if (!order || pending?.id !== order.id) return;
    if (["PAID", "PREPARING", "DELIVERED"].includes(order.status)) settle(order.items);
    else if (order.status === "PAYMENT_FAILED" || order.status === "CANCELLED") setPending(null);
  }, [order, pending, setPending, settle]);

  const orderAgain = () => {
    if (!order) return;
    order.items.forEach((item) => {
      cart.put({ productId: item.product_id, barcode: "", name: item.product_name, category: "", priceCents: item.unit_price_cents, status: "active" }, item.quantity);
    });
    navigation.navigate("MainTabs", { screen: "Cart" });
  };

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
            {order.failure_reason ? <Text style={styles.reason}>{REASONS[order.failure_reason] ?? "La commande n’a pas abouti."}</Text> : null}
          </Card>
          {order.status === "AWAITING_PAYMENT" ? (
            <PaymentPanel orderId={order.id} totalCents={order.total_cents} deadline={order.payment_deadline ?? null} onDone={refreshOrder} />
          ) : null}
          {order.status === "PAYMENT_FAILED" || order.status === "CANCELLED" ? (
            <Button label="Commander à nouveau" onPress={orderAgain} style={styles.again} />
          ) : null}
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
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: theme.bg, padding: 16 }, line: { flexDirection: "row", justifyContent: "space-between", gap: 12, paddingVertical: 4 }, lineName: { color: theme.ink, flexShrink: 1 }, reason: { color: theme.ink, marginTop: 8 }, again: { marginVertical: 10 }, field: { marginVertical: 12 }, name: { color: theme.ink, fontWeight: "700" }, price: { fontFamily: theme.fontMono, fontWeight: "700", marginTop: 6 }, muted: { color: theme.muted }, orderHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }, camera: { flex: 1, borderRadius: theme.radius.md }, button: { backgroundColor: theme.accent, borderRadius: theme.radius.md, padding: 14, alignItems: "center", marginVertical: 8 }, buttonText: { color: "#FFF", fontWeight: "700" }, warning: { color: theme.warn, backgroundColor: theme.warnBg, padding: 12, borderRadius: theme.radius.md, marginVertical: 8 }, total: { fontFamily: theme.fontMono, fontWeight: "700", fontSize: 18, marginVertical: 10 } });
