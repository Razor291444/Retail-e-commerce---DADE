import React, { useState } from 'react';
import {
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { apiRequest } from '../../api/httpClient';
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

export const LoginScreen: React.FC = () => {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handlePasswordLogin = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<AuthResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      await login(toTokenPair(res));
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

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.brand}>Market</Text>
        <Text style={styles.badge}>Espace client</Text>
      </View>

      <View style={styles.card}>
        {errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        <View style={styles.formFields}>
          <Text style={{ color: theme.muted, fontSize: 12 }}><Text style={{ color: theme.bad }}>*</Text> Champ obligatoire</Text>
          <TextField label="Email" required autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
          <TextField label="Mot de passe" required secureTextEntry revealable value={password} onChangeText={setPassword} />
          <Button label="Se connecter" loading={loading} disabled={!email.trim() || !password} onPress={handlePasswordLogin} style={styles.action} />
        </View>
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

