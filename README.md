# ReMarket

Marketplace alimentaire basée sur Open Food Facts.

## Stack

- Python 3.13 + FastAPI pour Catalogue, Commandes et Stock
- Java 21 + Spring Boot pour Authentification et Paiement versionnés
- GraphQL Strawberry + MongoDB pour le catalogue
- PostgreSQL partagé avec un schéma par domaine transactionnel
- Traefik comme point d'entrée API, avec ForwardAuth RS256/JWKS
- React + TypeScript + Vite pour le frontend

## Démarrage

Applications :

| Composant | Accès |
|---|---|
| Frontend React | http://localhost:3000 |
| API Gateway Traefik | http://localhost:8080 |

Les APIs métier ne publient pas de ports hôte : les clients passent par
Traefik. Les routes de santé internes ne sont pas exposées aux clients.
Configurez les clés RSA locales avant de démarrer les services Java :

```powershell
# À faire seulement si .env n'existe pas encore; ne pas écraser vos secrets locaux.
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Dans `.env`, vérifiez les chemins `JWT_PRIVATE_KEY_PATH`,
`JWT_PUBLIC_KEY_PATH` et `JWT_KEY_DIRECTORY`. Si les deux clés existent déjà,
gardez-les : les remplacer invalide les jetons existants. Si elles sont absentes,
générez-les une seule fois :

```powershell
New-Item -ItemType Directory -Force secrets\jwt | Out-Null
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets\jwt\private.pem
openssl pkey -in secrets\jwt\private.pem -pubout -out secrets\jwt\public.pem
```

Pour créer les comptes de démonstration, activez `AUTH_SEED_TEST_USERS=true`
dans `.env` et renseignez un email ainsi qu'un mot de passe distinct pour chaque
rôle. Le seed s'exécute au démarrage du service Auth; les mots de passe sont
stockés en BCrypt. Il ajoute les rôles aux comptes existants, mais ne réinitialise
pas leurs mots de passe.

| Variable email | Rôle |
|---|---|
| `AUTH_SEED_ADMIN_EMAIL` | `admin` |
| `AUTH_SEED_CATALOG_MANAGER_EMAIL` | `catalog_manager` |
| `AUTH_SEED_ANALYST_EMAIL` | `analyst` |
| `AUTH_SEED_LOGISTICS_EMAIL` | `logistics` |
| `AUTH_SEED_CUSTOMER_EMAIL` | `customer` |
| `AUTH_SEED_SERVICE_EMAIL` | `service_account` (technique, pas un compte UI) |

Ne versionnez jamais `.env` et ne réutilisez pas les mots de passe de production.
Conservez également les paramètres MongoDB présents dans `.env.example`, en
particulier `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD`,
`CATALOG_MONGO_USER` et `CATALOG_MONGO_PASSWORD`.

Après configuration, démarrez le backend et les interfaces dans trois fenêtres
PowerShell :

```powershell
# Fenêtre 1 — à la racine du dépôt
docker compose up --build -d
docker compose ps
```

```powershell
# Fenêtre 2 — frontend Web
Set-Location Frontend_web
npm run dev -- --host 0.0.0.0
```

```powershell
# Fenêtre 3 — application mobile / Expo Go
Set-Location mobile
npx expo start --host lan --port 8088
```

Pour construire l'APK localement après avoir installé le NDK requis via Android
Studio, ouvrez une autre fenêtre PowerShell :

```powershell
Set-Location mobile\android
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
.\gradlew.bat :app:assembleRelease
```

L'APK de test est généré sous
`mobile\android\app\build\outputs\apk\release\app-release.apk`. Le type de
signature Release doit être remplacé par une clé de publication avant une
distribution Play Store.

Les routes publiques d'authentification sont limitées en débit :
`POST /v1/auth/login`, `/refresh`, `/otp/request` et `/otp/verify`.
`GET /.well-known/jwks.json` est public. Les routes Auth restantes et les
routes `/v1/orders`, `/v1/inventory`, `/v1/warehouses`, `/v1/payments` et
`/v1/graphql` exigent un JWT RS256; la Gateway et chaque service métier
vérifient le jeton et appliquent leur politique de rôles. Traefik génère ou
valide `X-Request-ID` et applique des limites standard aux routes protégées.

Les rôles principaux sont `admin`, `catalog_manager`, `analyst`, `logistics`,
`service_account` et `customer`. Les mutations du catalogue sont réservées à
`catalog_manager` et `admin`. Les commandes utilisent un compte
`service_account` pour appeler le catalogue, le stock et le paiement Java.
Les commandes associent le `sub` UUID du JWT à leur propre enregistrement
client; le client ne choisit pas son `customer_id`.

L'interface Web accepte les chemins directs `/dashboard`, `/orders`,
`/catalog`, `/logistics` et `/observability`; une session valide reste
obligatoire et les pages sont contrôlées selon les rôles :

| Rôle | Vues Web | Vues Mobile |
|---|---|---|
| `admin` | Toutes les cinq vues | Parcours de l'application |
| `catalog_manager` | Tableau de bord, catalogue | Catalogue |
| `analyst` | Toutes les cinq vues | Catalogue et commandes autorisées par l'API |
| `logistics` | Tableau de bord, commandes, catalogue, logistique | Catalogue et commandes autorisées par l'API |
| `customer` | Aucune vue Web client dans cette branche | Catalogue et ses propres commandes |
| `service_account` | Aucune; compte technique | Aucune; compte technique |

Utilisez `http://localhost:5173/catalog` (ou `:3000` si vous utilisez le
conteneur Web) et remplacez `catalog` par la vue souhaitée. Une URL directe
amène d'abord à la connexion si aucune session n'est active; la destination
est conservée après connexion. L'application mobile est native : après login,
ses écrans s'ouvrent depuis les onglets et la navigation de l'application, pas
depuis des chemins Web dans un navigateur.

Le dépôt ne fournit pas de service Dashboard/Observability ni de source
d'agrégats inter-domaines. Les routes correspondantes ne sont donc pas
configurées dans cette branche.

## Datalake RustFS

RustFS et le worker `data-lake` sont lancés dans Docker Compose. Les fichiers
de données persistants de RustFS sont stockés sous `Storage/datalake` sur
l'hôte, monté dans le conteneur sur `/data`. Arrêtez RustFS Launcher avant de
lancer Compose s'il utilise déjà les ports `9000` ou `9001`.

L'API S3 est joignable depuis les conteneurs via `http://rustfs:9000` et la
console depuis l'hôte via `http://localhost:9001`. Le bucket
`remarket-lake` est créé automatiquement. Les clés d'accès sont configurées
par `RUSTFS_ACCESS_KEY` et `RUSTFS_SECRET_KEY` dans `.env`.

Le worker copie les snapshots des tables PostgreSQL et du catalogue MongoDB en Parquet dans les zones
`raw/staging/curated/consumption`, et capte les créations de commandes par
micro-batch via l'outbox transactionnelle. Le registre et l'historique
d'ingestion sont disponibles dans `lake_catalog.datasets` et
`lake_catalog.ingestion_runs` de PostgreSQL.

Voir le guide [Datalake RustFS](docs/architecture/data-lake.md) pour le schéma
d'architecture, le catalogue des datasets, les paramètres, les limites et les
étapes de vérification.

## Services Java Authentification et Paiement

Les services Spring Boot 3 / Java 21 sous `services/auth-service` et
`services/payment-service` portent les routes versionnées
`/v1/auth`, `/.well-known/jwks.json` et `/v1/payments`. L'ancien Auth Python
n'est pas lancé par Compose; les services Python Catalogue, Commandes et Stock
restent internes au réseau Compose et ne sont atteignables publiquement qu'à
travers Traefik.

Les deux services partagent le conteneur PostgreSQL dédié `dbMarketplace` mais
se connectent avec les rôles distincts `auth_svc` et `payments_svc`, chacun
limité à son schéma. Ils publient les événements des tables outbox vers Kafka
(`auth-events` et `payments-events`).

Seul le profil de test génère une clé RSA éphémère en mémoire. L'OTP nécessite
un fournisseur SMS configuré via `OTP_DELIVERY_URL` (et éventuellement
`OTP_DELIVERY_BEARER_TOKEN`).

## Catalogue Open Food Facts

Le catalogue est exclusivement stocké dans MongoDB. PostgreSQL conserve
uniquement `integration.product_mapping`, qui relie le code-barres et le
`product_id` utilisé par les commandes et le stock.

Pour préparer un export JSONL :

```powershell
.\.venv\Scripts\python `
  Storage\data-generator\open_food_facts_to_postgres.py `
  --input "C:\data\openfoodfacts.jsonl" `
  --mapping-file "C:\data\product-mapping.json" `
  --mongo-output "C:\data\products-normalized.json" `
  --limit 10000
```

Le générateur charge automatiquement `POSTGRES_DB`, `POSTGRES_USER` et
`POSTGRES_PASSWORD` depuis le fichier `.env` à la racine. Les variables déjà
présentes dans la session PowerShell restent prioritaires.

Puis importer MongoDB :

```powershell
mongoimport --uri mongodb://localhost:27017/remarket `
  --collection products --file C:\data\products-normalized.json --jsonArray
```

Le fichier [create_schema_and_tables.sql](<C:/Users/Ruben Mougoué/Desktop/Retail-e-commerce---DADE/Storage/postgres/create_schema_and_tables.sql>) est conservé comme référence SQL Server historique. Docker utilise le script PostgreSQL dédié [init_postgres.sql](<C:/Users/Ruben Mougoué/Desktop/Retail-e-commerce---DADE/Storage/postgres/init_postgres.sql>).

MongoDB utilise deux comptes distincts : `MONGO_INITDB_ROOT_USERNAME` /
`MONGO_INITDB_ROOT_PASSWORD` pour administrer MongoDB et
`CATALOG_MONGO_USER` / `CATALOG_MONGO_PASSWORD` pour l'application catalogue.
Le script `mongo_init.js` doit être exécuté avec le premier compte.
