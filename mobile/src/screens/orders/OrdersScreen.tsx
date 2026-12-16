import React, { useCallback, useState } from "react";
import {
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { apiRequest } from "../../api/httpClient";
import { Card } from "../../components/common/Card";
import { EmptyState, ErrorState, LoadingState } from "../../components/common/States";
import { StatusBadge } from "../../components/common/StatusBadge";
import { useAuth } from "../../store/AuthContext";
import { theme } from "../../theme/tokens";
import type { ApiErrorShape } from "../../types/models";
import type { MainTabsParamList, RootStackParamList } from "../../navigation/types";

interface MobileOrder {
  id: number;
  status: string;
  total_cents: number;
  created_at: string;
}

function toApiError(cause: unknown): ApiErrorShape | Error {
  if (cause instanceof Error) return cause;
  if (
    typeof cause === "object" &&
    cause !== null &&
    "status" in cause &&
    typeof cause.status === "number" &&
    "message" in cause &&
    typeof cause.message === "string"
  ) {
    return {
      status: cause.status,
      message: cause.message,
      code:
        "code" in cause && typeof cause.code === "string"
          ? cause.code
          : undefined,
    };
  }
  return new Error("Impossible de récupérer les commandes.");
}

function formatEur(cents: number) {
  return (cents / 100).toLocaleString("fr-FR", {
    style: "currency",
    currency: "EUR",
  });
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("fr-FR", {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

type Props = BottomTabScreenProps<MainTabsParamList, "Orders">;

export function OrdersScreen({ navigation }: Props) {
  const { tokenPair } = useAuth();
  const [orders, setOrders] = useState<MobileOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<ApiErrorShape | Error | null>(null);
  const [search, setSearch] = useState("");
  const [pageSize, setPageSize] = useState(20);
  const [offset, setOffset] = useState(0);

  const loadOrders = useCallback(async () => {
    setError(null);
    if (!tokenPair) {
      setError({ status: 401, message: "Connectez-vous pour consulter vos commandes." });
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const params = new URLSearchParams({
        limit: String(pageSize),
        offset: String(offset),
      });
      if (search.trim()) params.set("search", search.trim());
      const result = await apiRequest<MobileOrder[]>(`/api/orders?${params.toString()}`);
      setOrders(result);
    } catch (cause: unknown) {
      setError(toApiError(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [offset, pageSize, search, tokenPair]);

  useFocusEffect(
    useCallback(() => {
      void loadOrders();
      if (!tokenPair) return;
      const timer = setInterval(() => void loadOrders(), 15_000);
      return () => clearInterval(timer);
    }, [loadOrders, tokenPair]),
  );

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadOrders();
            }}
            tintColor={theme.accent}
          />
        }
      >
        <View>
          <Text style={styles.eyebrow}>ESPACE CLIENT</Text>
          <Text style={styles.title}>Mes commandes</Text>
          <Text style={styles.subtitle}>
            Historique actualisé depuis le service Commandes.
          </Text>
        </View>
        <TextInput
          value={search}
          onChangeText={(value) => {
            setSearch(value);
            setOffset(0);
          }}
          placeholder="Rechercher par numéro ou statut"
          accessibilityLabel="Rechercher dans les commandes"
          style={styles.search}
        />
        <Pressable
          onPress={() => {
            setPageSize((current) => current === 20 ? 50 : current === 50 ? 100 : 20);
            setOffset(0);
          }}
          accessibilityRole="button"
        >
          <Text style={styles.subtitle}>Afficher {pageSize} commandes par page</Text>
        </Pressable>

        {loading ? <LoadingState label="Chargement des commandes…" /> : null}
        {!loading && error ? (
          <ErrorState
            error={error}
            messageOverride={
              !tokenPair ? "Connectez-vous pour consulter vos commandes." : undefined
            }
            onLogin={() =>
              navigation
                .getParent<NativeStackNavigationProp<RootStackParamList>>()
                ?.navigate("Login")
            }
            onRetry={() => {
              setLoading(true);
              void loadOrders();
            }}
          />
        ) : null}
        {!loading && !error && orders.length === 0 ? (
          <EmptyState
            title="Aucune commande passée"
            action="Actualiser"
            onAction={() => {
              setLoading(true);
              void loadOrders();
            }}
          />
        ) : null}
        {!loading && !error
          ? orders.map((order) => (
              <Pressable
                key={order.id}
                accessibilityRole="button"
                accessibilityLabel={`Voir le détail de la commande ${order.id}`}
                onPress={() =>
                  navigation
                    .getParent<NativeStackNavigationProp<RootStackParamList>>()
                    ?.navigate("OrderTracking", { orderId: order.id })
                }
              >
                <Card>
                  <View style={styles.orderHeader}>
                    <Text style={styles.orderId}>Commande #{order.id}</Text>
                    <StatusBadge status={order.status} />
                  </View>
                  <Text style={styles.total}>{formatEur(order.total_cents)}</Text>
                  <Text style={styles.date}>
                    {formatDate(order.created_at)}
                  </Text>
                </Card>
              </Pressable>
            ))
          : null}
        {!loading && !error ? (
          <View style={styles.pagination}>
            <Pressable
              onPress={() => setOffset((current) => Math.max(0, current - pageSize))}
              disabled={offset === 0}
              accessibilityRole="button"
            >
              <Text style={styles.paginationText}>Précédent</Text>
            </Pressable>
            <Text style={styles.date}>Page {Math.floor(offset / pageSize) + 1}</Text>
            <Pressable
              onPress={() => setOffset((current) => current + pageSize)}
              disabled={orders.length < pageSize}
              accessibilityRole="button"
            >
              <Text style={styles.paginationText}>Suivant</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  content: { padding: theme.spacing.lg, gap: theme.spacing.md },
  eyebrow: {
    color: theme.muted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  title: {
    color: theme.ink,
    fontSize: 24,
    fontWeight: "700",
    marginTop: theme.spacing.xs,
  },
  subtitle: {
    color: theme.muted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: theme.spacing.xs,
  },
  orderHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: theme.spacing.sm,
  },
  orderId: { color: theme.ink, fontSize: 14, fontWeight: "700" },
  total: {
    color: theme.ink,
    fontFamily: theme.fontMono,
    fontSize: 18,
    fontWeight: "700",
    marginTop: theme.spacing.md,
  },
  date: { color: theme.muted, fontSize: 12, marginTop: theme.spacing.xs },
  search: { backgroundColor: theme.card, borderColor: theme.line, borderWidth: 1, borderRadius: theme.radius.md, paddingHorizontal: 12, paddingVertical: 10, color: theme.ink },
  pagination: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 8 },
  paginationText: { color: theme.accent, fontWeight: "700" },
});
