import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { httpClient } from '../../api/httpClient';
import { useCartStore } from '../../store/cartStore';

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

function createIdempotencyKey(): string {
  return `idemp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const CartScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const { items, updateQuantity, clearCart } = useCartStore();
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    createIdempotencyKey()
  );
  const [submitting, setSubmitting] = useState(false);
  const [networkState, setNetworkState] = useState<{
    code: '409' | '422' | '503' | 'ERR';
    title: string;
    detail: string;
  } | null>(null);

  const totalCents = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + item.unitPriceCents * item.quantity,
        0
      ),
    [items]
  );

  const sagaRatioPct = Math.min(100, Math.round((totalCents / 20000) * 100));
  const exceeds200Eur = totalCents > 20000;

  const handleCheckout = async () => {
    if (items.length === 0 || submitting) return;
    setSubmitting(true);
    setNetworkState(null);

    try {
      const created = await httpClient.post<{ id: string }>(
        '/orders',
        {
          items: items.map((i) => ({
            product_id: i.productId,
            quantity: i.quantity,
          })),
        },
        {
          headers: { 'Idempotency-Key': idempotencyKey },
        }
      );

      clearCart();
      setIdempotencyKey(createIdempotencyKey());
      navigation.navigate('Orders', { highlightOrderId: created.id });
    } catch (err: any) {
      if (err?.status === 422) {
        setNetworkState({
          code: '422',
          title: 'HTTP 422 - Paiement refusé (> 200 €)',
          detail:
            'Le service Paiement a refusé le montant supérieur à 200,00 €. Commandes a exécuté la compensation Saga : le stock réservé a été libéré.',
        });
        setIdempotencyKey(createIdempotencyKey());
      } else if (err?.status === 409) {
        setNetworkState({
          code: '409',
          title: 'HTTP 409 Conflict - Stock insuffisant',
          detail:
            err?.message ||
            'La quantité demandée dépasse le stock disponible en entrepôt.',
        });
        setIdempotencyKey(createIdempotencyKey());
      } else if (err?.status === 503 || !err?.status) {
        setNetworkState({
          code: '503',
          title: 'HTTP 503 - Service indisponible (Circuit Breaker)',
          detail:
            'Aucun débit effectué et réservation annulée. Vous pouvez réessayer en conservant la même Idempotency-Key.',
        });
      } else {
        setNetworkState({
          code: 'ERR',
          title: `Erreur HTTP ${err.status}`,
          detail: err?.message || 'Échec de validation de la commande.',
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
        <Text style={styles.keyPill}>{idempotencyKey.slice(0, 16)}</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
        <View style={exceeds200Eur ? styles.warnBox : styles.gaugeBox}>
          <View style={styles.rowBetween}>
            <Text style={exceeds200Eur ? styles.warnTitle : styles.gaugeTitle}>
              Jauge plafond Saga ({formatEur(totalCents)} / 200,00 €)
            </Text>
            <Text style={exceeds200Eur ? styles.warnTitle : styles.gaugeTitle}>
              {sagaRatioPct} %
            </Text>
          </View>
          <View style={styles.track}>
            <View
              style={[
                styles.fill,
                {
                  width: `${sagaRatioPct}%`,
                  backgroundColor: exceeds200Eur ? '#B91C1C' : '#2563EB',
                },
              ]}
            />
          </View>
          {exceeds200Eur && (
            <Text style={styles.warnText}>
              Au-dessus de 200,00 €, Paiement refusera la transaction (HTTP 422)
              et libérera automatiquement le stock réservé.
            </Text>
          )}
        </View>

        {networkState && (
          <View style={styles.errCard}>
            <Text style={styles.errTitle}>{networkState.title}</Text>
            <Text style={styles.errDetail}>{networkState.detail}</Text>
            {networkState.code === '503' && (
              <Pressable onPress={handleCheckout} style={styles.retryBtn}>
                <Text style={styles.retryBtnText}>
                  Réessayer avec la même Idempotency-Key
                </Text>
              </Pressable>
            )}
          </View>
        )}

        {items.length === 0 ? (
          <Text style={styles.empty}>Votre panier est vide.</Text>
        ) : (
          items.map((item) => (
            <View key={item.productId} style={styles.itemCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>{item.name}</Text>
                <Text style={styles.itemSub}>
                  {formatEur(item.unitPriceCents)} / unité
                </Text>
              </View>
              <View style={styles.stepper}>
                <Pressable
                  onPress={() =>
                    updateQuantity(item.productId, item.quantity - 1)
                  }
                  style={styles.stepBtn}
                >
                  <Text style={styles.stepText}>-</Text>
                </Pressable>
                <Text style={styles.qty}>{item.quantity}</Text>
                <Pressable
                  onPress={() =>
                    updateQuantity(item.productId, item.quantity + 1)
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
        <Pressable
          disabled={items.length === 0 || submitting}
          onPress={handleCheckout}
          style={[
            styles.payBtn,
            (items.length === 0 || submitting) && styles.disabled,
          ]}
        >
          {submitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.payBtnText}>
              Confirmer et Payer (POST /v1/orders)
            </Text>
          )}
        </Pressable>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F7F6F3' },
  header: {
    backgroundColor: '#12151C',
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  keyPill: {
    color: '#9CA3AF',
    backgroundColor: '#1C2230',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    fontSize: 11,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between' },
  gaugeBox: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E2E4E9',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  gaugeTitle: { color: '#1A1D23', fontWeight: '600', fontSize: 12 },
  warnBox: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  warnTitle: { color: '#92400E', fontWeight: '700', fontSize: 12 },
  warnText: { color: '#92400E', fontSize: 12, marginTop: 6 },
  track: {
    height: 8,
    backgroundColor: '#E5E7EB',
    borderRadius: 999,
    overflow: 'hidden',
    marginTop: 8,
  },
  fill: { height: '100%', borderRadius: 999 },
  errCard: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  errTitle: { color: '#991B1B', fontWeight: '700', fontSize: 13 },
  errDetail: { color: '#991B1B', fontSize: 12, marginTop: 4 },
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
    borderColor: '#E2E4E9',
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  itemName: { fontSize: 14, fontWeight: '600', color: '#1A1D23' },
  itemSub: { fontSize: 12, color: '#6B7280', marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E4E9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: 16, fontWeight: '700' },
  qty: { fontSize: 14, fontWeight: '700' },
  empty: { textAlign: 'center', color: '#6B7280', marginTop: 32 },
  footer: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E2E4E9',
    padding: 16,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  totalLabel: { fontSize: 15, fontWeight: '600', color: '#1A1D23' },
  totalValue: { fontSize: 18, fontWeight: '700', color: '#1A1D23' },
  payBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  payBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  disabled: { opacity: 0.45 },
});