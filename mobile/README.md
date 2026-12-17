# Market, application mobile

Application Expo (React Native et TypeScript) pour les clients : catalogue, scan de code-barres, panier, commande et suivi.

## Lancer

Market doit déjà tourner (`./start.sh` à la racine). Puis, dans ce dossier :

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
| Application installée sur Android | Android Studio, puis `npm run android` |
| Simulateur iPhone | Xcode complet, puis `npm run ios` |

L'application utilise Expo 51 : l'Expo Go de l'App Store, plus récent, ne peut pas l'ouvrir.

Elle trouve seule l'adresse de Market : c'est l'ordinateur qui la sert. Pour en choisir une autre, remplissez `EXPO_PUBLIC_API_GATEWAY_URL`.
Dans un navigateur, la caméra n'est autorisée que sur `localhost` ou en HTTPS ; ailleurs, on saisit le code-barres.

## Vérifier

```bash
npm run typecheck
```
```bash
npm test
```
