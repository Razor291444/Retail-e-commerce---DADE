import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  ViewStyle,
} from "react-native";
import { theme } from "../../theme/tokens";

type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: ViewStyle;
}

export function Button({
  accessibilityLabel,
  disabled = false,
  label,
  loading = false,
  onPress,
  style,
  variant = "primary",
}: ButtonProps) {
  const unavailable = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ busy: loading, disabled: unavailable }}
      disabled={unavailable}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        styles[variant],
        unavailable && styles.disabled,
        pressed && !unavailable && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          color={variant === "secondary" || variant === "quiet" ? theme.accent : theme.card}
        />
      ) : (
        <Text style={[styles.label, styles[`${variant}Label`]]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: theme.radius.md,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
  },
  primary: { backgroundColor: theme.accent, borderColor: theme.accent },
  secondary: { backgroundColor: theme.card, borderColor: theme.line },
  quiet: { backgroundColor: "transparent", borderColor: "transparent" },
  danger: { backgroundColor: theme.bad, borderColor: theme.bad },
  label: { fontSize: 14, fontWeight: "700" },
  primaryLabel: { color: theme.card },
  secondaryLabel: { color: theme.ink },
  quietLabel: { color: theme.accent },
  dangerLabel: { color: theme.card },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.82 },
});
