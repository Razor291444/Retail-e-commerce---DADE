import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MainTabsParamList, RootStackParamList } from '../../navigation/types';
import { graphqlRequest } from '../../api/graphqlClient';
import { apiRequest } from '../../api/httpClient';
import { sendClickstreamEvent } from '../../api/clickstream';
import { useCart } from '../../store/CartContext';

interface CatalogProduct {
  productId: number;
  barcode: string;
  name: string;
  brand?: string | null;
  category?: string | null;
  imageUrl?: string | null;
  priceCents: number;
  status: 'ACTIVE' | 'INACTIVE';
  stockQuantity?: number;
}

type CatalogItem = CatalogProduct;

export const MOBILE_CATALOG_QUERY = `
  query MobileCatalog($filter: ProductFilter, $limit: Int!, $offset: Int!) {
    products(filter: $filter, limit: $limit, offset: $offset) {
      items {
        productId
        barcode
        name
        brand
        category
        imageUrl
        priceCents
        status
      }
      totalCount
    }
  }
`;

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

export const CatalogScreen: React.FC<CompositeScreenProps<BottomTabScreenProps<MainTabsParamList, 'Catalog'>, NativeStackScreenProps<RootStackParamList>>> = ({
  navigation,
  route,
}) => {
  const cart = useCart();
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [categoryOptions, setCategoryOptions] = useState<string[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const scanned = route.params?.barcode;
  useEffect(() => { if (scanned) { setSearch(scanned); setCategory('Tout'); } }, [scanned]);
  const [pageSize, setPageSize] = useState(20);
  const [category, setCategory] = useState('Tout');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stockError, setStockError] = useState<string | null>(null);
  const [eventError, setEventError] = useState<string | null>(null);
  const requestId = useRef(0);

  const loadCatalog = useCallback(async () => {
    const activeRequestId = ++requestId.current;
    setLoading(true);
    setLoadingMore(false);
    setErrorMsg(null);
    try {
      const data = await graphqlRequest<{ products: { items: CatalogProduct[]; totalCount: number } }>(
        MOBILE_CATALOG_QUERY,
        {
          filter: {
            search: search.trim() || null,
            category: category === 'Tout' ? null : category,
            status: 'ACTIVE',
          },
          limit: pageSize,
          offset: 0,
        },
      );
      if (activeRequestId !== requestId.current) return;
      setStockError(null);
      let products = data.products.items;
      if (products.length) {
        try {
          const ids = products.map((product) => `product_ids=${product.productId}`).join('&');
          const inventory = await apiRequest<{
            items: { product_id: number; available_quantity: number }[];
          }>(`/inventory/availability?${ids}`);
          const available = new Map(
            inventory.items.map((item) => [item.product_id, item.available_quantity]),
          );
          products = products.map((product) => ({
            ...product,
            ...(available.has(product.productId)
              ? { stockQuantity: available.get(product.productId) }
              : {}),
          }));
        } catch {
          setStockError('Les disponibilités ne sont pas accessibles pour le moment.');
        }
      }
      if (activeRequestId !== requestId.current) return;
      setItems(products);
      setTotalCount(data.products.totalCount);
      setOffset(products.length);
      if (category === 'Tout') {
        setCategoryOptions(
          Array.from(
            new Set(
              data.products.items
                .map((item) => item.category?.trim())
                .filter((value): value is string => Boolean(value)),
            ),
          ).sort((a, b) => a.localeCompare(b, 'fr')),
        );
      }
    } catch (err: any) {
      if (activeRequestId !== requestId.current) return;
      setErrorMsg(
        err?.status === 503
          ? 'Le catalogue est momentanément indisponible.'
          : err?.message || 'Impossible de charger le catalogue.',
      );
      setItems([]);
      setTotalCount(0);
    } finally {
      if (activeRequestId === requestId.current) setLoading(false);
    }
  }, [category, pageSize, search]);

  const loadMore = useCallback(async () => {
    if (loadingMore || offset >= totalCount) return;
    const activeRequestId = requestId.current;
    setLoadingMore(true);
    try {
      const data = await graphqlRequest<{
        products: { items: CatalogProduct[]; totalCount: number };
      }>(MOBILE_CATALOG_QUERY, {
        filter: {
          search: search.trim() || null,
          category: category === 'Tout' ? null : category,
          status: 'ACTIVE',
        },
        limit: pageSize,
        offset,
      });
      if (activeRequestId !== requestId.current) return;
      let products = data.products.items;
      if (products.length) {
        try {
          const ids = products.map((product) => `product_ids=${product.productId}`).join('&');
          const inventory = await apiRequest<{
            items: { product_id: number; available_quantity: number }[];
          }>(`/inventory/availability?${ids}`);
          const available = new Map(
            inventory.items.map((item) => [item.product_id, item.available_quantity]),
          );
          products = products.map((product) => ({
            ...product,
            ...(available.has(product.productId)
              ? { stockQuantity: available.get(product.productId) }
              : {}),
          }));
        } catch {
          setStockError('Les disponibilités ne sont pas accessibles pour le moment.');
        }
      }
      if (activeRequestId !== requestId.current) return;
      setItems((current) => [...current, ...products]);
      setTotalCount(data.products.totalCount);
      setOffset((current) => current + products.length);
    } catch (err: any) {
      if (activeRequestId === requestId.current) {
        setErrorMsg(err?.message || 'Impossible de charger les produits suivants.');
      }
    } finally {
      if (activeRequestId === requestId.current) setLoadingMore(false);
    }
  }, [category, loadingMore, offset, pageSize, search, totalCount]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const categories = useMemo(() => ['Tout', ...categoryOptions], [categoryOptions]);
  const visibleItems = items;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <View style={styles.headingRow}>
          <View>
            <Text style={styles.eyebrow}>MARCHÉ</Text>
            <Text style={styles.heading}>Le catalogue</Text>
          </View>
          {stockError || eventError ? (
            <Text style={styles.eventError} accessibilityRole="alert">
              {[stockError, eventError].filter(Boolean).join(' ')}
            </Text>
          ) : null}
        </View>
        <Text style={styles.intro}>
          Des produits de qualité, sélectionnés pour vous.
        </Text>
        <View style={styles.searchWrap}>
          <Text style={styles.searchIcon} aria-hidden>
            ⌕
          </Text>
          <TextInput
            placeholder="Rechercher un produit ou une marque"
            placeholderTextColor="#98A2B3"
            value={search}
            onChangeText={setSearch}
            style={styles.searchInput}
            returnKeyType="search"
            accessibilityLabel="Rechercher dans le catalogue"
          />
          {search.length > 0 && (
            <Pressable
              onPress={() => setSearch('')}
              style={styles.clearSearch}
              accessibilityRole="button"
              accessibilityLabel="Effacer la recherche"
            >
              <Text style={styles.clearSearchText}>×</Text>
            </Pressable>
          )}
        </View>
        <FlatList
          horizontal
          data={categories}
          keyExtractor={(item) => item}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryList}
          renderItem={({ item }) => {
            const active = category === item;
            return (
              <Pressable
                onPress={() => setCategory(item)}
                style={[styles.categoryChip, active && styles.categoryChipActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[
                    styles.categoryText,
                    active && styles.categoryTextActive,
                  ]}
                >
                  {item}
                </Text>
              </Pressable>
            );
          }}
        />
      </View>

      {errorMsg && (
        <View style={styles.errorBox} accessibilityRole="alert">
          <View style={styles.errorCopy}>
            <Text style={styles.errorTitle}>Connexion au catalogue impossible</Text>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
          <Pressable
            onPress={loadCatalog}
            style={styles.retryButton}
            accessibilityRole="button"
          >
            <Text style={styles.retryText}>Réessayer</Text>
          </Pressable>
        </View>
      )}

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color="#2563EB" size="small" />
          <Text style={styles.loadingText}>Chargement des produits…</Text>
          {[0, 1, 2].map((item) => (
            <View key={item} style={styles.skeletonCard} />
          ))}
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={(item) => String(item.productId)}
          contentContainerStyle={[
            styles.productList,
            visibleItems.length === 0 && styles.emptyList,
          ]}
          showsVerticalScrollIndicator={false}
          onRefresh={loadCatalog}
          refreshing={loading}
          ListHeaderComponent={
            <View style={styles.listHeading}>
              <View style={styles.headingText}>
              <Text style={styles.listTitle}>À découvrir</Text>
              <Text style={styles.productCount}>
                {visibleItems.length} affiché{visibleItems.length > 1 ? 's' : ''}
                {category === 'Tout' ? ` sur ${totalCount}` : ''}
              </Text>
              </View>
              <Pressable
                onPress={() => setPageSize((current) => current === 20 ? 50 : current === 50 ? 100 : 20)}
                accessibilityRole="button"
                accessibilityLabel={`Taille de page ${pageSize}. Appuyer pour modifier`}
              >
                <Text style={styles.productCount}>{pageSize} par page</Text>
              </Pressable>
            </View>
          }
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <View style={styles.emptyIcon}>
                <Text style={styles.emptyIconText}>⌕</Text>
              </View>
              <Text style={styles.emptyTitle}>Aucun produit trouvé</Text>
              <Text style={styles.emptyText}>
                Essayez un autre mot-clé ou explorez une autre catégorie.
              </Text>
              <Pressable
                onPress={() => {
                  setSearch('');
                  setCategory('Tout');
                }}
                style={styles.resetButton}
              >
                <Text style={styles.resetText}>Réinitialiser les filtres</Text>
              </Pressable>
            </View>
          }
          renderItem={({ item }) => {
            const cartItem = cart.items.find((entry) => entry.product.productId === item.productId);
            const stockReached = item.stockQuantity !== undefined &&
              (cartItem?.quantity ?? 0) >= item.stockQuantity;
            const product = {
              productId: item.productId,
              barcode: item.barcode,
              name: item.name,
              category: item.category || 'Autres',
              priceCents: item.priceCents,
              status: 'active' as const,
              ...(item.stockQuantity !== undefined ? { stockQuantity: item.stockQuantity } : {}),
            };
            const addItem = () => {
              cart.add(product);
              void sendClickstreamEvent('CART_ADD', { productId: item.productId }).then(
                () => setEventError(null),
                () => setEventError('L’ajout est fait, mais son événement n’a pas pu être transmis.'),
              );
            };
            return (
            <View style={styles.card}>
              <Pressable
                onPress={() =>
                  navigation.navigate('ProductDetail', {
                    productId: item.productId,
                  })
                }
                style={styles.productMain}
                accessibilityRole="button"
                accessibilityLabel={`Voir la fiche de ${item.name}`}
              >
                {item.imageUrl ? (
                  <Image
                    source={{ uri: item.imageUrl }}
                    style={styles.productImage}
                    resizeMode="cover"
                    accessibilityLabel={item.name}
                  />
                ) : (
                  <View style={styles.productImageFallback}>
                    <Text style={styles.fallbackGlyph}>✳</Text>
                    <Text style={styles.fallbackLabel}>
                      {item.category || 'Marché'}
                    </Text>
                  </View>
                )}
                <View style={styles.productInfo}>
                  <Text style={styles.categoryLabel}>
                    {item.category || 'Sélection du marché'}
                  </Text>
                  <Text numberOfLines={2} style={styles.productName}>
                    {item.name}
                  </Text>
                  {!!item.brand && (
                    <Text numberOfLines={1} style={styles.brand}>
                      {item.brand}
                    </Text>
                  )}
                </View>
              </Pressable>
              <View style={styles.cardFooter}>
                <View>
                  <Text style={styles.price}>{formatEur(item.priceCents)}</Text>
                  <Text style={styles.unit}>Prix unitaire</Text>
                </View>
                {cartItem ? (
                  <View style={styles.stepper}>
                    <Pressable
                      onPress={() => cart.setQuantity(item.productId, cartItem.quantity - 1)}
                      style={styles.stepButton}
                      accessibilityRole="button"
                      accessibilityLabel={`Diminuer ${item.name}`}
                    ><Text style={styles.addText}>−</Text></Pressable>
                    <Text accessibilityLabel={`${cartItem.quantity} unités dans le panier`}>{cartItem.quantity}</Text>
                    <Pressable
                      onPress={addItem}
                      disabled={stockReached}
                      style={[styles.stepButton, stockReached && styles.disabledButton]}
                      accessibilityRole="button"
                      accessibilityLabel={`Augmenter ${item.name}`}
                    ><Text style={styles.addText}>＋</Text></Pressable>
                  </View>
                ) : (
                  <Pressable
                    onPress={addItem}
                    disabled={item.stockQuantity === 0}
                    style={[styles.addButton, item.stockQuantity === 0 && styles.disabledButton]}
                    accessibilityRole="button"
                    accessibilityLabel={`Ajouter ${item.name} au panier`}
                  >
                    <Text style={styles.addIcon}>＋</Text>
                    <Text style={styles.addText}>{item.stockQuantity === 0 ? 'Indisponible' : 'Ajouter'}</Text>
                  </Pressable>
                )}
              </View>
            </View>
            );
          }}
          ListFooterComponent={
            offset < totalCount ? (
              <Pressable
                onPress={() => void loadMore()}
                disabled={loadingMore}
                style={styles.loadMoreButton}
                accessibilityRole="button"
              >
                <Text style={styles.loadMoreText}>
                  {loadingMore ? 'Chargement…' : 'Charger plus de produits'}
                </Text>
              </Pressable>
            ) : null
          }
        />
      )}
      <Pressable
        style={styles.cartButton}
        onPress={() => navigation.navigate('Cart')}
        accessibilityRole="button"
        accessibilityLabel={`Aller au panier, ${cart.items.reduce((total, item) => total + item.quantity, 0)} unités`}
      >
        <Text style={styles.cartButtonText}>
          Aller au panier · {cart.items.reduce((total, item) => total + item.quantity, 0)} unités
        </Text>
      </Pressable>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F6FA' },
  topBar: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 18,
    paddingTop: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E7EAF0',
  },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  eyebrow: {
    color: '#667085',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.25,
  },
  heading: {
    color: '#172033',
    fontSize: 25,
    fontWeight: '800',
    letterSpacing: -0.5,
    marginTop: 3,
  },
  intro: { color: '#667085', fontSize: 12, marginTop: 5 },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF3',
    borderColor: '#D1FADF',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#12B76A' },
  liveText: { color: '#027A48', fontSize: 10, fontWeight: '700' },
  searchWrap: {
    marginTop: 15,
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E7EAF0',
    borderRadius: 13,
    paddingHorizontal: 12,
  },
  searchIcon: { color: '#667085', fontSize: 23, marginRight: 8 },
  searchInput: { flex: 1, color: '#172033', fontSize: 13, paddingVertical: 8 },
  clearSearch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#E7EAF0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearSearchText: { color: '#475467', fontSize: 19, lineHeight: 21 },
  categoryList: { gap: 8, paddingVertical: 13 },
  categoryChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E7EAF0',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  categoryChipActive: { backgroundColor: '#172033', borderColor: '#172033' },
  categoryText: { color: '#475467', fontSize: 11, fontWeight: '600' },
  categoryTextActive: { color: '#FFFFFF' },
  productList: { paddingHorizontal: 16, paddingBottom: 26 },
  listHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 18,
    paddingBottom: 10,
  },
  headingText: { gap: 3 },
  listTitle: { color: '#172033', fontSize: 15, fontWeight: '700' },
  productCount: { color: '#98A2B3', fontSize: 11 },
  loadMoreButton: {
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 12,
    paddingVertical: 12,
    marginVertical: 12,
  },
  loadMoreText: { color: '#344054', fontSize: 12, fontWeight: '700' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 17,
    borderWidth: 1,
    borderColor: '#E7EAF0',
    padding: 12,
    marginBottom: 11,
    shadowColor: '#172033',
    shadowOpacity: 0.045,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  productMain: { flexDirection: 'row', gap: 12, minHeight: 104 },
  productImage: {
    width: 96,
    height: 104,
    borderRadius: 12,
    backgroundColor: '#F2F4F7',
  },
  productImageFallback: {
    width: 96,
    height: 104,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
  },
  fallbackGlyph: { color: '#7292C7', fontSize: 27 },
  fallbackLabel: {
    color: '#667085',
    fontSize: 9,
    fontWeight: '600',
    marginTop: 4,
  },
  productInfo: { flex: 1, justifyContent: 'center' },
  categoryLabel: {
    color: '#2563EB',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  productName: {
    color: '#172033',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    marginTop: 5,
  },
  brand: { color: '#667085', fontSize: 11, marginTop: 3 },
  stock: { color: '#039855', fontSize: 10, fontWeight: '600', marginTop: 7 },
  cardFooter: {
    borderTopWidth: 1,
    borderTopColor: '#F0F2F5',
    marginTop: 11,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  price: { color: '#172033', fontSize: 17, fontWeight: '800' },
  unit: { color: '#98A2B3', fontSize: 9, marginTop: 2 },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  addIcon: { color: '#FFFFFF', fontSize: 15, lineHeight: 16 },
  addText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepButton: { width: 30, height: 30, borderRadius: 8, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center' },
  disabledButton: { opacity: 0.45 },
  cartButton: { marginHorizontal: 16, marginVertical: 8, borderRadius: 12, padding: 13, backgroundColor: '#172033', alignItems: 'center' },
  cartButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  eventError: { marginHorizontal: 16, marginTop: 8, color: '#B42318', fontSize: 12 },
  loading: { padding: 18, alignItems: 'center' },
  loadingText: { color: '#667085', fontSize: 12, marginTop: 8, marginBottom: 8 },
  skeletonCard: {
    width: '100%',
    height: 132,
    borderRadius: 17,
    backgroundColor: '#E9EDF4',
    marginTop: 10,
  },
  errorBox: {
    marginHorizontal: 16,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#FECDCA',
    borderRadius: 13,
    backgroundColor: '#FEF3F2',
    padding: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  errorCopy: { flex: 1 },
  errorTitle: { color: '#B42318', fontSize: 12, fontWeight: '700' },
  errorText: { color: '#912018', fontSize: 11, lineHeight: 16, marginTop: 3 },
  retryButton: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#FDA29B',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  retryText: { color: '#B42318', fontSize: 10, fontWeight: '700' },
  emptyList: { flexGrow: 1 },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 17,
    backgroundColor: '#EAF1FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIconText: { color: '#2563EB', fontSize: 27 },
  emptyTitle: { color: '#172033', fontSize: 15, fontWeight: '700', marginTop: 13 },
  emptyText: {
    color: '#667085',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 6,
  },
  resetButton: {
    marginTop: 16,
    borderRadius: 10,
    backgroundColor: '#172033',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  resetText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
});
