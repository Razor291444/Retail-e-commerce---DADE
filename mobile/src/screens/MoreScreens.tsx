import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList, MainTabsParamList } from "../navigation/types";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useNavigation } from "@react-navigation/native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { CameraView, useCameraPermissions } from "expo-camera";
import { environment } from "../config/environment";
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
import { fetchActiveAlerts, type AlertItem } from "../api/alerts";

export function QrScanScreen({ navigation }: BottomTabScreenProps<MainTabsParamList, "Scan">) {
  const [permission, requestPermission] = useCameraPermissions();
  const [barcode, setBarcode] = useState("");
  if (!permission) return <View style={styles.page}><Text>Chargement de la caméra…</Text></View>;
  if (!permission.granted) return <View style={styles.page}><Text style={styles.title}>Permission caméra</Text><Text style={styles.muted}>Autorisez la caméra ou saisissez un code-barres EAN ci-dessous.</Text><TouchableOpacity style={styles.button} onPress={requestPermission}><Text style={styles.buttonText}>Autoriser</Text></TouchableOpacity><TextInput style={styles.input} value={barcode} onChangeText={setBarcode} placeholder="Code-barres EAN" keyboardType="number-pad" /><TouchableOpacity style={styles.button} onPress={() => { void sendClickstreamEvent("QR_SCAN", { barcode }); navigation.navigate("Catalog"); }}><Text style={styles.buttonText}>Rechercher</Text></TouchableOpacity></View>;
  return <View style={styles.page}><CameraView style={styles.camera} onBarcodeScanned={({ data }) => { void sendClickstreamEvent("QR_SCAN", { barcode: data }); }} /><TextInput style={styles.input} value={barcode} onChangeText={setBarcode} placeholder="Saisie manuelle EAN" keyboardType="number-pad" /></View>;
}

export function AlertsScreen() {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [search, setSearch] = useState("");
  const [pageSize, setPageSize] = useState(20);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const refresh = useCallback(async () => {
    setError("");
    try {
      const result = await fetchActiveAlerts({ search, limit: pageSize, offset });
      setAlerts(result.items);
      setTotal(result.total);
      setLastUpdated(new Date());
    } catch (cause) {
      const status = typeof cause === "object" && cause !== null && "status" in cause
        ? cause.status
        : undefined;
      setError(
        status === 401 ? "Votre session a expiré. Reconnectez-vous."
        : status === 403 ? "Vous ne pouvez pas consulter ces alertes."
        : status === 404 ? "Le service d’alertes est indisponible."
        : status === 429 ? "Trop de requêtes. Patientez avant d’actualiser."
        : "Impossible de charger les alertes pour le moment.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [offset, pageSize, search]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      const timer = setInterval(() => void refresh(), 30000);
      return () => clearInterval(timer);
    }, [refresh]),
  );

  return (
    <ScrollView
      style={styles.page}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void refresh();
          }}
        />
      }
    >
      <Text style={styles.title}>Alertes actives</Text>
      <Text style={styles.muted}>Alertes réelles reçues du service.</Text>
      {lastUpdated ? <Text style={styles.muted}>Mise à jour : {lastUpdated.toLocaleTimeString("fr-FR")}</Text> : null}
      <TextInput
        value={search}
        onChangeText={(value) => {
          setSearch(value);
          setOffset(0);
        }}
        placeholder="Rechercher une alerte"
        accessibilityLabel="Rechercher parmi les alertes"
        style={styles.input}
      />
      <TouchableOpacity
        onPress={() => {
          setPageSize((current) => current === 20 ? 50 : current === 50 ? 100 : 20);
          setOffset(0);
        }}
      >
        <Text style={styles.muted}>Afficher {pageSize} alertes par page</Text>
      </TouchableOpacity>
      {loading ? <Text style={styles.muted}>Chargement des alertes…</Text> : null}
      {error ? <Text style={styles.warning} accessibilityRole="alert">{error}</Text> : null}
      {alerts.length ? alerts.map((alert) => <Card key={alert.id}><Text style={styles.name}>{alert.title}</Text><Text style={styles.muted}>{alert.message}</Text><Text style={styles.alertMeta}>{alert.source} · {new Date(alert.occurred_at).toLocaleString()}</Text><Text style={alert.severity === "critical" ? styles.warning : styles.alertSeverity}>{alert.severity.toUpperCase()}</Text></Card>) : !loading && !error ? <Text style={styles.muted}>Aucune alerte active.</Text> : null}
      <View style={styles.pagination}>
        <TouchableOpacity
          disabled={offset === 0}
          onPress={() => setOffset((current) => Math.max(0, current - pageSize))}
        ><Text style={styles.alertSeverity}>Précédent</Text></TouchableOpacity>
        <Text style={styles.muted}>Page {Math.floor(offset / pageSize) + 1} · {total} alertes</Text>
        <TouchableOpacity
          disabled={offset + alerts.length >= total}
          onPress={() => setOffset((current) => current + pageSize)}
        ><Text style={styles.alertSeverity}>Suivant</Text></TouchableOpacity>
      </View>
    </ScrollView>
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
  const [paymentOutcome, setPaymentOutcome] = useState<"accepted" | "refused" | null>(null);

  async function pay() {
    if (!cart.items.length || loading) return;
    setLoading(true);
    setMessage("Commande en cours de traitement…");
    setRetryable(false);
    try {
      const idempotencyKey = key || await getOrCreateOrderIdempotencyKey();
      setKey(idempotencyKey);
      const created = await apiRequest<{ id: number; status: string }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          items: cart.items.map((item) => ({
            product_id: item.product.productId,
            quantity: item.quantity,
          })),
          ...(environment.paymentSimulationEnabled
            ? { payment_outcome: paymentOutcome }
            : {}),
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
      const detail =
        typeof cause === "object" && cause !== null && "message" in cause &&
        typeof cause.message === "string" ? cause.message : undefined;
      if (status === 409 || status === 422) {
        await clearOrderIdempotencyKey(status);
        setKey("");
      }
      if (status === 401) {
        setMessage("Votre session a expiré. Reconnectez-vous pour continuer.");
      } else if (status === 403) {
        setMessage("Ce compte ne permet pas de passer une commande.");
      } else if (status === 409) {
        if (detail === "Insufficient stock") {
          setMessage("Stock insuffisant pour un ou plusieurs articles. Mettez votre panier à jour.");
        } else if (/^Product \d+ is unavailable$/.test(detail ?? "")) {
          setMessage("Un produit de votre panier n'est plus disponible dans le catalogue. Retirez-le ou actualisez-le.");
        } else if (detail === "Idempotency key was reused with another order") {
          setMessage("Votre panier a changé depuis une tentative précédente. Vérifiez-le puis confirmez à nouveau.");
        } else if (detail === "Idempotent order record is unavailable") {
          setMessage("La tentative précédente est introuvable. Actualisez votre panier avant de recommencer.");
        } else {
          setMessage("La commande entre en conflit avec l’état actuel du stock ou du catalogue. Vérifiez votre panier.");
        }
      } else if (status === 422) {
        setMessage(environment.paymentSimulationEnabled && paymentOutcome === "refused"
          ? "Paiement refusé par le simulateur. La commande n’est pas payée."
          : "La commande ne peut pas être traitée. Vérifiez les produits et les quantités.");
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
      {tokenPair && environment.paymentSimulationEnabled ? (
        <View style={styles.paymentOptions}>
          <Text style={styles.name}>Mode de test — aucune donnée bancaire n’est demandée.</Text>
          <TouchableOpacity
            style={[styles.paymentOption, paymentOutcome === "accepted" && styles.paymentOptionSelected]}
            onPress={() => setPaymentOutcome("accepted")}
            accessibilityRole="radio"
            accessibilityState={{ selected: paymentOutcome === "accepted" }}
          >
            <Text style={styles.paymentOptionText}>Paiement accepté</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.paymentOption, paymentOutcome === "refused" && styles.paymentOptionSelected]}
            onPress={() => setPaymentOutcome("refused")}
            accessibilityRole="radio"
            accessibilityState={{ selected: paymentOutcome === "refused" }}
          >
            <Text style={styles.paymentOptionText}>Paiement refusé</Text>
          </TouchableOpacity>
        </View>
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
          disabled={!cart.items.length || loading || (environment.paymentSimulationEnabled && !paymentOutcome)}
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
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: theme.bg, padding: 16 }, title: { fontSize: 24, color: theme.ink, fontWeight: "700", marginBottom: 16 }, name: { color: theme.ink, fontWeight: "700" }, price: { fontFamily: theme.fontMono, fontWeight: "700", marginTop: 6 }, muted: { color: theme.muted }, paymentOptions: { gap: 8, marginBottom: 14 }, paymentOption: { borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12, backgroundColor: theme.card }, paymentOptionSelected: { borderColor: theme.accent, backgroundColor: theme.accentSoft }, paymentOptionText: { color: theme.ink, fontWeight: "600" }, orderHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }, alertMeta: { color: theme.muted, fontSize: 12, marginTop: 8 }, alertSeverity: { color: theme.accent, fontWeight: "700", marginTop: 6 }, pagination: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12 }, camera: { flex: 1, borderRadius: theme.radius.md }, input: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12, marginVertical: 12 }, button: { backgroundColor: theme.accent, borderRadius: theme.radius.md, padding: 14, alignItems: "center", marginVertical: 8 }, buttonText: { color: "#FFF", fontWeight: "700" }, warning: { color: theme.warn, backgroundColor: theme.warnBg, padding: 12, borderRadius: theme.radius.md, marginVertical: 8 }, total: { fontFamily: theme.fontMono, fontWeight: "700", fontSize: 18, marginVertical: 10 } });
