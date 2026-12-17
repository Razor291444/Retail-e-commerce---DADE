import React, { useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MainTabsParamList, RootStackParamList } from '../../navigation/types';
import { useCart } from '../../store/CartContext';
import { sendClickstreamEvent } from '../../api/clickstream';
import { Button } from '../../components/common/Button';

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

type Props = BottomTabScreenProps<MainTabsParamList, 'Cart'>;

export const CartScreen: React.FC<Props> = ({ navigation }) => {
  const cart = useCart();
  const { items, totalCents } = cart;
  const [eventError, setEventError] = useState<string | null>(null);
  const stack = () => navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
  const handleCheckout = () => {
    if (cart.pending && cart.unchanged) {
      stack()?.navigate('OrderTracking', { orderId: cart.pending.id });
      return;
    }
    void sendClickstreamEvent('CHECKOUT_STARTED').then(
      () => setEventError(null),
      () => setEventError('Le début du paiement n’a pas pu être transmis au service d’alertes.'),
    );
    stack()?.navigate('Checkout');
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
        {eventError ? <Text style={styles.eventError} accessibilityRole="alert">{eventError}</Text> : null}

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
                  accessibilityRole="button"
                  accessibilityLabel={`Diminuer ${item.product.name}`}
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
                  disabled={item.product.stockQuantity !== undefined && item.quantity >= item.product.stockQuantity}
                  accessibilityRole="button"
                  accessibilityLabel={`Augmenter ${item.product.name}`}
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
        {cart.pending && items.length > 0 ? (
          <Text style={styles.pending}>
            {cart.unchanged
              ? `La commande n° ${cart.pending.id} attend votre paiement.`
              : `Votre panier a changé : il remplacera la commande n° ${cart.pending.id}, pas encore payée.`}
          </Text>
        ) : null}
        <Button
          label={cart.unchanged ? "Payer la commande" : "Commander"}
          disabled={items.length === 0}
          onPress={handleCheckout}
          style={styles.payBtn}
        />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F6FA' },
  eventError: { color: '#991B1B', fontSize: 12 },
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
  pending: { color: '#475467', fontSize: 13, marginBottom: 12 },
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