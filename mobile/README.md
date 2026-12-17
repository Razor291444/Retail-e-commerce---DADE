# Zando, application mobile

Application Expo (React Native et TypeScript) pour les clients : catalogue, scan de code-barres, panier, commande et suivi.

## Lancer

Zando doit déjà tourner (`./start.sh` à la racine). Puis, dans ce dossier :

```bash
npm install
```
```bash
npm run web -- --port 8082
```

| Où l'ouvrir | Comment |
|---|---|
| Sur l'ordinateur | http://localhost:8082, avec l'affichage téléphone du navigateur |
| Sur un téléphone, même Wi-Fi | `http://ADRESSE_IP_DE_L_ORDINATEUR:8082` dans son navigateur |
| Application installée sur Android | Le fichier APK, voir plus bas |
| Simulateur iPhone | Xcode complet, puis `npm run ios` |

L'application utilise Expo 51 : l'Expo Go de l'App Store, plus récent, ne peut pas l'ouvrir.

Elle trouve seule l'adresse de Zando : c'est l'ordinateur qui la sert. Pour en choisir une autre, remplissez `EXPO_PUBLIC_API_GATEWAY_URL`.

## Fabriquer l'APK

```bash
npx eas-cli@latest build --platform android --profile preview
```

Il faut être connecté à Expo avec un compte qui a accès à `alexnguemnins-team`. Expo construit l'application en ligne et donne un lien à ouvrir sur le téléphone.

Au premier lancement, l'application demande **l'adresse du serveur** : c'est l'adresse Wi-Fi de l'ordinateur, affichée à la fin de `./start.sh`. Le téléphone et l'ordinateur doivent être sur le même réseau. Si le Wi-Fi de l'école bloque les échanges entre appareils, utilisez un partage de connexion.

Les icônes et l'écran de démarrage viennent de `assets/icon.jpeg`. Le dossier `android/` n'est jamais enregistré : Expo le recrée à partir de `app.json`.

Dans un navigateur, la caméra n'est autorisée que sur `localhost` ou en HTTPS ; ailleurs, on saisit le code-barres.

## Vérifier

```bash
npm run typecheck
```
```bash
npm test
```
