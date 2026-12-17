import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "../../api/httpClient";
import { theme } from "../../theme/tokens";
import { formatCentsToEur } from "../../utils/format";
import { Button } from "../common/Button";
import { Card } from "../common/Card";

const CARDS = [
  { id: "accepted", label: "Carte de test acceptée" },
  { id: "refused", label: "Carte de test refusée" },
] as const;

interface PaymentPanelProps {
  orderId: number;
  totalCents: number;
  deadline: string | null;
  onDone: () => Promise<void>;
}

/** Le stock est réservé : il reste à payer, ou à annuler. Aucun vrai numéro de carte n'est demandé. */
export function PaymentPanel({ orderId, totalCents, deadline, onDone }: PaymentPanelProps) {
  const [card, setCard] = useState<(typeof CARDS)[number]["id"]>("accepted");
  const [busy, setBusy] = useState<"pay" | "cancel" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const minutes = deadline ? Math.max(0, Math.ceil((new Date(deadline).getTime() - Date.now()) / 60_000)) : null;

  const run = async (kind: "pay" | "cancel") => {
    setBusy(kind);
    setProblem(null);
    try {
      await apiRequest(`/orders/${orderId}/${kind === "pay" ? "payment" : "cancel"}`, {
        method: "POST",
        ...(kind === "pay" ? { body: JSON.stringify({ test_card: card }) } : {}),
      });
    } catch (cause: any) {
      setProblem(cause?.status === 422 ? "Paiement refusé. Vous n’avez pas été débité." : cause?.message || "Le service ne répond pas. Vérifiez la commande avant de recommencer.");
    }
    await onDone();
    setBusy(null);
  };

  return (
    <Card>
      <Text style={styles.title}>Le stock est réservé pour vous</Text>
      {minutes !== null ? <Text style={styles.muted}>Sans paiement, la commande est annulée dans {minutes} min.</Text> : null}
      <View accessibilityRole="radiogroup" style={styles.cards}>
        {CARDS.map((option) => (
          <Pressable
            key={option.id}
            onPress={() => setCard(option.id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: card === option.id }}
            style={[styles.card, card === option.id && styles.selected]}
          >
            <View style={[styles.radio, card === option.id && styles.radioOn]} />
            <Text style={styles.label}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
      {totalCents > 20_000 ? <Text style={styles.muted}>Au-dessus de 200 €, la banque simulée refuse le paiement.</Text> : null}
      {problem ? <Text style={styles.problem} accessibilityRole="alert">{problem}</Text> : null}
      <Button label={`Payer ${formatCentsToEur(totalCents)}`} loading={busy === "pay"} disabled={busy !== null} onPress={() => void run("pay")} style={styles.action} />
      <Button label="Annuler la commande" variant="secondary" loading={busy === "cancel"} disabled={busy !== null} onPress={() => void run("cancel")} style={styles.action} />
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { color: theme.ink, fontWeight: "700", fontSize: 16 },
  muted: { color: theme.muted, marginTop: 4 },
  cards: { gap: 8, marginTop: 12 },
  card: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12 },
  selected: { borderColor: theme.accent, backgroundColor: theme.accentSoft },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: theme.subtle },
  radioOn: { borderColor: theme.accent, backgroundColor: theme.accent },
  label: { color: theme.ink },
  problem: { color: theme.bad, backgroundColor: theme.badBg, padding: 10, borderRadius: theme.radius.md, marginTop: 10 },
  action: { marginTop: 10 },
});
