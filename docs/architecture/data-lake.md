# Datalake ReMarket avec RustFS

## Architecture

```mermaid
flowchart LR
    API[Microservices opérationnels] -->|PostgreSQL batch| INGEST[Worker data-lake]
    Mongo[MongoDB catalogue] -->|Snapshot batch| INGEST
    API -->|Outbox transactionnelle order.created| INGEST
    INGEST -->|S3 compatible| RAW[(RustFS / raw)]
    RAW --> STAGING[(staging / Parquet)]
    STAGING --> CURATED[(curated / Parquet)]
    CURATED --> CONSUMPTION[(consumption / Parquet)]
    INGEST --> META[(PostgreSQL lake_catalog)]
```

RustFS et le worker d'ingestion tournent tous deux dans Docker Compose. Le répertoire hôte `Storage/datalake` est monté dans RustFS sur `/data` et conserve ses données après l'arrêt des conteneurs. L'API S3 est accessible au worker sur `http://rustfs:9000`; la console est publiée sur `http://localhost:9001`. Le worker Python écrit des objets Parquet compressés Zstandard et conserve également une copie JSONL dans `raw` pour l'audit. Les objets sont organisés par zone, dataset et date d'ingestion :

```text
s3://remarket-lake/
  raw/orders/orders/ingest_date=2026-11-24/...
  staging/orders/orders/ingest_date=2026-11-24/...
  curated/orders/orders/ingest_date=2026-11-24/...
  consumption/orders/orders/ingest_date=2026-11-24/...
```

Le format est du Parquet partitionné, avec des datasets logiques référencés dans `lake_catalog.datasets`. Cette première version n'utilise pas encore de format de table transactionnel comme Apache Iceberg/Delta : les fichiers sont stables par exécution logique et une reprise réécrit les mêmes clés, mais les mises à jour et suppressions source ne sont pas répercutées comme des mutations de table. Pour plusieurs écrivains, les mises à jour incrémentales ou les requêtes SQL concurrentes, ajouter Iceberg/Delta et un moteur de requête (Spark/Trino) avant l'usage de production.

## Zones et transformations

| Zone | Contenu et règle |
|---|---|
| `raw` | Copie source append-only : Parquet pour l'analyse et JSONL pour conserver le payload lisible. Les snapshots sont horodatés. |
| `staging` | Données extraites en Parquet. Les champs imbriqués du catalogue sont sérialisés dans `attributes_json` pour stabiliser le schéma. |
| `curated` | Données validées : clés primaires renseignées et uniques par lot, emails normalisés en minuscules, devises en majuscules. |
| `consumption` | Exposition Parquet destinée aux notebooks et outils BI ; la projection `orders.customers` exclut nom et email. |

Les contrôles de clé primaire échouent explicitement en cas de doublon ou de valeur manquante ; les lignes ne sont pas supprimées silencieusement.

## Ingestion

### Batch

Au démarrage puis toutes les 900 secondes (`BATCH_INTERVAL_SECONDS`), le worker prend un snapshot de `orders.customers`, `orders.orders`, `orders.order_items`, `payments.payments`, `inventory.warehouse`, `inventory.stock`, `inventory.reservations` et de la collection MongoDB `catalog`. Les snapshots PostgreSQL sont des lectures de tables opérationnelles ; le batch ne bloque ni ne modifie les écritures métier.

Le batch est relançable : chaque exécution possède un identifiant unique dans le chemin d'objet et la lecture est découpée en blocs (`BATCH_CHUNK_SIZE`, 5 000 lignes par défaut). La fréquence est configurable. Une évolution vers de gros volumes devra remplacer ces snapshots complets par une extraction incrémentale/CDC afin de limiter les lectures et le stockage.

### Streaming / micro-batch

Lors de la création d'une commande, `order-service` insère `order.created` dans `orders.lake_outbox` dans la même transaction que la commande et ses lignes. Le worker interroge les événements sans `processed_at` toutes les 2 secondes (`STREAM_POLL_SECONDS`), persiste l'appartenance et la date de partition du micro-lot avant l'upload, écrit les quatre zones, marque les événements traités puis met à jour le high-water mark de `lake_catalog.checkpoints`. Le filtre sur le marqueur évite de perdre un événement si des transactions concurrentes obtiennent leurs séquences dans un ordre différent de leur commit. En cas d'échec, le même lot et les mêmes clés/partitions sont réessayés; les objets déjà déposés sont remplacés et le run est marqué `FAILED` avec sa progression.

Les datasets batch sont traités indépendamment. Une source indisponible produit un run `FAILED` avec le nombre de lignes traité et sa cible, sans empêcher les autres datasets ni le polling de l'outbox. Le worker réessaie les snapshots lors du prochain intervalle batch.

Le flux initial couvre uniquement la création des commandes. Pour les paiements, stocks et changements de statut, ajouter une outbox par domaine et des consommateurs/checkpoints distincts ; ne pas lire directement les tables transactionnelles comme substitut à un CDC complet.

## Catalogue et traçabilité

Le worker crée et maintient dans PostgreSQL :

- `lake_catalog.datasets` : nom logique, description, source, mode d'ingestion, clé primaire et classification.
- `lake_catalog.ingestion_runs` : identifiant de run, source, clés d'objets ou préfixe cible, nombre de lignes, état et horodatages.
- `lake_catalog.checkpoints` : dernier numéro d'événement traité pour chaque flux.
- `lake_catalog.event_batches` : membres, date de partition, clés déjà écrites et état du micro-lot courant.

Datasets enregistrés :

| Dataset logique | Source | Mode | Clé | Classification |
|---|---|---|---|---|
| `orders.customers` | PostgreSQL `orders.customers` | Batch | `id` | `personal_data` |
| `orders.orders` | PostgreSQL `orders.orders` | Batch | `id, created_at` | `internal` |
| `orders.order_items` | PostgreSQL `orders.order_items` | Batch | `id` | `internal` |
| `payments.payments` | PostgreSQL `payments.payments` | Batch | `id` | `internal` |
| `inventory.warehouse` | PostgreSQL `inventory.warehouse` | Batch | `id` | `internal` |
| `inventory.stock` | PostgreSQL `inventory.stock` | Batch | `product_id, warehouse_id` | `internal` |
| `inventory.reservations` | PostgreSQL `inventory.reservations` | Batch | `id` | `internal` |
| `catalog.products` | MongoDB `catalog.catalog` | Batch | `product_id` | `internal` |
| `orders.events` | PostgreSQL `orders.lake_outbox` | Streaming | `event_id` | `internal` |

Les données personnelles brutes restent présentes dans `raw`, `staging` et `curated` pour assurer la traçabilité ; ces zones doivent être restreintes aux rôles autorisés. La zone `consumption` omet les noms et emails des clients. La structure de colonnes complète est portée par les métadonnées Parquet ; les descriptions et la lignée d'exécution sont consultables dans PostgreSQL. Exemple :

```sql
SELECT dataset_name, source, ingestion_mode, primary_key
FROM lake_catalog.datasets
ORDER BY dataset_name;

SELECT dataset_name, status, row_count, source_ref, target_key, started_at, completed_at
FROM lake_catalog.ingestion_runs
ORDER BY started_at DESC;
```

## Démarrage et vérification

1. Créer ou compléter `.env` à partir de `.env.example` et remplacer les valeurs de démonstration, notamment les identifiants RustFS.
2. Arrêter RustFS Launcher s'il est actif afin de libérer les ports `9000` et `9001`.
3. Démarrer `docker compose up --build`. Compose démarre RustFS avec `Storage/datalake` monté en `/data`; le bucket `remarket-lake` est créé automatiquement. Le service ponctuel `postgres-schema` applique `Storage/postgres/market_postgres_schema.sql` après que PostgreSQL est sain, y compris sur un volume existant, avant le démarrage des services qui en dépendent. Cette application est idempotente et ne réinitialise pas le volume. `order-service` dépend du schéma PostgreSQL, pas de la disponibilité du worker analytique.
4. Créer/charger les données métier via l'application ou `Storage/data-generator/market_datagen.py`.
5. Suivre `docker compose logs -f data-lake`. Une exécution batch initiale doit être suivie de logs `Batch ...`; les commandes créées ensuite donnent `Streaming orders.events`.
6. Vérifier les objets dans le bucket `remarket-lake` via la console RustFS (`http://localhost:9001`) et le catalogue SQL dans la base `remarket`.

`Storage/datalake` est le répertoire de stockage interne de RustFS : il contiendra les fichiers gérés par le serveur, pas une arborescence directement navigable `raw/staging/curated/consumption`. Les zones sont des préfixes d'objets dans le bucket et se consultent via la console ou l'API S3. Ne modifiez pas manuellement le contenu de ce répertoire lorsque RustFS est en marche.

Si une ancienne instance Compose utilisait le volume Docker nommé `rustfs-data`, ce volume n'est pas copié dans `Storage/datalake` automatiquement. Il reste séparé et doit être migré via l'API S3 avant de supprimer l'ancien volume. Le contenu de `Storage/datalake` est ignoré par Git et reste persistant lors d'un `docker compose down`.

Les scripts PostgreSQL de `docker-entrypoint-initdb.d` ne sont joués que sur un volume neuf. Le service Compose `postgres-schema` applique donc aussi le schéma métier à chaque démarrage; les services applicatifs attendent sa réussite. Les clés par défaut du compose sont réservées au développement local : utiliser des secrets dédiés et restreindre le réseau/console pour tout déploiement partagé.
