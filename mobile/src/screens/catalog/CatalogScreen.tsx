import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { graphqlClient } from '../../api/graphqlClient';
import { useCartStore } from '../../store/cartStore';

export interface MobileProduct {
  productId: number;
  barcode: string;
  name: string;
  category: string;
  priceCents: number;
  nutriscore?: 'A' | 'B' | 'C' | 'D' | 'E';
  allergens?: string[];
  nutrition100g?: {
    energyKcal: number;
    fatG: number;
    saturatedFatG: number;
    carbsG: number;
    sugarsG: number;
    proteinsG: number;
    saltG: number;
  };
  terroirB2b?: {
    isB2bLocal: boolean;
    producerName?: string;
    tiers?: { minQty: number; unitPriceCents: number }[];
  };
}

const MOBILE_CATALOG_QUERY = `
  query MobileCatalog($search: String, $onlyB2b: Boolean) {
    products(search: $search, onlyTerroirB2b: $onlyB2b, includeInactive: false) {
      productId
      barcode
      name
      category
      priceCents
      nutriscore
      allergens
      nutrition100g {
        energyKcal
        fatG
        saturatedFatG
        carbsG
        sugarsG
        proteinsG
        saltG
      }
      terroirB2b {
        isB2bLocal
        producerName
        tiers {
          minQty
          unitPriceCents
        }
      }
    }
  }
`;

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

export const CatalogScreen: React.FC<{ navigation: any }> = ({
  navigation,
}) => {
  const addItem = useCartStore((s) => s.addItem);
  const [items, setItems] = useState<MobileProduct[]>([]);
  const [search, setSearch] = useState('');
  const [b2bMode, setB2bMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await graphqlClient.request<{ products: MobileProduct[] }>(
        MOBILE_CATALOG_QUERY,
        {
          search: search.trim() || null,
          onlyB2b: b2bMode,
        }
      );
      setItems(data.products ?? []);
    } catch (err: any) {
      setErrorMsg(
        err?.status === 503
          ? 'Catalogue momentanément indisponible (HTTP 503).'
          : err?.message || 'Erreur réseau sur /v1/graphql.'
      );
    } finally {
      setLoading(false);
    }
  }, [search, b2bMode]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TextInput
          placeholder="Rechercher produit ou EAN..."
          placeholderTextColor="#9CA3AF"
          value={search}
          onChangeText={setSearch}
          style={styles.searchInput}
        />
        <View style={styles.channelRow}>
          <Pressable
            onPress={() => setB2bMode(false)}
            style={[styles.chip, !b2bMode && styles.chipActive]}
          >
            <Text style={[styles.chipText, !b2bMode && styles.chipTextActive]}>
              Courses B2C
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setB2bMode(true)}
            style={[styles.chip, b2bMode && styles.chipActive]}
          >
            <Text style={[styles.chipText, b2bMode && styles.chipTextActive]}>
              TerroirDirect B2B
            </Text>
          </Pressable>
        </View>
      </View>

      {errorMsg && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
          <Pressable onPress={loadCatalog}>
            <Text style={styles.retryText}>Réessayer</Text>
          </Pressable>
        </View>
      )}

      {loading ? (
        <ActivityIndicator style={{ marginTop: 32 }} color="#2563EB" />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => String(item.productId)}
          contentContainerStyle={{ padding: 14, gap: 10 }}
          ListEmptyComponent={
            <Text style={styles.empty}>Aucun produit disponible.</Text>
          }
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.nutri}>
                  Nutri-Score {item.nutriscore ?? 'C'}
                </Text>
                {item.terroirB2b?.isB2bLocal && (
                  <Text style={styles.b2bTag}>
                    {item.terroirB2b.producerName ?? 'TerroirDirect B2B'}
                  </Text>
                )}
              </View>
              <Text style={styles.title}>{item.name}</Text>
              <Text style={styles.ean}>EAN {item.barcode}</Text>
              <View style={[styles.rowBetween, { marginTop: 10 }]}>
                <Text style={styles.price}>{formatEur(item.priceCents)}</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pressable
                    onPress={() =>
                      navigation.navigate('ProductDetail', { product: item })
                    }
                    style={styles.detailBtn}
                  >
                    <Text style={styles.detailBtnText}>Détail &amp; QR</Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      addItem({
                        productId: item.productId,
                        name: item.name,
                        unitPriceCents: item.priceCents,
                        quantity: 1,
                      })
                    }
                    style={styles.addBtn}
                  >
                    <Text style={styles.addBtnText}>+ Panier</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F7F6F3' },
  topBar: { backgroundColor: '#12151C', padding: 14, gap: 10 },
  searchInput: {
    backgroundColor: '#1C2230',
    color: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  channelRow: { flexDirection: 'row', gap: 8 },
  chip: {
    flex: 1,
    backgroundColor: '#1C2230',
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
  },
  chipActive: { backgroundColor: '#2563EB' },
  chipText: { color: '#9CA3AF', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#FFFFFF' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E4E9',
    padding: 14,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  nutri: {
    backgroundColor: '#DCFCE7',
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  b2bTag: {
    backgroundColor: '#DBEAFE',
    color: '#1D4ED8',
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  title: { fontSize: 15, fontWeight: '600', color: '#1A1D23', marginTop: 6 },
  ean: { fontSize: 11, color: '#6B7280', marginTop: 2 },
  price: { fontSize: 16, fontWeight: '700', color: '#1A1D23' },
  detailBtn: {
    borderWidth: 1,
    borderColor: '#E2E4E9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  detailBtnText: { fontSize: 12, fontWeight: '600', color: '#374151' },
  addBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  addBtnText: { fontSize: 12, fontWeight: '600', color: '#FFFFFF' },
  errorBox: {
    margin: 14,
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  errorText: { color: '#991B1B', fontSize: 12 },
  retryText: {
    color: '#2563EB',
    fontWeight: '700',
    fontSize: 12,
    marginTop: 6,
  },
  empty: { textAlign: 'center', color: '#6B7280', marginTop: 24 },
});