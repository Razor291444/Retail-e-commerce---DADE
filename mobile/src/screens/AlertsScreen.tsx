import React, { useCallback, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { apiRequest } from "../api/httpClient";
import { Card } from "../components/common/Card";
import { EmptyState, ErrorState, LoadingState } from "../components/common/States";
import { theme } from "../theme/tokens";

export interface MobileAlert {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  source: string;
  occurred_at: string;
}

const COLORS = { critical: theme.bad, warning: theme.warn, info: theme.info };
const SOURCES: Record<string, string> = {
  "inventory-service": "Stock",
  "payment-service": "Paiement",
  "order-service": "Commandes",
  "clickstream-api": "Site et mobile",
};

/** Un client voit ses propres alertes, l'équipe voit toutes celles de l'entreprise : le serveur fait le tri. */
export function AlertsScreen() {
  const [alerts, setAlerts] = useState<MobileAlert[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setAlerts((await apiRequest<{ items: MobileAlert[] }>("/alerts?limit=50")).items);
      setError(null);
    } catch {
      setError(new Error("Les alertes ne sont pas accessibles pour le moment."));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), 10_000);
      return () => clearInterval(timer);
    }, [load]),
  );

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={theme.accent} />}
    >
      {error ? <ErrorState error={error} onRetry={() => void load()} /> : null}
      {!alerts && !error ? <LoadingState label="Chargement des alertes…" /> : null}
      {alerts?.length === 0 ? <EmptyState title="Aucune alerte en cours" action="Actualiser" onAction={() => void load()} /> : null}
      {alerts?.map((alert) => (
        <Card key={alert.id}>
          <View style={styles.row}>
            <View style={[styles.dot, { backgroundColor: COLORS[alert.severity] ?? theme.grey }]} />
            <Text style={styles.title}>{alert.title}</Text>
          </View>
          <Text style={styles.message}>{alert.message}</Text>
          <Text style={styles.meta}>
            {new Date(alert.occurred_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} · {SOURCES[alert.source] ?? alert.source}
          </Text>
        </Card>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.bg },
  content: { padding: theme.spacing.lg, gap: theme.spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  title: { color: theme.ink, fontWeight: "700", fontSize: 15, flexShrink: 1 },
  message: { color: theme.ink, marginTop: 6, lineHeight: 20 },
  meta: { color: theme.muted, fontSize: 12, marginTop: 6 },
});
