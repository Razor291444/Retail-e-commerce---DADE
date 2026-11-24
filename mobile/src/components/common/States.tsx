import React from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { theme } from "../../theme/tokens";
import type { ApiErrorShape } from "../../types/models";
import { mapApiError } from "../../utils/errors";

export function LoadingState({ label = "Chargement…" }: { label?: string }) {
  return <View style={styles.center} accessibilityLiveRegion="polite"><View style={styles.skeletonRow}><View style={styles.skeleton} /><View style={styles.skeleton} /></View><Text style={styles.muted}>{label}</Text></View>;
}
export function CatalogSkeleton() { return <View>{[0, 1, 2, 3].map((item) => <View key={item} style={styles.catalogSkeleton} />)}</View>; }
export function ProductDetailSkeleton() { return <View>{[0, 1, 2].map((item) => <View key={item} style={[styles.catalogSkeleton, item === 0 && { height: 180 }]} />)}</View>; }
export function OrderTrackingSkeleton() { return <View>{[0, 1, 2, 3].map((item) => <View key={item} style={styles.timelineSkeleton} />)}</View>; }
export function SubmitButton({ label, loading, onPress, disabled }: { label: string; loading?: boolean; onPress: () => void; disabled?: boolean }) {
  return <TouchableOpacity style={[styles.button, (loading || disabled) && styles.buttonDisabled]} disabled={loading || disabled} onPress={onPress} accessibilityRole="button">{loading ? <ActivityIndicator color="#FFF" /> : <Text style={styles.buttonText}>{label}</Text>}</TouchableOpacity>;
}
export function ErrorState({ error, onRetry, onLogin }: { error: ApiErrorShape | Error | null; onRetry?: () => void; onLogin?: () => void }) {
  if (!error) return null;
  const status = "status" in error ? error.status : undefined;
  let message = error.message;
  if (status && [401, 403, 409, 422, 429, 503].includes(status)) message = mapApiError(status);
  return <View style={styles.error} accessibilityRole="alert"><Text style={styles.errorTitle}>{status ? `${status} · ` : ""}{message}</Text>{onLogin && status === 401 ? <TouchableOpacity onPress={onLogin}><Text style={styles.link}>Retour à la connexion</Text></TouchableOpacity> : onRetry ? <TouchableOpacity onPress={onRetry}><Text style={styles.link}>Réessayer</Text></TouchableOpacity> : null}</View>;
}
export function EmptyState({ title, action, onAction }: { title: string; action: string; onAction: () => void }) {
  return <View style={styles.center}><Text style={styles.emptyIcon}>∅</Text><Text style={styles.emptyTitle}>{title}</Text><TouchableOpacity onPress={onAction}><Text style={styles.link}>{action}</Text></TouchableOpacity></View>;
}
export function OfflineBanner({ offline }: { offline: boolean }) {
  if (!offline) return null;
  return <View style={styles.offline}><Text style={styles.offlineText}>Hors ligne — vos données sont conservées localement</Text></View>;
}
export function Toast({ message }: { message: string }) {
  return message ? <View style={styles.toast} accessibilityLiveRegion="polite"><Text style={styles.toastText}>{message}</Text></View> : null;
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center", padding: theme.spacing.xl },
  skeletonRow: { flexDirection: "row", gap: 8, width: "100%" },
  skeleton: { flex: 1, height: 80, borderRadius: theme.radius.md, backgroundColor: theme.line },
  muted: { color: theme.muted, marginTop: 12 },
  catalogSkeleton: { height: 100, marginVertical: 6, borderRadius: theme.radius.md, backgroundColor: theme.line },
  timelineSkeleton: { height: 56, marginVertical: 6, borderRadius: theme.radius.md, backgroundColor: theme.line },
  button: { height: 48, borderRadius: theme.radius.md, backgroundColor: theme.accent, alignItems: "center", justifyContent: "center" },
  buttonDisabled: { opacity: 0.55 },
  buttonText: { color: "#FFF", fontWeight: "700" },
  error: { margin: 12, borderRadius: theme.radius.md, backgroundColor: theme.badBg, padding: 14 },
  errorTitle: { color: theme.bad, fontWeight: "700" },
  link: { color: theme.accent, fontWeight: "700", marginTop: 10, textAlign: "center" },
  emptyIcon: { color: theme.muted, fontSize: 34 },
  emptyTitle: { color: theme.ink, fontWeight: "700", marginVertical: 10 },
  offline: { backgroundColor: theme.warn, padding: 8 },
  offlineText: { color: "#FFF", textAlign: "center", fontWeight: "700" },
  toast: { position: "absolute", bottom: 24, alignSelf: "center", backgroundColor: theme.headerDark, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  toastText: { color: "#FFF" },
});
