import React, { useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { graphqlClient } from '../../api/graphqlClient';
import { useCartStore } from '../../store/cartStore';
import { MobileProduct } from './CatalogScreen';

const BY_BARCODE_QUERY = `
  query ProductByBarcode($barcode: String!) {
    productByBarcode(barcode: $barcode) {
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

export const ProductDetailScreen: React.FC<{ route: any; navigation: any }> = ({
  route,
  navigation,
}) => {
  const addItem = useCartStore((s) => s.addItem);
  const [product, setProduct] = useState<MobileProduct | null>(
    route?.params?.product ?? null
  );
  const [scanBarcode, setScanBarcode] = useState(
    route?.params?.product?.barcode ?? ''
  );
  const [qty, setQty] = useState(1);
  const [scanError, setScanError] = useState<string | null>(null);

  const handleLookupBarcode = async () => {
    if (!scanBarcode.trim()) return;
    setScanError(null);
    try {
      const data = await graphqlClient.request<{
        productByBarcode: MobileProduct | null;
      }>(BY_BARCODE_QUERY, { barcode: scanBarcode.trim() });
      if (!data.productByBarcode) {
        setScanError(`Aucun produit trouvé pour le code EAN ${scanBarcode}.`);
      } else {
        setProduct(data.productByBarcode);
      }
    } catch (err: any) {
      setScanError(err?.message || 'Erreur lors de la lecture GraphQL.');
    }
  };

  const grades: ('A' | 'B' | 'C' | 'D' | 'E')[] = ['A', 'B', 'C', 'D', 'E'];

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
        <View style={styles.scanCard}>
          <Text style={styles.scanTitle}>
            Scan QR / Code-barres Open Food Facts
          </Text>
          <View style={styles.scanRow}>
            <TextInput
              placeholder="Saisir EAN (ex: 3250391128401)"
              placeholderTextColor="#9CA3AF"
              value={scanBarcode}
              onChangeText={setScanBarcode}
              style={styles.scanInput}
            />
            <Pressable onPress={handleLookupBarcode} style={styles.scanBtn}>
              <Text style={styles.scanBtnText}>Scanner</Text>
            </Pressable>
          </View>
          {scanError && <Text style={styles.scanErr}>{scanError}</Text>}
        </View>

        {product && (
          <>
            <View style={styles.card}>
              <Text style={styles.ean}>EAN {product.barcode}</Text>
              <Text style={styles.name}>{product.name}</Text>
              <Text style={styles.price}>{formatEur(product.priceCents)}</Text>

              <Text style={styles.sectionLabel}>NUTRI-SCORE</Text>
              <View style={styles.nutriRow}>
                {grades.map((g) => {
                  const active = (product.nutriscore ?? 'C') === g;
                  return (
                    <View
                      key={g}
                      style={[
                        styles.nutriCell,
                        active && styles.nutriCellActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.nutriText,
                          active && styles.nutriTextActive,
                        ]}
                      >
                        {g}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            <View style={styles.allergenCard}>
              <Text style={styles.allergenTitle}>Alerte Allergènes</Text>
              <Text style={styles.allergenText}>
                {product.allergens && product.allergens.length > 0
                  ? product.allergens.join(', ')
                  : 'Aucun allergène majeur déclaré'}
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionLabel}>
                Valeurs nutritionnelles pour 100 g
              </Text>
              <View style={styles.nutRow}>
                <Text style={styles.nutKey}>Énergie</Text>
                <Text style={styles.nutVal}>
                  {product.nutrition100g?.energyKcal ?? 0} kcal
                </Text>
              </View>
              <View style={styles.nutRow}>
                <Text style={styles.nutKey}>Matières grasses (saturés)</Text>
                <Text style={styles.nutVal}>
                  {product.nutrition100g?.fatG ?? 0} g (
                  {product.nutrition100g?.saturatedFatG ?? 0} g)
                </Text>
              </View>
              <View style={styles.nutRow}>
                <Text style={styles.nutKey}>Glucides (sucres)</Text>
                <Text style={styles.nutVal}>
                  {product.nutrition100g?.carbsG ?? 0} g (
                  {product.nutrition100g?.sugarsG ?? 0} g)
                </Text>
              </View>
              <View style={styles.nutRow}>
                <Text style={styles.nutKey}>Protéines / Sel</Text>
                <Text style={styles.nutVal}>
                  {product.nutrition100g?.proteinsG ?? 0} g /{' '}
                  {product.nutrition100g?.saltG ?? 0} g
                </Text>
              </View>
            </View>

            {product.terroirB2b?.isB2bLocal && (
              <View style={styles.b2bCard}>
                <Text style={styles.b2bTitle}>
                  Tarifs dégressifs TerroirDirect B2B (
                  {product.terroirB2b.producerName})
                </Text>
                <View style={styles.tierRow}>
                  {(product.terroirB2b.tiers ?? []).map((t) => (
                    <View key={t.minQty} style={styles.tierBox}>
                      <Text style={styles.tierMin}>{t.minQty}+ unités</Text>
                      <Text style={styles.tierPrice}>
                        {formatEur(t.unitPriceCents)}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {product && (
        <View style={styles.footer}>
          <View style={styles.stepper}>
            <Pressable
              onPress={() => setQty((q) => Math.max(1, q - 1))}
              style={styles.stepBtn}
            >
              <Text style={styles.stepTxt}>-</Text>
            </Pressable>
            <Text style={styles.qtyTxt}>{qty}</Text>
            <Pressable
              onPress={() => setQty((q) => q + 1)}
              style={styles.stepBtn}
            >
              <Text style={styles.stepTxt}>+</Text>
            </Pressable>
          </View>
          <Pressable
            onPress={() => {
              addItem({
                productId: product.productId,
                name: product.name,
                unitPriceCents: product.priceCents,
                quantity: qty,
              });
              navigation.goBack();
            }}
            style={styles.addBtn}
          >
            <Text style={styles.addBtnText}>
              Ajouter ({formatEur(product.priceCents * qty)})
            </Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F7F6F3' },
  scanCard: { backgroundColor: '#12151C', borderRadius: 12, padding: 14 },
  scanTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  scanRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  scanInput: {
    flex: 1,
    backgroundColor: '#1C2230',
    color: '#FFFFFF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  scanBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 8,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  scanBtnText: { color: '#FFFFFF', fontWeight: '600', fontSize: 12 },
  scanErr: { color: '#FCA5A5', fontSize: 12, marginTop: 6 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E4E9',
    padding: 14,
  },
  ean: { fontSize: 11, color: '#6B7280' },
  name: { fontSize: 17, fontWeight: '700', color: '#1A1D23', marginTop: 4 },
  price: { fontSize: 18, fontWeight: '700', color: '#2563EB', marginTop: 4 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6B7280',
    marginTop: 12,
    marginBottom: 6,
  },
  nutriRow: { flexDirection: 'row', gap: 6 },
  nutriCell: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
  },
  nutriCellActive: { backgroundColor: '#16A34A' },
  nutriText: { fontWeight: '700', color: '#6B7280' },
  nutriTextActive: { color: '#FFFFFF' },
  allergenCard: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FED7AA',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  allergenTitle: { fontSize: 12, fontWeight: '700', color: '#9A3412' },
  allergenText: { fontSize: 12, color: '#9A3412', marginTop: 2 },
  nutRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderColor: '#F1F2F4',
  },
  nutKey: { fontSize: 12, color: '#374151' },
  nutVal: { fontSize: 12, fontWeight: '600', color: '#1A1D23' },
  b2bCard: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  b2bTitle: { fontSize: 12, fontWeight: '700', color: '#1E40AF' },
  tierRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  tierBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 8,
    alignItems: 'center',
  },
  tierMin: { fontSize: 11, color: '#6B7280' },
  tierPrice: { fontSize: 13, fontWeight: '700', color: '#1D4ED8' },
  footer: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E2E4E9',
    padding: 14,
    flexDirection: 'row',
    gap: 10,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E4E9',
    borderRadius: 10,
    paddingHorizontal: 8,
  },
  stepBtn: { padding: 8 },
  stepTxt: { fontSize: 16, fontWeight: '700' },
  qtyTxt: { paddingHorizontal: 10, fontWeight: '700' },
  addBtn: {
    flex: 1,
    backgroundColor: '#2563EB',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  addBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});