import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { httpClient } from '../../api/httpClient';

interface MobileOrder {
  id: string;
  total_cents: number;
  status: string;
  idempotency_key: string;
  created_at: string;
}

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

export const OrdersScreen: React.FC = () => {
  const [orders, setOrders] = useState<MobileOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await httpClient.get<
        MobileOrder[] | { items: MobileOrder[] }
      >('/orders');
      setOrders(Array.isArray(res) ? res : res.items ?? []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Impossible de récupérer vos commandes.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const latest = orders[0];

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Suivi des Commandes</Text>
        <Pressable onPress={loadOrders}>
          <Text style={styles.refresh}>Actualiser</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 14, gap: 12 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadOrders();
            }}
          />
        }
      >
        {errorMsg && (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{errorMsg}</Text>
          </View>
        )}

        {loading ? (
          <ActivityIndicator style={{ marginTop: 24 }} color="#2563EB" />
        ) : !latest ? (
          <Text style={styles.empty}>Aucune commande passée pour le moment.</Text>
        ) : (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.ref}>Commande #{latest.id.slice(0, 8)}</Text>
              <Text
                style={[
                  styles.pill,
                  latest.status === 'payment_failed'
                    ? styles.pillBad
                    : styles.pillOk,
                ]}
              >
                {latest.status.toUpperCase()}
              </Text>
            </View>

            <Text style={styles.amount}>
              Montant figé : {formatEur(latest.total_cents)}
            </Text>
            <Text style={styles.key}>
              Idempotency-Key : {latest.idempotency_key}
            </Text>

            <View style={styles.timeline}>
              <Text style={styles.step}>
                1. Vérification prix &amp; statut Catalogue (GraphQL) : OK
              </Text>
              <Text style={styles.step}>
                2. Création locale commande (PENDING) : OK
              </Text>
              <Text style={styles.step}>
                3. Réservation atomique Stock (TTL 15 min) : OK
              </Text>
              <Text style={styles.step}>
                4. Paiement (/v1/payments) :{' '}
                {latest.status === 'payment_failed'
                  ? 'REFUSÉ (> 200 €)'
                  : 'ACCEPTÉ'}
              </Text>
              <Text style={styles.step}>
                5. Issue Saga :{' '}
                {latest.status === 'payment_failed'
                  ? 'Stock libéré via /v1/inventory/release'
                  : 'Commande confirmée'}
              </Text>
            </View>
          </View>
        )}
      </ScrollView>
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
  refresh: { color: '#7FA6FF', fontSize: 12, fontWeight: '600' },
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
  ref: { fontSize: 15, fontWeight: '700', color: '#1A1D23' },
  pill: {
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pillOk: { backgroundColor: '#DCFCE7', color: '#15803D' },
  pillBad: { backgroundColor: '#FEE2E2', color: '#B91C1C' },
  amount: { fontSize: 14, fontWeight: '600', marginTop: 8, color: '#1A1D23' },
  key: { fontSize: 11, color: '#6B7280', marginTop: 2 },
  timeline: {
    marginTop: 12,
    borderLeftWidth: 2,
    borderLeftColor: '#2563EB',
    paddingLeft: 10,
    gap: 6,
  },
  step: { fontSize: 12, color: '#374151' },
  errBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  errText: { color: '#991B1B', fontSize: 12 },
  empty: { textAlign: 'center', color: '#6B7280', marginTop: 24 },
});