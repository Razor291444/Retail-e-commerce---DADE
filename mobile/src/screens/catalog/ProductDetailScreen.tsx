import React, { useEffect, useState } from "react";
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { graphqlRequest } from "../../api/graphqlClient";
import { apiRequest } from "../../api/httpClient";
import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { ErrorState, LoadingState } from "../../components/common/States";
import { StatusBadge } from "../../components/common/StatusBadge";
import { useCart } from "../../store/CartContext";
import { theme } from "../../theme/tokens";
import type { Product } from "../../types/models";
import { categoryIcon, categoryLabel } from "../../utils/categories";
import { formatCentsToEur } from "../../utils/format";
import type { RootStackParamList } from "../../navigation/types";

type CatalogProduct = {
  productId: number;
  barcode: string | null;
  name: string;
  brand: string | null;
  category: string | null;
  priceCents: number;
  status: "ACTIVE" | "INACTIVE";
};

const PRODUCT_QUERY = `
  query ProductDetail($productId: Int!) {
    product(productId: $productId) {
      productId
      barcode
      name
      brand
      category
      priceCents
      status
    }
  }
`;

type Props = NativeStackScreenProps<RootStackParamList, "ProductDetail">;

export function ProductDetailScreen({ route, navigation }: Props) {
  const cart = useCart();
  const [product, setProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState<number | null>(null);
  const [brand, setBrand] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [inventoryError, setInventoryError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setQuantity(null);
    setInventoryError(null);
    async function loadProduct() {
      try {
        const { product: result } = await graphqlRequest<{
          product: CatalogProduct | null;
        }>(PRODUCT_QUERY, { productId: route.params.productId });
        if (!active) return;
        if (!result) {
          setError(new Error("Produit introuvable dans le catalogue."));
          return;
        }
        setProduct({
          productId: result.productId,
          barcode: result.barcode ?? "",
          name: result.name,
          category: result.category ?? "",
          priceCents: result.priceCents,
          status: result.status === "ACTIVE" ? "active" : "inactive",
        });
        setBrand(result.brand);
      } catch (cause: unknown) {
        if (active) {
          setError(
            cause instanceof Error
              ? cause
              : new Error("Impossible de charger le produit."),
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadProduct();
    return () => {
      active = false;
    };
  }, [route.params.productId]);

  const productId = product?.productId;
  const inCart = cart.items.find((entry) => entry.product.productId === productId)?.quantity ?? 0;
  useEffect(() => {
    if (productId === undefined) return;
    let active = true;
    const refreshStock = async () => {
      try {
        const inventory = await apiRequest<{ items: { available_quantity: number }[] }>(
          `/inventory/availability?product_ids=${productId}`,
        );
        if (active) {
          setQuantity(inventory.items[0]?.available_quantity ?? 0);
          setInventoryError(null);
        }
      } catch {
        if (active) {
          setQuantity(null);
          setInventoryError("Le stock de ce produit est momentanément indisponible.");
        }
      }
    };
    void refreshStock();
    const timer = setInterval(() => void refreshStock(), 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [productId]);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        {loading ? <LoadingState label="Chargement du produit…" /> : null}
        {!loading && error ? <ErrorState error={error} /> : null}
        {!loading && !error && product ? (
          <>
            <Card>
              <View style={styles.image}>
                <Text style={styles.icon}>{categoryIcon(product.category)}</Text>
              </View>
              <View style={styles.topRow}>
                <Text style={styles.eyebrow}>
                  {categoryLabel(product.category)}
                </Text>
                <StatusBadge status={product.status} />
              </View>
              <Text style={styles.name}>{product.name}</Text>
              {brand ? <Text style={styles.brand}>{brand}</Text> : null}
              <Text style={styles.price}>
                {formatCentsToEur(product.priceCents)}
              </Text>
              <View style={styles.metadata}>
                <Text style={styles.metadataLabel}>Code-barres</Text>
                <Text style={styles.metadataValue}>
                  {product.barcode || "Non renseigné"}
                </Text>
              </View>
              <View style={styles.metadata}>
                <Text style={styles.metadataLabel}>Stock disponible</Text>
                <Text style={styles.metadataValue}>
                  {quantity === null ? "Indisponible" : quantity}
                </Text>
              </View>
              {inventoryError ? (
                <Text style={styles.inventoryError}>{inventoryError}</Text>
              ) : null}
            </Card>
            {product.status === "active" ? (
              <>
                {inCart > 0 ? <Text accessibilityLiveRegion="polite" style={styles.added}>{inCart} dans votre panier</Text> : null}
                <Button label="Ajouter au panier" disabled={quantity !== null && inCart >= quantity} onPress={() => cart.add(product)} />
                {inCart > 0 ? <Button label="Voir le panier" onPress={() => navigation.navigate("MainTabs", { screen: "Cart" })} /> : null}
              </>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  content: { padding: theme.spacing.lg, gap: theme.spacing.md },
  image: { height: 180, marginBottom: theme.spacing.md, borderRadius: 12, backgroundColor: "#F5F5F0", alignItems: "center", justifyContent: "center" },
  icon: { fontSize: 84 },
  added: { textAlign: "center", fontWeight: "600" },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: theme.spacing.sm,
  },
  eyebrow: { color: theme.muted, fontSize: 12, fontWeight: "600" },
  name: {
    color: theme.ink,
    fontSize: 22,
    fontWeight: "700",
    marginTop: theme.spacing.sm,
  },
  brand: { color: theme.muted, fontSize: 14, marginTop: theme.spacing.xs },
  price: {
    color: theme.accent,
    fontSize: 20,
    fontWeight: "700",
    marginTop: theme.spacing.md,
  },
  metadata: {
    borderTopWidth: 1,
    borderTopColor: theme.line,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  metadataLabel: { color: theme.muted, fontSize: 13 },
  metadataValue: {
    color: theme.ink,
    fontFamily: theme.fontMono,
    fontSize: 13,
  },
  inventoryError: { color: theme.bad, fontSize: 12, marginBottom: theme.spacing.sm },
});
