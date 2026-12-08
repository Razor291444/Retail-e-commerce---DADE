import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { httpClient } from '../../api/httpClient';
import { useAuthStore } from '../../store/authStore';

export const LoginScreen: React.FC = () => {
  const setSession = useAuthStore((s) => s.setSession);
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [email, setEmail] = useState('customer@market.test');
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
      const res = await httpClient.post<{
        access_token: string;
        refresh_token?: string;
      }>('/auth/login', { email: email.trim(), password });
      await setSession(res.access_token, res.refresh_token ?? null);
    } catch (err: any) {
      setErrorMsg(
        err?.status === 401
          ? 'Email ou mot de passe incorrect (HTTP 401).'
          : err?.status === 429
          ? 'Trop de tentatives (HTTP 429). Patientez avant de réessayer.'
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
      await httpClient.post('/auth/otp/request', {
        phone_number: phone.trim(),
      });
      setOtpRequested(true);
    } catch (err: any) {
      setErrorMsg(
        err?.status === 429
          ? 'Trop de demandes SMS (HTTP 429).'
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
      const res = await httpClient.post<{
        access_token: string;
        refresh_token?: string;
      }>('/auth/otp/verify', {
        phone_number: phone.trim(),
        code: otpCode,
      });
      await setSession(res.access_token, res.refresh_token ?? null);
    } catch (err: any) {
      setErrorMsg(
        err?.status === 429
          ? 'HTTP 429 : Code OTP bloqué après 3 tentatives erronées.'
          : 'HTTP 401 : Code OTP invalide ou expiré.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.brand}>Market Mobile</Text>
        <Text style={styles.badge}>JWT RS256</Text>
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
          <>
            <Text style={styles.label}>Email</Text>
            <TextInput
              autoCapitalize="none"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
              style={styles.input}
            />
            <Text style={styles.label}>Mot de passe</Text>
            <TextInput
              secureTextEntry
              value={password}
              onChangeText={setPassword}
              style={styles.input}
            />
            <Pressable
              disabled={loading}
              onPress={handlePasswordLogin}
              style={[styles.primaryBtn, loading && styles.disabled]}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryText}>Se connecter</Text>
              )}
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.label}>Numéro de téléphone</Text>
            <TextInput
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
              style={styles.input}
            />
            <Pressable
              disabled={loading}
              onPress={handleRequestOtp}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryText}>
                Envoyer un code à 6 chiffres
              </Text>
            </Pressable>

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
                      value={digit}
                      onChangeText={(val) => handleDigitChange(idx, val)}
                      style={styles.otpBox}
                    />
                  ))}
                </View>
                <Pressable
                  disabled={loading || otpCode.length < 6}
                  onPress={handleVerifyOtp}
                  style={[
                    styles.primaryBtn,
                    (loading || otpCode.length < 6) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryText}>
                    Vérifier le code &amp; Se connecter
                  </Text>
                </Pressable>
              </>
            )}
          </>
        )}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F7F6F3' },
  header: {
    backgroundColor: '#12151C',
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  badge: {
    color: '#7FA6FF',
    backgroundColor: '#1C2230',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '600',
  },
  card: {
    margin: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E4E9',
    padding: 16,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    padding: 4,
    marginBottom: 14,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  segActive: { backgroundColor: '#2563EB' },
  segText: { fontSize: 13, fontWeight: '600', color: '#6B7280' },
  segTextActive: { color: '#FFFFFF' },
  label: { fontSize: 12, fontWeight: '600', color: '#374151', marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
    fontSize: 14,
  },
  otpRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 14,
  },
  otpBox: {
    flex: 1,
    height: 46,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    backgroundColor: '#FAFAF9',
  },
  primaryBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryText: { color: '#FFFFFF', fontWeight: '600', fontSize: 14 },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: '#2563EB',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    marginBottom: 12,
  },
  secondaryText: { color: '#2563EB', fontWeight: '600', fontSize: 13 },
  disabled: { opacity: 0.5 },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  errorText: { color: '#991B1B', fontSize: 12 },
});