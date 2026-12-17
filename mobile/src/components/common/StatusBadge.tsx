import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { theme } from "../../theme/tokens";

type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const tones: Record<string, Tone> = {
  ACTIVE: "success",
  PAID: "success",
  DELIVERED: "success",
  PREPARING: "info",
  AWAITING_PAYMENT: "warning",
  PENDING: "info",
  PAYMENT_FAILED: "danger",
  CANCELLED: "neutral",
  INACTIVE: "neutral",
  FAILED: "danger",
};

const labels: Record<string, string> = {
  ACTIVE: "Actif",
  PAID: "Payée",
  DELIVERED: "Livrée",
  PREPARING: "En préparation",
  AWAITING_PAYMENT: "À payer",
  PENDING: "En cours",
  PAYMENT_FAILED: "Paiement refusé",
  CANCELLED: "Annulée",
  INACTIVE: "Archivé",
  FAILED: "Échec",
};

const colors: Record<Tone, { background: string; foreground: string }> = {
  success: { background: theme.okBg, foreground: theme.okText },
  warning: { background: theme.warnBg, foreground: theme.warn },
  danger: { background: theme.badBg, foreground: theme.bad },
  info: { background: theme.infoBg, foreground: theme.info },
  neutral: { background: theme.greyBg, foreground: theme.grey },
};

export function StatusBadge({ status }: { status: string }) {
  const key = status.trim().toUpperCase();
  const color = colors[tones[key] ?? "neutral"];
  return (
    <View
      style={[styles.badge, { backgroundColor: color.background }]}
      accessibilityRole="text"
    >
      <Text style={[styles.label, { color: color.foreground }]}>
        {labels[key] ?? status}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    minHeight: 24,
    justifyContent: "center",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  label: { fontSize: 11, fontWeight: "700" },
});
