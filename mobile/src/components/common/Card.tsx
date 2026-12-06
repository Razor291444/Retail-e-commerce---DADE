import React, { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { theme } from "../../theme/tokens";

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}
const styles = StyleSheet.create({ card: { backgroundColor: theme.card, borderColor: theme.line, borderWidth: 1, borderRadius: theme.radius.md, padding: theme.spacing.md, marginVertical: 6 } });
