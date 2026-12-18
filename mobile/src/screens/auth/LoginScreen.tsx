import React, { useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { internationalPhone } from '../../utils/phone';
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

const RESEND_SECONDS = 30;
const PASSWORD_MIN = 8;

/** Se connecter par mot de passe ou par SMS, ou créer son compte. Ensuite, on revient où on était. */
export const LoginScreen: React.FC = () => {
  const { login } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [way, setWay] = useState<'email' | 'sms' | 'signup'>('email');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [realSms, setRealSms] = useState(true);
  const [wait, setWait] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const run = async (work: () => Promise<void>) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await work();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Le service de connexion ne répond pas.');
    } finally {
      setLoading(false);
    }
  };

  const open = async (path: string, body: Record<string, string>, customerName?: string) => {
    await login(toTokenPair(await apiRequest<AuthResponse>(path, { method: 'POST', body: JSON.stringify(body) })));
    // Le compte existe déjà à ce stade : si l'enregistrement du nom échoue, le client peut quand même commander.
    if (customerName) await apiRequest('/customers/me', { method: 'PUT', body: JSON.stringify({ name: customerName }) }).catch(() => undefined);
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace('MainTabs');
  };

  const sendCode = () => run(async () => {
    const number = internationalPhone(phone);
    if (!number) throw new Error('Ce numéro n’est pas valide. Exemple : 06 12 34 56 78');
    const answer = await apiRequest<{ real_sms?: boolean }>('/auth/otp/request', { method: 'POST', body: JSON.stringify({ phone_number: number }) });
    setRealSms(answer.real_sms !== false);
    setSentTo(number);
    setCode('');
    setWait(RESEND_SECONDS);
  });

  const signUp = () => run(async () => {
    if (name.trim().length < 2) throw new Error('Indiquez votre nom.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) throw new Error('Cet email n’est pas valide. Exemple : prenom@exemple.fr');
    if (password.length < PASSWORD_MIN) throw new Error(`Le mot de passe doit avoir au moins ${PASSWORD_MIN} caractères.`);
    await open('/auth/register', { email: email.trim().toLowerCase(), password }, name.trim());
  });

  const choose = (next: 'email' | 'sms' | 'signup') => {
    setWay(next);
    setErrorMsg(null);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Image source={require('../../../assets/logo.png')} style={styles.logo} accessibilityLabel="Logo Zando" />
          <Text style={styles.brand}>Zando</Text>
        </View>

        <View style={styles.card}>
          {way === 'signup' ? <Text style={styles.title} accessibilityRole="header">Créer un compte</Text> : (
          <View style={styles.tabs} accessibilityRole="tablist">
            {([['email', 'Email'], ['sms', 'Code par SMS']] as const).map(([id, label]) => (
              <Pressable key={id} onPress={() => choose(id)} accessibilityRole="tab" accessibilityState={{ selected: way === id }} style={[styles.tab, way === id && styles.tabOn]}>
                <Text style={[styles.tabText, way === id && styles.tabTextOn]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          )}

          {errorMsg && (
            <View style={styles.errorBox} accessibilityRole="alert">
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}

          {way === 'signup' ? (
            <View style={styles.formFields}>
              <TextField label="Nom et prénom" required autoComplete="name" maxLength={100} value={name} onChangeText={setName} />
              <TextField label="Email" required autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={email} onChangeText={setEmail} />
              <TextField label="Mot de passe" required secureTextEntry revealable autoCapitalize="none" autoComplete="new-password" maxLength={72} hint={`Au moins ${PASSWORD_MIN} caractères.`} value={password} onChangeText={setPassword} />
              <Button label="Créer mon compte" loading={loading} disabled={!name.trim() || !email.trim() || !password} onPress={() => void signUp()} style={styles.action} />
              <Button label="J’ai déjà un compte" variant="quiet" disabled={loading} onPress={() => choose('email')} />
            </View>
          ) : way === 'email' ? (
            <View style={styles.formFields}>
              <TextField label="Email" required autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={email} onChangeText={setEmail} />
              <TextField label="Mot de passe" required secureTextEntry revealable value={password} onChangeText={setPassword} />
              <Button label="Se connecter" loading={loading} disabled={!email.trim() || !password} onPress={() => void run(() => open('/auth/login', { email: email.trim().toLowerCase(), password }))} style={styles.action} />
              <Button label="Créer un compte" variant="quiet" disabled={loading} onPress={() => choose('signup')} />
            </View>
          ) : !sentTo ? (
            <View style={styles.formFields}>
              <TextField label="Numéro de téléphone" required keyboardType="phone-pad" autoComplete="tel" placeholder="06 12 34 56 78" hint="Le numéro enregistré sur votre compte." value={phone} onChangeText={setPhone} />
              <Button label="Recevoir un code" loading={loading} disabled={!phone.trim()} onPress={() => void sendCode()} style={styles.action} />
            </View>
          ) : (
            <View style={styles.formFields}>
              <Text style={styles.muted}>
                {realSms
                  ? `Si le ${sentTo} est enregistré sur un compte, un code vient de lui être envoyé.`
                  : `Mode démonstration : aucun vrai SMS n’est envoyé. Si le ${sentTo} est enregistré sur un compte, son code s’affiche sur l’ordinateur du projet, à l’adresse http://localhost:8091.`}
                {' '}Il est valable 5 minutes.
              </Text>
              <TextField label="Code reçu" required keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" value={code} onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 6))} />
              <Button label="Se connecter" loading={loading} disabled={code.length !== 6} onPress={() => void run(() => open('/auth/otp/verify', { phone_number: sentTo, code }))} style={styles.action} />
              <Button label={wait ? `Renvoyer dans ${wait} s` : 'Renvoyer le code'} variant="quiet" disabled={loading || wait > 0} onPress={() => void sendCode()} />
              <Button label="Changer de numéro" variant="quiet" disabled={loading} onPress={() => { setSentTo(''); setErrorMsg(null); }} />
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  header: { alignItems: 'center', paddingTop: 28, gap: 6 },
  logo: { width: 72, height: 72 },
  brand: { color: theme.accent, fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  tabs: { flexDirection: 'row', backgroundColor: theme.greyBg, borderRadius: theme.radius.md, padding: 4, marginBottom: 18 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: theme.radius.sm },
  tabOn: { backgroundColor: theme.card },
  tabText: { color: theme.muted, fontWeight: '600' },
  tabTextOn: { color: theme.ink },
  title: { color: theme.ink, fontSize: 20, fontWeight: '700', marginBottom: 18 },
  muted: { color: theme.muted, lineHeight: 20 },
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

