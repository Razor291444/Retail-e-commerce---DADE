# ReMarket Mobile

Application Expo React Native + TypeScript du parcours client B2C, restaurateur
TerroirDirect B2B et scan QR.

## Prérequis

- Node.js 20 ou supérieur
- npm
- Docker Desktop avec la plateforme ReMarket démarrée
- Android Studio / émulateur Android, ou Xcode / simulateur iOS
- Expo Go pour un téléphone physique

## Configuration

Depuis ce dossier :

```powershell
Copy-Item .env.example .env
npm install
npx expo start
```

Variables disponibles :

| Variable | Valeur locale |
|---|---|
| `EXPO_PUBLIC_API_GATEWAY_URL` | laisser vide pour utiliser Traefik sur le port 80; définir l'URL de l'ordinateur pour un téléphone physique |
| `EXPO_PUBLIC_REST_BASE_PATH` | `/v1` |
| `EXPO_PUBLIC_GRAPHQL_PATH` | `/v1/graphql` |
| `EXPO_PUBLIC_API_TIMEOUT_MS` | `8000` |
| `EXPO_PUBLIC_USE_MOCK_FALLBACK` | `false` |
| `EXPO_PUBLIC_PAYMENT_SIMULATION_ENABLED` | `false` (test UI only; requires backend enablement) |

Sans surcharge, Android utilise `http://10.0.2.2` et iOS/Web
`http://localhost`, sur le port 80 exposé par Traefik. Sur un téléphone
physique, renseignez l'adresse IP locale de l'ordinateur plutôt que
`localhost`, par exemple `http://192.168.1.20`.

En mode Expo Web, si Metro choisit le port `8283`, Compose autorise cette
origine pour les appels CORS vers la passerelle. Après modification de
`docker-compose.yml`, appliquez-la avec `docker compose up -d`.

## Lancement avec Docker

Depuis la racine du dépôt :

```powershell
docker compose --env-file .env up --build
```

Traefik doit exposer le port `80` (ou l'URL configurée dans
`EXPO_PUBLIC_API_GATEWAY_URL`). Puis, dans `mobile/` :

```powershell
npx expo start
```

- Appuyer sur `a` pour Android
- Appuyer sur `i` pour iOS
- Appuyer sur `w` pour ouvrir la variante web
- Scanner le QR Expo avec Expo Go sur téléphone physique

## Vérifications

```powershell
npm run typecheck
npm run lint
npm test
```

Le fichier `.env` reste ignoré par Git. Aucun secret ou jeton n'est commité.

Le choix de paiement accepté/refusé est un simulateur de test sans données de
carte. Pour l'utiliser localement, activez-le dans `mobile/.env` et définissez
`PAYMENT_SIMULATION_ENABLED=true` côté Compose. Le backend reste désactivé par
défaut et doit toujours confirmer le résultat ; ne l'activez jamais en
production. La connexion n'est demandée qu'au moment de confirmer une commande.
