import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { theme } from "../../theme/tokens";
import { formatCentsToEur } from "../../utils/format";
import type { Nutrition100g, SagaStatus, TerroirTier } from "../../types/models";

export function NutriScoreBadge({ score }: { score?: string }) {
  const value = (score || "—").toUpperCase();
  const background = theme.nutriScore[value as keyof typeof theme.nutriScore] || theme.muted;
  return <View style={[styles.nutri, { backgroundColor: background }]}><Text style={[styles.nutriText, value === "C" && { color: "#111827" }]}>{value}</Text></View>;
}
export function NutritionTable100g({ nutrition, allergens }: { nutrition?: Nutrition100g; allergens?: string[] }) {
  const data = nutrition || { energyKcal: 210, energyKj: 879, fatG: 12, saturatedFatG: 4, carbohydratesG: 18, sugarsG: 12, proteinG: 6, saltG: 0.2, allergens: allergens || [] };
  return <View style={styles.table}><Text style={styles.heading}>Apports pour 100 g</Text>{[
    ["Énergie", `${data.energyKcal} kcal / ${data.energyKj} kJ`],
    ["Lipides / saturés", `${data.fatG} g / ${data.saturatedFatG} g`],
    ["Glucides / sucres", `${data.carbohydratesG} g / ${data.sugarsG} g`],
    ["Protéines / sel", `${data.proteinG} g / ${data.saltG} g`],
  ].map(([label, value]) => <View style={styles.row} key={label}><Text style={styles.muted}>{label}</Text><Text>{value}</Text></View>)}</View>;
}
export function StatusPill({ status }: { status: SagaStatus }) {
  const bad = status === "PAYMENT_FAILED";
  const preparing = status === "PENDING" || status === "PREPARING";
  const delivered = status === "DELIVERED" || status === "PAID";
  const background = bad ? theme.badBg : preparing ? theme.infoBg : delivered ? theme.okBg : theme.greyBg;
  const color = bad ? theme.bad : preparing ? theme.info : delivered ? theme.okText : theme.grey;
  return <View style={[styles.pill, { backgroundColor: background }]}><Text style={[styles.pillText, { color }]}>{status}</Text></View>;
}
export function TerroirB2bTierCard({ producer, department, harvestDate, tiers }: { producer: string; department: string; harvestDate: string; tiers: TerroirTier[] }) {
  return <View style={styles.terroir}><Text style={styles.heading}>TerroirDirect · {producer}</Text><Text style={styles.muted}>{department} · récolté le {harvestDate}</Text>{tiers.map((tier) => <Text key={tier.quantityCases} style={styles.tier}>{tier.quantityCases} caisse(s) : {formatCentsToEur(tier.unitPriceCents)} / caisse</Text>)}</View>;
}
export function OrderSagaTimeline({ status }: { status: SagaStatus }) {
  const steps: SagaStatus[] = status === "PAYMENT_FAILED" ? ["PENDING", "PAYMENT_FAILED"] : ["PENDING", "PAID", "PREPARING", "DELIVERED"];
  return <View>{steps.map((step, index) => <View style={styles.timelineRow} key={step}><View style={[styles.timelineDot, index === 0 && { backgroundColor: theme.accent }]} /><Text>{step}</Text></View>)}</View>;
}
const styles = StyleSheet.create({
  nutri: { width: 28, height: 28, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  nutriText: { color: "#FFF", fontWeight: "800" },
  table: { borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 12, marginVertical: 8 },
  heading: { fontWeight: "700", color: theme.ink, marginBottom: 6 },
  row: { flexDirection: "row", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: theme.line, paddingVertical: 8 },
  muted: { color: theme.muted },
  pill: { borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  pillText: { fontSize: 11, fontWeight: "700" },
  terroir: { backgroundColor: theme.okBg, borderRadius: theme.radius.md, padding: 12, marginVertical: 8 },
  tier: { marginTop: 4, fontFamily: theme.fontMono },
  timelineRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderLeftWidth: 2, borderLeftColor: theme.line, marginLeft: 8, paddingLeft: 16 },
  timelineDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: theme.info },
});
