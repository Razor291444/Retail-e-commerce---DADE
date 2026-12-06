import React, { useMemo, useState } from "react";
import { FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import type { MainTabsParamList } from "../navigation/types";
import { demoProducts } from "../api/demo";
import { CatalogSkeleton, EmptyState, OfflineBanner } from "../components/common/States";
import { Card } from "../components/common/Card";
import { NutriScoreBadge } from "../components/domain/DomainComponents";
import { formatCentsToEur } from "../utils/format";
import { theme } from "../theme/tokens";
import { useNetwork } from "../store/NetworkContext";
import { useCart } from "../store/CartContext";
import { sendClickstreamEvent } from "../api/clickstream";

export function CatalogScreen({ navigation }: BottomTabScreenProps<MainTabsParamList, "Catalog">) {
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<"B2C" | "B2B">("B2C");
  const [loading] = useState(false);
  const online = useNetwork();
  const cart = useCart();
  const products = useMemo(() => demoProducts.filter((product) => product.name.toLowerCase().includes(search.toLowerCase()) && (mode === "B2C" || product.terroirB2b)), [search, mode]);
  return (
    <View style={styles.page}>
      <OfflineBanner offline={!online} />
      <View style={styles.switch}>
        <TouchableOpacity onPress={() => setMode("B2C")}><Text style={mode === "B2C" ? styles.active : styles.option}>Courses B2C</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => setMode("B2B")}><Text style={mode === "B2B" ? styles.active : styles.option}>TerroirDirect B2B</Text></TouchableOpacity>
      </View>
      <TextInput style={styles.search} placeholder="Rechercher un produit" value={search} onChangeText={setSearch} />
      <Text style={styles.filters}>Tous · Frais · Épicerie · Fruits</Text>
      {loading ? <CatalogSkeleton /> : products.length ? (
        <FlatList data={products} keyExtractor={(item) => item.barcode} renderItem={({ item }) => (
          <Card>
            <TouchableOpacity onPress={() => {
              void sendClickstreamEvent("PRODUCT_VIEW", { productId: item.productId });
              navigation.getParent()?.navigate("ProductDetail", { productId: item.productId });
            }}>
              <View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.name}>{item.name}</Text><Text style={styles.muted}>{item.category}</Text></View><NutriScoreBadge score={item.nutriscore} /></View>
              <Text style={styles.price}>{formatCentsToEur(item.priceCents)}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.add} onPress={() => { cart.setMode(mode); cart.add(item); void sendClickstreamEvent("CART_ADD", { productId: item.productId }); }}><Text style={styles.addText}>Ajouter</Text></TouchableOpacity>
          </Card>
        )} />
      ) : <EmptyState title="Aucun produit trouvé" action="Réinitialiser les filtres" onAction={() => setSearch("")} />}
    </View>
  );
}
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: theme.bg, padding: 12 }, switch: { flexDirection: "row", backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, marginBottom: 10 }, option: { flex: 1, padding: 10, textAlign: "center", color: theme.muted }, active: { flex: 1, padding: 10, textAlign: "center", color: theme.accent, fontWeight: "700" }, search: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12 }, filters: { color: theme.muted, marginVertical: 10 }, row: { flexDirection: "row", alignItems: "center" }, name: { color: theme.ink, fontWeight: "700" }, muted: { color: theme.muted }, price: { fontFamily: theme.fontMono, fontWeight: "700", marginTop: 8 }, add: { marginTop: 8, alignSelf: "flex-end", backgroundColor: theme.accent, borderRadius: theme.radius.sm, paddingHorizontal: 12, paddingVertical: 7 }, addText: { color: "#FFF", fontWeight: "700" } });
