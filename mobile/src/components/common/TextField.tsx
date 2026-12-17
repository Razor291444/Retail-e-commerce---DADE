import React, { useState } from "react";
import {
  Pressable,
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
  required?: boolean;
  error?: string;
  revealable?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
}

export function TextField({
  accessibilityLabel,
  containerStyle,
  error,
  hint,
  required = false,
  inputStyle,
  label,
  revealable = false,
  onBlur,
  onFocus,
  ...inputProps
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const description = error || hint;
  return (
    <View style={[styles.container, containerStyle]}>
      <Text style={styles.label}>{label}{required ? <Text style={{ color: theme.bad }}> *</Text> : null}</Text>
      <View
        style={[
          styles.inputRow,
          focused && styles.inputFocused,
          error ? styles.inputError : undefined,
        ]}
      >
        <TextInput
          {...inputProps}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityHint={description}
          secureTextEntry={revealable ? !passwordVisible : inputProps.secureTextEntry}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, inputStyle]}
        />
        {revealable ? (
          <Pressable
            onPress={() => setPasswordVisible((visible) => !visible)}
            accessibilityRole="button"
            accessibilityLabel={
              passwordVisible
                ? "Masquer le mot de passe"
                : "Afficher le mot de passe"
            }
            style={styles.revealButton}
          >
            <Text style={styles.revealText}>{passwordVisible ? "Masquer" : "Afficher"}</Text>
          </Pressable>
        ) : null}
      </View>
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
    flex: 1,
    minHeight: 48,
    backgroundColor: theme.card,
    color: theme.ink,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  inputRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: theme.radius.md,
    backgroundColor: theme.card,
  },
  inputFocused: { borderColor: theme.accent, borderWidth: 2 },
  inputError: { borderColor: theme.bad },
  revealButton: { paddingHorizontal: 12, paddingVertical: 10 },
  revealText: { color: theme.accent, fontSize: 12, fontWeight: "700" },
  description: { color: theme.muted, fontSize: 12, lineHeight: 18 },
  error: { color: theme.bad },
});
