import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList, MainTabsParamList } from "../navigation/types";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { CameraView, useCameraPermissions } from "expo-camera";
import { theme } from "../theme/tokens";
import { demoProducts } from "../api/demo";
import { Card } from "../components/common/Card";
import { EmptyState, SubmitButton } from "../components/common/States";
import { NutritionTable100g, NutriScoreBadge, TerroirB2bTierCard, StatusPill, OrderSagaTimeline } from "../components/domain/DomainComponents";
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

export function OrdersListScreen({ navigation }: BottomTabScreenProps<MainTabsParamList, "Orders">) {
  const orders = [{ id: 1042, status: "PAID" as const, totalCents: 11489 }, { id: 1041, status: "PREPARING" as const, totalCents: 28450 }];
  return <View style={styles.page}><Text style={styles.title}>Mes commandes</Text>{orders.length ? orders.map((order) => <TouchableOpacity key={order.id} onPress={() => navigation.getParent()?.navigate("OrderTracking", { orderId: order.id })}><Card><Text style={styles.name}>Commande #{order.id}</Text><StatusPill status={order.status} /><Text style={styles.price}>{formatCentsToEur(order.totalCents)}</Text></Card></TouchableOpacity>) : <EmptyState title="Aucune commande passée" action="Découvrir les produits" onAction={() => navigation.navigate("Catalog")} />}</View>;
}

export function AlertsScreen() {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [error, setError] = useState("");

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
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return <ScrollView style={styles.page}><Text style={styles.title}>Alertes en temps réel</Text>{error ? <Text style={styles.warning}>{error}</Text> : null}{alerts.length ? alerts.map((alert) => <Card key={alert.id}><Text style={styles.name}>{alert.title}</Text><Text style={styles.muted}>{alert.message}</Text><Text style={styles.alertMeta}>{alert.source} · {new Date(alert.occurred_at).toLocaleString()}</Text><Text style={alert.severity === "critical" ? styles.warning : styles.alertSeverity}>{alert.severity.toUpperCase()}</Text></Card>) : !error ? <Text style={styles.muted}>Aucune alerte active.</Text> : null}</ScrollView>;
}

export function ProductDetailScreen({ route }: NativeStackScreenProps<RootStackParamList, "ProductDetail">) {
  const cart = useCart();
  const product = demoProducts.find((item) => item.productId === route.params.productId) || demoProducts[0];
  return <ScrollView style={styles.page}><Text style={styles.title}>{product.name}</Text><NutriScoreBadge score={product.nutriscore} /><Text style={styles.price}>{formatCentsToEur(product.priceCents)}</Text><Text style={styles.muted}>Disponibilité : {product.stockQuantity || 18} unités</Text><Text style={styles.muted}>Allergènes : {product.allergens?.join(", ") || "Voir Open Food Facts"}</Text><NutritionTable100g nutrition={product.nutrition100g} allergens={product.allergens} />{product.terroirB2b && <TerroirB2bTierCard {...product.terroirB2b} />}<TouchableOpacity style={styles.button} onPress={() => cart.add(product)}><Text style={styles.buttonText}>Ajouter au panier</Text></TouchableOpacity></ScrollView>;
}

export function CheckoutScreen() {
  const cart = useCart();
  const [loading, setLoading] = useState(false);
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  async function pay() {
    setLoading(true);
    const idempotencyKey = key || await getOrCreateOrderIdempotencyKey();
    setKey(idempotencyKey);
    try {
      await sendClickstreamEvent("CHECKOUT_STARTED");
      await apiRequest("/orders", { method: "POST", body: JSON.stringify({ customer_id: 1, items: cart.items.map((item) => ({ product_id: item.product.productId, quantity: item.quantity, unit_price_cents: item.product.priceCents })) }) }, idempotencyKey);
      await clearOrderIdempotencyKey(201);
      setMessage("Commande confirmée");
      cart.clear();
    } catch (cause) {
      const error = cause as { status?: number; message?: string };
      if (error.status === 409 || error.status === 422) await clearOrderIdempotencyKey(error.status);
      setMessage(error.message || "Paiement ou réservation impossible");
    }
    finally { setLoading(false); }
  }
  return <ScrollView style={styles.page}><Text style={styles.title}>Checkout</Text><Text style={styles.total}>Total : {formatCentsToEur(cart.totalCents)}</Text>{key && <Text style={styles.muted}>Idempotency-Key : {key}</Text>}<Card><OrderSagaTimeline status={cart.totalCents > 20000 ? "PAYMENT_FAILED" : "PENDING"} /></Card>{message && <Text style={styles.warning}>{message}</Text>}<SubmitButton label="Payer" loading={loading} disabled={!cart.items.length} onPress={() => void pay()} /></ScrollView>;
}

export function OrderTrackingScreen({ route }: NativeStackScreenProps<RootStackParamList, "OrderTracking">) {
  const orderId = route.params.orderId;
  return <ScrollView style={styles.page}><Text style={styles.title}>Commande #{orderId}</Text><Card><Text style={styles.muted}>Lignes immuables · unit_price_cents figé à l'achat</Text><Text style={styles.name}>Pommes du verger local</Text><Text style={styles.price}>2 × {formatCentsToEur(299)}</Text></Card><OrderSagaTimeline status="DELIVERED" /></ScrollView>;
}
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: theme.bg, padding: 16 }, title: { fontSize: 24, color: theme.ink, fontWeight: "700", marginBottom: 16 }, name: { color: theme.ink, fontWeight: "700" }, price: { fontFamily: theme.fontMono, fontWeight: "700", marginTop: 6 }, muted: { color: theme.muted }, alertMeta: { color: theme.muted, fontSize: 12, marginTop: 8 }, alertSeverity: { color: theme.accent, fontWeight: "700", marginTop: 6 }, camera: { flex: 1, borderRadius: theme.radius.md }, input: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12, marginVertical: 12 }, button: { backgroundColor: theme.accent, borderRadius: theme.radius.md, padding: 14, alignItems: "center", marginVertical: 8 }, buttonText: { color: "#FFF", fontWeight: "700" }, quantity: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: 8 }, quantityButton: { fontSize: 24, color: theme.accent, paddingHorizontal: 12 }, quantityText: { fontFamily: theme.fontMono }, warning: { color: theme.warn, backgroundColor: theme.warnBg, padding: 12, borderRadius: theme.radius.md, marginVertical: 8 }, total: { fontFamily: theme.fontMono, fontWeight: "700", fontSize: 18, marginVertical: 10 } });
