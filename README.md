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
Copy-Item .env.example .env
New-Item -ItemType Directory -Force secrets\jwt | Out-Null
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets\jwt\private.pem
openssl pkey -in secrets\jwt\private.pem -pubout -out secrets\jwt\public.pem
docker compose up --build
docker compose ps
```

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
