import React, { useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Button } from "../components/common/Button";
import { TextField } from "../components/common/TextField";
import { environment, normalizeServer, saveServer } from "../config/environment";
import type { RootStackParamList } from "../navigation/types";
import { theme } from "../theme/tokens";

async function answers(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(`${url}/v1/inventory/availability?product_ids=1`, { signal: controller.signal });
    return response.ok && Array.isArray((await response.json()).items);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Une application installée ne peut pas deviner où tourne Zando : on lui donne l'adresse une seule fois. */
export function ServerScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [address, setAddress] = useState(environment.gatewayUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const save = async () => {
    const url = normalizeServer(address);
    if (!url) return setError("Cette adresse n’est pas valide. Exemple : 192.168.1.20");
    setBusy(true);
    setError(undefined);
    if (await answers(url)) {
      await saveServer(url);
      navigation.reset({ index: 0, routes: [{ name: "MainTabs" }] });
      return;
    }
    setBusy(false);
    setError("Zando ne répond pas à cette adresse. Vérifiez que l’ordinateur et le téléphone sont sur le même Wi-Fi.");
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.text}>Indiquez l’adresse de l’ordinateur qui fait tourner Zando. L’application s’en souviendra.</Text>
      <TextField
        label="Adresse du serveur"
        required
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="192.168.1.20"
        error={error}
        hint="Sur l’ordinateur, elle s’affiche à la fin de ./start.sh."
      />
      <Button label="Tester et enregistrer" loading={busy} disabled={!address.trim()} onPress={() => void save()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.bg },
  content: { padding: theme.spacing.lg, gap: theme.spacing.lg },
  text: { color: theme.ink, lineHeight: 21 },
});
