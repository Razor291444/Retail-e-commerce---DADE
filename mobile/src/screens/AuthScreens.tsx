import React, { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { SubmitButton } from "../components/common/States";
import { theme } from "../theme/tokens";
import { apiRequest } from "../api/httpClient";
import { useAuth } from "../store/AuthContext";
import type { AuthStackParamList } from "../navigation/types";
import type { RbacRole, TokenPair } from "../types/models";

type AuthResponse = {
  access_token: string;
  refresh_token: string;
  roles: RbacRole[];
};

function toTokenPair(response: AuthResponse): TokenPair {
  const roles = response.roles;
  const role = roles.includes("customer") ? "customer" : roles[0];
  if (!role) throw new Error("Aucun rôle attribué à ce compte");
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    role,
    roles,
  };
}

export function LoginScreen({ navigation }: NativeStackScreenProps<AuthStackParamList, "Login">) {
  const { login } = useAuth();
  const [otp, setOtp] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  async function submit() {
    setLoading(true); setError(undefined);
    try {
      if (otp) { await apiRequest("/auth/otp/request", { method: "POST", body: JSON.stringify({ phone }) }); navigation.navigate("OtpVerify", { phone }); }
      else {
        const response = await apiRequest<AuthResponse>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
        await login(toTokenPair(response));
      }
    } catch (cause) { setError((cause as Error).message || "Connexion impossible"); }
    finally { setLoading(false); }
  }
  return <View style={styles.page}><Text style={styles.title}>ReMarket</Text><View style={styles.tabs}><Text style={!otp ? styles.activeTab : styles.tab} onPress={() => setOtp(false)}>Mot de passe</Text><Text style={otp ? styles.activeTab : styles.tab} onPress={() => setOtp(true)}>SMS OTP</Text></View>{otp ? <><TextInput style={styles.input} placeholder="+33 6 00 00 00 00" keyboardType="phone-pad" value={phone} onChangeText={setPhone} /></> : <><TextInput style={styles.input} placeholder="Email" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} /><TextInput style={styles.input} placeholder="Mot de passe" secureTextEntry value={password} onChangeText={setPassword} /></>} {error && <Text style={styles.error}>{error}</Text>}<SubmitButton label={otp ? "Envoyer le code" : "Se connecter"} loading={loading} onPress={() => void submit()} /></View>;
}
export function OtpVerifyScreen({ route }: NativeStackScreenProps<AuthStackParamList, "OtpVerify">) {
  const { login } = useAuth();
  const [code, setCode] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [loading, setLoading] = useState(false);
  async function verify() {
    if (attempts >= 3) return;
    setLoading(true);
    try {
      const response = await apiRequest<AuthResponse>("/auth/otp/verify", { method: "POST", body: JSON.stringify({ phone_number: route.params.phone, code }) });
      await login(toTokenPair(response));
    } catch { setAttempts((value) => value + 1); }
    finally { setLoading(false); }
  }
  return <View style={styles.page}><Text style={styles.title}>Code SMS</Text><TextInput style={styles.input} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="sms-otp" maxLength={6} accessibilityLabel="Code OTP à 6 chiffres" /><Text style={styles.muted}>Validité 5 minutes · Tentatives {attempts}/3</Text><SubmitButton label="Valider" loading={loading} disabled={code.length !== 6 || attempts >= 3} onPress={() => void verify()} /></View>;
}
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: theme.bg, padding: 24, justifyContent: "center" }, title: { fontSize: 28, fontWeight: "700", color: theme.ink, marginBottom: 24, textAlign: "center" }, tabs: { flexDirection: "row", marginBottom: 16 }, tab: { flex: 1, textAlign: "center", color: theme.muted, padding: 10 }, activeTab: { flex: 1, textAlign: "center", color: theme.accent, borderBottomWidth: 2, borderBottomColor: theme.accent, padding: 10 }, input: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: theme.radius.md, padding: 14, marginVertical: 6 }, muted: { color: theme.muted, textAlign: "center", marginVertical: 12 }, error: { color: theme.bad, marginVertical: 8 } });
