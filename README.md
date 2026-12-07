# ReMarket

Marketplace alimentaire basée sur Open Food Facts.

## Stack

- Python 3.13 + FastAPI pour Auth, Catalogue, Commandes, Stock et Paiement
- GraphQL Strawberry + MongoDB pour le catalogue
- PostgreSQL partagé avec un schéma par domaine transactionnel
- Traefik comme API Gateway
- React + TypeScript + Vite pour le frontend

## Démarrage

```powershell
docker compose up --build
```

Applications :

| Composant | Accès |
|---|---|
| Frontend React | http://localhost:3000 |
| Gateway Traefik | http://localhost |
| Dashboard Traefik | http://localhost:8088 |
| Auth REST direct | http://localhost:8081 |
| Catalogue GraphQL direct | http://localhost:8082/graphql |

## Contrat API

Le contrat commun des microservices est défini dans [openapi.yaml](openapi.yaml).
Il documente les serveurs locaux et Docker, les payloads, les erreurs, le
catalogue GraphQL et les règles d'idempotence. Les tests de contrat peuvent
remplacer un service par un mock sans dépendre de son implémentation.

Les services exposent aussi `/health`. Par exemple :

```powershell
Invoke-RestMethod http://localhost:8081/health
Invoke-RestMethod http://localhost:8082/health
docker compose ps
```

### Tester les API dans Swagger UI

Les interfaces OpenAPI des services Order, Inventory et Payment sont
disponibles respectivement sur [Orders](http://localhost:8084/docs),
[Inventory](http://localhost:8083/docs) et
[Payments](http://localhost:8085/docs). La création d'une commande répond
`202 Accepted`; son paiement et sa réservation de stock sont traités ensuite
par le Saga RabbitMQ. Les étapes de test et exemples de requêtes sont décrits
dans le [guide des API et du Saga](docs/architecture/microservices-saga.md).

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
