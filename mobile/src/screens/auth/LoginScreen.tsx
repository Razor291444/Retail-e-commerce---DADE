import React, { useRef, useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiRequest } from '../../api/httpClient';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { useAuth } from '../../store/AuthContext';
import type { RbacRole, TokenPair } from '../../types/models';
import { Button } from '../../components/common/Button';
import { TextField } from '../../components/common/TextField';
import { theme } from '../../theme/tokens';

type AuthResponse = {
  access_token: string;
  refresh_token: string;
  roles: RbacRole[];
};

function toTokenPair(response: AuthResponse): TokenPair {
  const role = response.roles.includes('customer')
    ? 'customer'
    : response.roles[0];
  if (!role) throw new Error('Aucun rôle attribué à ce compte.');
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    role,
    roles: response.roles,
  };
}

export const LoginScreen: React.FC<NativeStackScreenProps<RootStackParamList, 'Login'>> = ({ navigation }) => {
  const { login } = useAuth();
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('+33612345678');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpRequested, setOtpRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRefs = useRef<(TextInput | null)[]>([]);

  const otpCode = otpDigits.join('');

  const handleDigitChange = (index: number, value: string) => {
    const clean = value.replace(/[^0-9]/g, '').slice(-1);
    const next = [...otpDigits];
    next[index] = clean;
    setOtpDigits(next);
    if (clean && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePasswordLogin = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<AuthResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      await login(toTokenPair(res));
      navigation.goBack();
    } catch (err: any) {
      setErrorMsg(
        err?.status === 401
          ? 'Email ou mot de passe incorrect.'
          : err?.status === 429
          ? 'Trop de tentatives. Patientez avant de réessayer.'
          : err?.message || 'Service Authentification inaccessible.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await apiRequest('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone_number: phone.trim() }),
      });
      setOtpRequested(true);
    } catch (err: any) {
      setErrorMsg(
        err?.status === 429
          ? 'Trop de demandes de code. Patientez avant de réessayer.'
          : err?.message || "Échec d'envoi du code SMS."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<AuthResponse>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone_number: phone.trim(),
          code: otpCode,
        }),
      });
      await login(toTokenPair(res));
      navigation.goBack();
    } catch (err: any) {
      setErrorMsg(
        err?.status === 429
          ? 'Trop de codes incorrects. Demandez un nouveau code plus tard.'
          : 'Code SMS invalide ou expiré.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.brand}>Market Mobile</Text>
        <Text style={styles.badge}>Votre espace marché</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.segment}>
          <Pressable
            onPress={() => setMode('password')}
            style={[styles.segBtn, mode === 'password' && styles.segActive]}
          >
            <Text
              style={[
                styles.segText,
                mode === 'password' && styles.segTextActive,
              ]}
            >
              Mot de passe
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setMode('otp')}
            style={[styles.segBtn, mode === 'otp' && styles.segActive]}
          >
            <Text
              style={[styles.segText, mode === 'otp' && styles.segTextActive]}
            >
              SMS OTP
            </Text>
          </Pressable>
        </View>

        {errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {mode === 'password' ? (
          <View style={styles.formFields}>
            <TextField
              label="Email"
              autoCapitalize="none"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
            <TextField
              label="Mot de passe"
              secureTextEntry
              revealable
              value={password}
              onChangeText={setPassword}
            />
            <Button
              label="Se connecter"
              loading={loading}
              onPress={handlePasswordLogin}
              style={styles.action}
            />
          </View>
        ) : (
          <View style={styles.formFields}>
            <TextField
              label="Numéro de téléphone"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
            />
            <Button
              label="Envoyer un code à 6 chiffres"
              variant="secondary"
              loading={loading}
              onPress={handleRequestOtp}
              style={styles.action}
            />

            {otpRequested && (
              <>
                <Text style={styles.label}>
                  Code SMS OTP (valable 5 min, max 3 essais)
                </Text>
                <View style={styles.otpRow}>
                  {otpDigits.map((digit, idx) => (
                    <TextInput
                      key={idx}
                      ref={(el) => {
                        inputRefs.current[idx] = el;
                      }}
                      keyboardType="number-pad"
                      maxLength={1}
                      accessibilityLabel={`Code OTP chiffre ${idx + 1}`}
                      value={digit}
                      onChangeText={(val) => handleDigitChange(idx, val)}
                      style={styles.otpBox}
                    />
                  ))}
                </View>
                <Button
                  label="Vérifier le code & Se connecter"
                  loading={loading}
                  disabled={otpCode.length < 6}
                  onPress={handleVerifyOtp}
                  style={styles.action}
                />
              </>
            )}
          </View>
        )}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  header: {
    backgroundColor: theme.headerDark,
    paddingHorizontal: 20,
    paddingVertical: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: { color: theme.card, fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  badge: {
    color: theme.accent,
    backgroundColor: theme.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '600',
    overflow: 'hidden',
  },
  card: {
    marginHorizontal: 16,
    marginTop: 28,
    backgroundColor: theme.card,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 20,
    shadowColor: theme.ink,
    shadowOpacity: 0.06,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  },
  formFields: { gap: 14 },
  segment: {
    flexDirection: 'row',
    backgroundColor: theme.greyBg,
    borderRadius: theme.radius.lg,
    padding: 4,
    marginBottom: 18,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  segActive: { backgroundColor: theme.card, elevation: 1 },
  segText: { fontSize: 13, fontWeight: '600', color: theme.muted },
  segTextActive: { color: theme.ink },
  label: { fontSize: 12, fontWeight: '700', color: theme.neutral, marginBottom: 6 },
  otpRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 14,
  },
  otpBox: {
    flex: 1,
    height: 48,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 11,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    backgroundColor: theme.bg,
    color: theme.ink,
  },
  action: { marginTop: 4, marginBottom: 12 },
  errorBox: {
    backgroundColor: theme.badBg,
    borderColor: theme.bad,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  errorText: { color: theme.bad, fontSize: 12, lineHeight: 18 },
});

export { OtpVerifyScreen } from '../AuthScreens';