import React, { useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { apiRequest } from '../../api/httpClient';
import { useCart } from '../../store/CartContext';
import {
  clearOrderIdempotencyKey,
  getOrCreateOrderIdempotencyKey,
} from '../../api/idempotency';
import { Button } from '../../components/common/Button';

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

export const CartScreen: React.FC = () => {
  const cart = useCart();
  const { items, totalCents } = cart;
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completedOrderId, setCompletedOrderId] = useState<number | null>(null);
  const [networkState, setNetworkState] = useState<{
    code: '401' | '403' | '409' | '422' | '429' | '503' | 'ERR';
    title: string;
    detail: string;
  } | null>(null);

  const handleCheckout = async () => {
    if (items.length === 0 || submitting) return;
    setSubmitting(true);
    setNetworkState(null);

    try {
      const requestKey =
        idempotencyKey ?? (await getOrCreateOrderIdempotencyKey());
      setIdempotencyKey(requestKey);
      const created = await apiRequest<{ id: number; status: string }>(
        '/api/orders',
        {
          method: 'POST',
          body: JSON.stringify({
            items: items.map((item) => ({
              product_id: item.product.productId,
              quantity: item.quantity,
            })),
          }),
        },
        requestKey,
      );
      await clearOrderIdempotencyKey(201);
      cart.clear();
      setIdempotencyKey(null);
      setCompletedOrderId(created.id);
    } catch (error: unknown) {
      const status =
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        typeof error.status === 'number'
          ? error.status
          : undefined;
      if (status === 422) {
        await clearOrderIdempotencyKey(status);
        setNetworkState({
          code: '422',
          title: 'Commande impossible',
          detail: 'Vérifiez les produits et les quantités de votre panier.',
        });
        setIdempotencyKey(null);
      } else if (status === 409) {
        await clearOrderIdempotencyKey(status);
        setNetworkState({
          code: '409',
          title: 'Le panier a changé',
          detail: 'Le stock ou le catalogue a changé. Vérifiez votre panier.',
        });
        setIdempotencyKey(null);
      } else if (status === 503 || status === 429 || !status) {
        setNetworkState({
          code: '503',
          title: 'Confirmation en attente',
          detail: 'La confirmation a échoué. Réessayez sans risque de doublon.',
        });
      } else if (status === 401) {
        setNetworkState({
          code: '401',
          title: 'Session expirée',
          detail: 'Reconnectez-vous avant de confirmer la commande.',
        });
      } else if (status === 403) {
        setNetworkState({
          code: '403',
          title: 'Commande non autorisée',
          detail: 'Ce compte ne permet pas de passer une commande.',
        });
      } else {
        setNetworkState({
          code: 'ERR',
          title: 'Commande non confirmée',
          detail: 'Une erreur est survenue. Réessayez dans quelques instants.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Mon Panier</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
        {networkState && (
          <View style={styles.errCard}>
            <Text style={styles.errTitle}>{networkState.title}</Text>
            <Text style={styles.errDetail}>{networkState.detail}</Text>
            {['503', '429'].includes(networkState.code) && (
              <Pressable onPress={handleCheckout} style={styles.retryBtn}>
                <Text style={styles.retryBtnText}>
                  Réessayer
                </Text>
              </Pressable>
            )}
          </View>
        )}

        {completedOrderId !== null && (
          <View style={styles.successCard} accessibilityRole="alert">
            <Text style={styles.successText}>
              Commande #{completedOrderId} confirmée.
            </Text>
          </View>
        )}

        {items.length === 0 ? (
          <Text style={styles.empty}>Votre panier est vide.</Text>
        ) : (
          items.map((item) => (
            <View key={item.product.productId} style={styles.itemCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>{item.product.name}</Text>
                <Text style={styles.itemSub}>
                  {formatEur(item.product.priceCents)} / unité
                </Text>
              </View>
              <View style={styles.stepper}>
                <Pressable
                  onPress={() =>
                    cart.setQuantity(
                      item.product.productId,
                      item.quantity - 1,
                    )
                  }
                  style={styles.stepBtn}
                >
                  <Text style={styles.stepText}>-</Text>
                </Pressable>
                <Text style={styles.qty}>{item.quantity}</Text>
                <Pressable
                  onPress={() =>
                    cart.setQuantity(
                      item.product.productId,
                      item.quantity + 1,
                    )
                  }
                  style={styles.stepBtn}
                >
                  <Text style={styles.stepText}>+</Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <View style={styles.footer}>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Total TTC</Text>
          <Text style={styles.totalValue}>{formatEur(totalCents)}</Text>
        </View>
        <Button
          label="Confirmer et payer"
          loading={submitting}
          disabled={items.length === 0}
          onPress={() => void handleCheckout()}
          style={styles.payBtn}
        />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F6FA' },
  header: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 18,
    paddingVertical: 15,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#E7EAF0',
  },
  headerTitle: { color: '#172033', fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  errCard: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECDCA',
    borderWidth: 1,
    borderRadius: 14,
    padding: 15,
  },
  errTitle: { color: '#991B1B', fontWeight: '700', fontSize: 13 },
  errDetail: { color: '#991B1B', fontSize: 12, marginTop: 4 },
  successCard: {
    backgroundColor: '#ECFDF3',
    borderColor: '#A6F4C5',
    borderWidth: 1,
    borderRadius: 14,
    padding: 15,
  },
  successText: { color: '#027A48', fontSize: 13, fontWeight: '700' },
  retryBtn: {
    marginTop: 8,
    backgroundColor: '#FFFFFF',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  retryBtnText: { color: '#991B1B', fontWeight: '600', fontSize: 12 },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E7EAF0',
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    shadowColor: '#172033',
    shadowOpacity: 0.035,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  itemName: { fontSize: 14, fontWeight: '700', color: '#172033' },
  itemSub: { fontSize: 12, color: '#667085', marginTop: 3 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E7EAF0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: 16, fontWeight: '700' },
  qty: { fontSize: 14, fontWeight: '700' },
  empty: { textAlign: 'center',   color: '#667085', marginTop: 32 },
  footer: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E7EAF0',
    paddingHorizontal: 18,
    paddingVertical: 15,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  totalLabel: { fontSize: 14, fontWeight: '600', color: '#475467' },
  totalValue: { fontSize: 21, fontWeight: '800', color: '#172033' },
  payBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: 'center',
    shadowColor: '#2563EB',
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
});