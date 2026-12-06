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
| `EXPO_PUBLIC_API_GATEWAY_URL` | `http://localhost:8080` |
| `EXPO_PUBLIC_REST_BASE_PATH` | `/v1` |
| `EXPO_PUBLIC_GRAPHQL_PATH` | `/v1/graphql` |
| `EXPO_PUBLIC_API_TIMEOUT_MS` | `8000` |
| `EXPO_PUBLIC_USE_MOCK_FALLBACK` | `false` |

Sur Android, `10.0.2.2:8080` est utilisé automatiquement si aucune surcharge
n'est définie. Sur iOS/Web, `localhost:8080` est utilisé. Sur un téléphone
physique, renseignez l'adresse IP locale de l'ordinateur plutôt que
`localhost`, par exemple `http://192.168.1.20:8080`.

## Lancement avec Docker

Depuis la racine du dépôt :

```powershell
docker compose --env-file .env up --build
```

Traefik doit exposer le port `8080`. Puis, dans `mobile/` :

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
