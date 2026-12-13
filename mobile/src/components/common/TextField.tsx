import React, { useState } from "react";
import {
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from "react-native";
import { theme } from "../../theme/tokens";

interface TextFieldProps extends TextInputProps {
  label: string;
  hint?: string;
  error?: string;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
}

export function TextField({
  accessibilityLabel,
  containerStyle,
  error,
  hint,
  inputStyle,
  label,
  onBlur,
  onFocus,
  ...inputProps
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const description = error || hint;
  return (
    <View style={[styles.container, containerStyle]}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...inputProps}
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityHint={description}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[
          styles.input,
          focused && styles.inputFocused,
          error ? styles.inputError : undefined,
          inputStyle,
        ]}
      />
      {description ? (
        <Text style={[styles.description, error ? styles.error : undefined]}>
          {description}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 6 },
  label: { color: theme.ink, fontSize: 13, fontWeight: "600" },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: theme.radius.md,
    backgroundColor: theme.card,
    color: theme.ink,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  inputFocused: { borderColor: theme.accent, borderWidth: 2 },
  inputError: { borderColor: theme.bad },
  description: { color: theme.muted, fontSize: 12, lineHeight: 18 },
  error: { color: theme.bad },
});
