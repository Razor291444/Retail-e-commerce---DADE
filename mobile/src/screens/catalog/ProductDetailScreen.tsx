import React, { useEffect, useState } from "react";
import {
  Image,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { graphqlRequest } from "../../api/graphqlClient";
import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { ErrorState, LoadingState } from "../../components/common/States";
import { StatusBadge } from "../../components/common/StatusBadge";
import { useCart } from "../../store/CartContext";
import { theme } from "../../theme/tokens";
import type { Product } from "../../types/models";
import { formatCentsToEur } from "../../utils/format";
import type { RootStackParamList } from "../../navigation/types";

type CatalogProduct = {
  productId: number;
  barcode: string | null;
  name: string;
  brand: string | null;
  category: string | null;
  imageUrl: string | null;
  price: number;
  quantity: number;
  status: "active" | "inactive";
};

const PRODUCT_QUERY = `
  query ProductDetail($productId: Int!) {
    product(productId: $productId) {
      productId
      barcode
      name
      brand
      category
      imageUrl
      price
      quantity
      status
    }
  }
`;

type Props = NativeStackScreenProps<RootStackParamList, "ProductDetail">;

export function ProductDetailScreen({ route }: Props) {
  const cart = useCart();
  const [product, setProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState<number | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [brand, setBrand] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void graphqlRequest<{ product: CatalogProduct | null }>(PRODUCT_QUERY, {
      productId: route.params.productId,
    })
      .then(({ product: result }) => {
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
          priceCents: Math.round(result.price * 100),
          status: result.status,
        });
        setQuantity(result.quantity);
        setImageUrl(result.imageUrl);
        setBrand(result.brand);
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause
              : new Error("Impossible de charger le produit."),
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [route.params.productId]);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        {loading ? <LoadingState label="Chargement du produit…" /> : null}
        {!loading && error ? <ErrorState error={error} /> : null}
        {!loading && !error && product ? (
          <>
            <Card>
              {imageUrl ? (
                <Image
                  source={{ uri: imageUrl }}
                  style={styles.image}
                  resizeMode="contain"
                  accessibilityLabel={`Image de ${product.name}`}
                />
              ) : null}
              <View style={styles.topRow}>
                <Text style={styles.eyebrow}>
                  {product.category || "Catégorie non renseignée"}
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
                <Text style={styles.metadataLabel}>Quantité catalogue</Text>
                <Text style={styles.metadataValue}>{quantity ?? "—"}</Text>
              </View>
            </Card>
            {product.status === "active" ? (
              <Button
                label="Ajouter au panier"
                onPress={() => cart.add(product)}
              />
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
  image: { width: "100%", height: 220, marginBottom: theme.spacing.md },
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
});
