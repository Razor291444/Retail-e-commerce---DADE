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
| Dashboard Traefik | http://localhost:18088 |
| Auth REST direct | http://localhost:18081 |
| Catalogue GraphQL direct | http://localhost:18082/graphql |

Les services exposent aussi `/health`. Par exemple :

```powershell
Invoke-RestMethod http://localhost:18081/health
Invoke-RestMethod http://localhost:18082/health
docker compose ps
```

## Datalake RustFS

RustFS et le worker `data-lake` sont lancés dans Docker Compose. Les fichiers
de données persistants de RustFS sont stockés sous `Storage/datalake` sur
l'hôte, monté dans le conteneur sur `/data`. Les ports hôtes de l'API S3 et de
la console sont configurables avec `RUSTFS_S3_PORT` (`19000` par défaut) et
`RUSTFS_CONSOLE_PORT` (`19001` par défaut).

L'API S3 est joignable depuis les conteneurs via `http://rustfs:9000` et depuis
l'hôte via `http://localhost:19000` par défaut. La console est disponible sur
`http://localhost:19001`. Le bucket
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

Les services Spring Boot 3 / Java 21 sont ajoutés en parallèle sous
`services/auth-service` et `services/payment-service`. Les applications FastAPI
existantes restent inchangées et continuent de servir les routes `/api/auth` et
`/api/payments`; les nouveaux services Java exposent `/v1/auth`,
`/.well-known/jwks.json` et `/v1/payments` via Traefik.

Les deux services partagent le conteneur PostgreSQL dédié `dbMarketplace` mais
se connectent avec les rôles distincts `auth_svc` et `payments_svc`, chacun
limité à son schéma. Ils publient les événements des tables outbox vers Kafka
(`auth-events` et `payments-events`). Pour Compose, générez des clés RSA
locales (non suivies par Git), copiez `.env.example` vers `.env`, puis lancez
`docker compose up --build` :

```powershell
New-Item -ItemType Directory -Force secrets\jwt | Out-Null
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets\jwt\private.pem
openssl pkey -in secrets\jwt\private.pem -pubout -out secrets\jwt\public.pem
```

Résultat attendu : les fichiers `secrets\jwt\private.pem` et
`secrets\jwt\public.pem` existent localement. Ne les ajoutez pas à Git. Le
profil `test` est le seul à générer des clés éphémères ; le Compose local utilise
le profil `dev`.

Vérifiez la configuration sans afficher les valeurs interpolées :

```powershell
docker compose config --quiet
```

La commande doit se terminer avec le code `0` et sans message d'erreur. Si elle
échoue, vérifiez que `.env` existe, que chaque variable requise dans le fichier
est renseignée et que les chemins de clés existent. Un avertissement
`variable is not set` signifie généralement que `.env` est incomplet : ajoutez
les noms manquants depuis `.env.example` sans écraser vos propres secrets.
Ne publiez pas la sortie de `docker compose config` : elle peut contenir des
secrets résolus.

## 4. Démarrer l'ensemble de la plateforme

Pour construire les images et démarrer tous les composants :

```powershell
docker compose up --build -d
```

Le premier build télécharge les images et dépendances, notamment le connecteur
Kafka de Spark ; il peut donc prendre plusieurs minutes. Consultez ensuite
l'état des services :

```powershell
docker compose ps -a
```

Attendez que PostgreSQL, Kafka, RabbitMQ, Java Auth/Paiement et `data-lake`
soient `healthy` lorsqu'un healthcheck est défini. Les tâches ponctuelles
`postgres-schema`, `java-postgres-init` et `kafka-init` peuvent être affichées
`Exited (0)` : c'est leur état normal après application des schémas ou création
des topics, pas un échec.

Pour suivre ou examiner les journaux :

```powershell
docker compose logs -f
docker compose logs --tail=100 postgres
docker compose logs --tail=100 kafka-init
docker compose logs --tail=100 data-lake
```

Arrêtez le suivi interactif avec `Ctrl+C` (cela ne stoppe pas les conteneurs).
Les erreurs de démarrage d'un service sont à rechercher dans ses propres logs,
puis dans ceux de ses dépendances.

### Interfaces locales

| Composant | Adresse | Résultat attendu |
|---|---|---|
| Application web React | [http://localhost:3000](http://localhost:3000) | La page ReMarket s'affiche. |
| API Gateway Traefik | [http://localhost](http://localhost) | Entrée des routes exposées par la gateway. |
| Dashboard Traefik | [http://localhost:18088](http://localhost:18088) | Routeurs et services Docker visibles. |
| Auth REST (FastAPI) | `http://localhost:18081` | API de santé et endpoints Auth historiques. |
| Catalogue GraphQL | `http://localhost:18082/v1/graphql` | Endpoint GraphQL direct du service. |
| GraphQL via gateway | `http://localhost/v1/graphql` | Même API derrière Traefik. |
| API d'alertes | `http://localhost/api/alerts` | Alertes actives avec type, source, horodatage et détails. |
| Inventory Swagger | [http://localhost:18083/docs](http://localhost:18083/docs) | Contrat interactif du service Inventory. |
| Orders Swagger | [http://localhost:18084/docs](http://localhost:18084/docs) | Contrat interactif du service Orders. |
| Payments Swagger | [http://localhost:18085/docs](http://localhost:18085/docs) | Contrat interactif du service Payments. |
| Console RustFS | [http://localhost:19001](http://localhost:19001) | Console RustFS ; port modifiable avec `RUSTFS_CONSOLE_PORT`. |
| API S3 RustFS | `http://localhost:19000` | Endpoint S3 pour les clients exécutés sur l'hôte. |
| Kafka UI | [http://localhost:18090](http://localhost:18090) | Cluster `market`, brokers et topics visibles. |
| RabbitMQ Management | [http://localhost:15672](http://localhost:15672) | Connexion avec les identifiants RabbitMQ de `.env`. |

Les services Java Auth/Paiement sont routés par Traefik sous `/v1/auth` et
`/v1/payments`; ils ne publient pas directement leurs ports hôtes.

Pour permettre aux commandes d'interroger le Catalogue et le Paiement,
`order-service` utilise le compte de service créé par Auth. Configurez
`AUTH_SEED_TEST_USERS=true`, `AUTH_SEED_SERVICE_EMAIL` et
`AUTH_SEED_SERVICE_PASSWORD` dans le fichier `.env` local (non commité), avec
un mot de passe fort, puis recréez les services Auth et Commandes. Le rôle
`service_account` est attribué au compte par le seed Auth. Ces identifiants
sont transmis uniquement à Auth/Commandes et ne doivent jamais être fournis au
mobile ni ajoutés aux logs. Les commandes appellent le Catalogue à
`/v1/graphql` et le service Java Paiement à `/v1/payments`.

Pour créer également un compte de test logistique, utilisez
`AUTH_SEED_LOGISTICS_EMAIL` et `AUTH_SEED_LOGISTICS_PASSWORD` avec
`AUTH_SEED_TEST_USERS=true`. Le dépôt n'utilise pas de variable
`PUBLIC_TEST_LOGISTICS_PASSWORD`.

Le simulateur « accepté/refusé » est strictement désactivé par défaut.
L'activation de test nécessite `PAYMENT_SIMULATION_ENABLED=true` dans
l'environnement Compose et `EXPO_PUBLIC_PAYMENT_SIMULATION_ENABLED=true` dans
`mobile/.env`. Les deux drapeaux sont réservés au développement/test et ne
doivent pas être activés en production. Aucune donnée de carte n'est utilisée.

## 5. Contrôler la santé et les schémas

Les contrôles suivants doivent retourner une réponse HTTP sans erreur :

```powershell
Invoke-RestMethod http://localhost:18081/health
Invoke-RestMethod http://localhost:18083/health
Invoke-RestMethod http://localhost:18084/health
Invoke-RestMethod http://localhost:18085/health
Invoke-RestMethod http://localhost:18082/actuator/health
```

Pour vérifier PostgreSQL, les quatre schémas opérationnels et les tables
principales :

```powershell
docker compose exec -T postgres psql -U remarket -d remarket -c "\dn"
docker compose exec -T postgres psql -U remarket -d remarket -c "\dt orders.*"
docker compose exec -T postgres psql -U remarket -d remarket -c "\dt inventory.*"
```

Résultat attendu : les schémas `orders`, `payments`, `inventory` et `auth`
existent ; les tables métier sont listées. Les services Java utilisent une
seconde base `dbMarketplace`, initialisée avec des rôles Auth et Paiement
distincts.

Pour vérifier les topics Kafka après la réussite de `kafka-init` :

```powershell
docker compose exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:9092 --list
```

Les topics attendus incluent `orders-events`, `inventory-events`,
`payments-events`, `catalog-events`, `auth-events` et `clickstream-events`.

## 6. Démontrer une commande et le Saga RabbitMQ

Le scénario ci-dessous crée un client, un entrepôt et un emplacement de stock,
puis passe une commande. Les montants sont en centimes. Réutilisez un email et
un nom d'entrepôt uniques si vous refaites la démonstration.

### 6.1 Créer les données de démonstration

```powershell
docker compose exec -T postgres psql -U remarket -d remarket -c "INSERT INTO orders.customers(name,email) VALUES ('Demo README','demo-readme@example.test') ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name RETURNING id;"
docker compose exec -T postgres psql -U remarket -d remarket -c "INSERT INTO inventory.warehouse(name,city,capacity_units) VALUES ('Demo README warehouse','Demo',1000) ON CONFLICT (name) DO UPDATE SET city=EXCLUDED.city,capacity_units=EXCLUDED.capacity_units RETURNING id;"
```

Notez les deux identifiants retournés. Créez ensuite un stock de 10 unités pour
le produit de démonstration `42` via Swagger Inventory (`POST /api/inventory`)
ou par SQL en renseignant `$warehouseId` :

```powershell
$warehouseId = 1 # Remplacer par l'identifiant retourné par la commande précédente.
docker compose exec -T postgres psql -U remarket -d remarket -c "INSERT INTO inventory.stock(product_id,warehouse_id,quantity,reorder_threshold) VALUES (42,$warehouseId,10,2) ON CONFLICT (product_id,warehouse_id) DO UPDATE SET quantity=10,reserved_quantity=0,reorder_threshold=2;"
```

Réponse attendue : l'insertion crée la ligne ou la met à jour ; vérifiez-la
avec `GET /api/inventory/42` dans Swagger Inventory. Une quantité disponible
positive doit être affichée.

### 6.2 Créer et suivre une commande

Renseignez `$customerId` avec l'identifiant du client créé, puis exécutez :

```powershell
$customerId = 1 # Remplacer par l'identifiant retourné par la commande SQL.
$body = @{
    customer_id = $customerId
    items = @(@{
        product_id = 42
        product_name = "Produit de demonstration"
        quantity = 2
        unit_price_cents = 499
    })
} | ConvertTo-Json -Depth 5

$order = Invoke-RestMethod `
    -Method Post `
    -Uri http://localhost:18084/api/orders `
    -Headers @{ "Idempotency-Key" = "demo-readme-001" } `
    -ContentType "application/json" `
    -Body $body

$order | ConvertTo-Json -Depth 5
```

Résultat attendu : HTTP `202 Accepted`, une commande en état `PENDING` et un
identifiant / `status_url`. L'identifiant exact dépend de la base locale.
Vérifiez le statut avec Swagger Orders (`GET /api/orders/{order_id}`) jusqu'à
un état terminal :

- `PAID` si le stock est réservé et le simulateur de paiement réussit ;
- `CANCELLED` si le stock disponible est insuffisant ;
- `PAYMENT_FAILED` si le traitement de paiement échoue.

Le paiement local est un simulateur ; aucun moyen de paiement réel n'est
débité. Consultez `GET /api/payments/{order_id}` dans Swagger Payments. Les
logs `order-service`, `inventory-service`, `payment-service` et `rabbitmq`
permettent de suivre le saga. Une requête répétée avec la même clé et le même
payload rejoue le résultat ; la même clé avec un payload différent doit
retourner `409 Conflict`.

Pour tester le contrat GraphQL du catalogue, envoyez une requête de lecture :

```powershell
$graphql = @{ query = "{ products(limit: 5, offset: 0) { items { productId name priceCents } totalCount } }" } |
    ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri http://localhost:18082/v1/graphql `
    -ContentType "application/json" -Body $graphql
```

Résultat attendu : un objet `data.products` contenant `items` et `totalCount`.
Il peut être vide tant que MongoDB n'a pas reçu de produits. Le schéma décrit
les rôles JWT attendus ; avant d'utiliser cette API dans un environnement
partagé, vérifiez que l'authentification et l'autorisation sont effectivement
appliquées par le service, et pas seulement documentées dans le schéma.

Les contrats sont disponibles dans [openapi.yaml](openapi.yaml), le schéma des
événements dans [contracts/events/README.md](contracts/events/README.md) et les
exemples détaillés du saga dans
[docs/architecture/microservices-saga.md](docs/architecture/microservices-saga.md).

## 7. Vérifier le Data Lake RustFS

RustFS stocke les objets dans `Storage/datalake` et expose l'API S3 sur le port
9000 ainsi que la console sur le port configuré par `RUSTFS_CONSOLE_PORT`
(`19001` par défaut). Ce dossier sur l'hôte est le
stockage interne du serveur : ne modifiez pas ses fichiers directement lorsque
RustFS fonctionne. Les zones sont des préfixes d'objets dans le bucket
`remarket-lake`, et non quatre dossiers à parcourir dans l'explorateur Windows.

Le worker lance un premier snapshot batch au démarrage puis répète les snapshots
selon `BATCH_INTERVAL_SECONDS` (900 secondes par défaut). Il lit les tables
PostgreSQL et la collection MongoDB `catalog`. Les événements de création de
commande sont copiés via `orders.lake_outbox` à intervalles de
`STREAM_POLL_SECONDS` (2 secondes par défaut).

Contrôlez d'abord la santé et les logs :

```powershell
docker compose ps data-lake rustfs
docker compose logs --tail=100 data-lake
```

Résultat attendu : message `Datalake prêt`, suivi de lignes `Batch ...` pour
les datasets et, après une commande, `Streaming orders.events`. Les tables du
catalogue se vérifient ainsi :

```powershell
docker compose exec -T postgres psql -U remarket -d remarket -c "SELECT dataset_name, ingestion_mode, primary_key FROM lake_catalog.datasets ORDER BY dataset_name;"
docker compose exec -T postgres psql -U remarket -d remarket -c "SELECT dataset_name, status, row_count, target_key, started_at FROM lake_catalog.ingestion_runs ORDER BY started_at DESC LIMIT 20;"
docker compose exec -T postgres psql -U remarket -d remarket -c "SELECT checkpoint_name, checkpoint_value, updated_at FROM lake_catalog.checkpoints;"
```

Résultat attendu : registre des datasets, runs `SUCCEEDED` et checkpoint
`orders.lake_outbox`. Une table source vide peut avoir un `row_count` égal à
zéro ; créez d'abord des données avec le scénario de commande, puis redémarrez
le worker pour provoquer un nouveau snapshot immédiat :

```powershell
docker compose restart data-lake
docker compose logs -f data-lake
```

Dans la console RustFS, ouvrez le bucket `remarket-lake`. Les clés de fichiers
doivent commencer par une zone, un dataset et `ingest_date=...`, par exemple
`curated/orders/orders/ingest_date=...`. Il est normal que `Storage/datalake`
ne montre pas directement une arborescence `raw/staging/curated/consumption`.

### Problèmes fréquents du Data Lake

- `data-lake` redémarre ou passe `unhealthy` : regardez ses logs et vérifiez que
  PostgreSQL a fini `postgres-schema`, que MongoDB est démarré, et que RustFS
  répond. Le worker peut redémarrer pendant que MongoDB finit son initialisation.
- Erreur S3 ou bucket inaccessible : comparez `RUSTFS_ACCESS_KEY`,
  `RUSTFS_SECRET_KEY` et `S3_BUCKET` dans `.env` avec les variables du service ;
  depuis un conteneur, l'adresse correcte est `http://rustfs:9000`.
- Port S3/console occupé : changez `RUSTFS_S3_PORT` ou
  `RUSTFS_CONSOLE_PORT` dans `.env`, puis recréez RustFS avec Compose.
- Aucune sortie dans la console : vérifiez `lake_catalog.ingestion_runs` et les
  journaux du worker. Les objets S3 ne se matérialisent que lorsqu'un dataset
  contient des lignes.

Pour le schéma des zones, le catalogue, les règles de qualité et les limites,
voir [docs/architecture/data-lake.md](docs/architecture/data-lake.md).

## 8. Démontrer le streaming Kafka + Spark

`spark-streaming` lit le topic `orders-events`, applique le contrat
[contracts/events/README.md](contracts/events/README.md), utilise des fenêtres
d'une minute et un watermark de deux minutes, puis écrit dans PostgreSQL.
Il consomme aussi les topics Commandes, Stock, Paiement et Clickstream pour
produire des alertes métier dans `analytics.alerts`. Les événements Commandes et
Stock des services Python sont écrits dans leurs outboxes Kafka dans la même
transaction que le changement métier. Paiement Java publie sur
`payments-events`; le Clickstream mobile passe par l'API Alerts. Le générateur
est optionnel et se lance avec le profil `tools`.

### 8.1 Émettre des événements

```powershell
docker compose --profile tools run --rm event-generator --mode normal --count 10 --interval 0.1
```

Le générateur affiche `Mode normal terminé` et un bilan JSON du nombre attendu
de commandes créées/confirmées/en échec et du revenu. Les proportions exactes
sont aléatoires ; comparez les agrégats aux nombres affichés, pas à une valeur
fixe. Spark peut prendre quelques secondes pour traiter le lot.

Lisez les sorties :

```powershell
docker compose logs --tail=100 spark-streaming
docker compose exec -T postgres psql -U remarket -d remarket -c "SELECT window_start, orders_created, orders_confirmed, orders_failed, revenue_cents FROM analytics.sales_per_minute ORDER BY window_start DESC LIMIT 10;"
docker compose exec -T postgres psql -U remarket -d remarket -c "SELECT topic, kafka_partition, kafka_offset, reason FROM analytics.quarantine_events ORDER BY received_at DESC LIMIT 10;"
```

Résultat attendu : au moins une fenêtre avec les compteurs d'événements
valides ; les montants confirmés sont en centimes. La table de quarantaine est
vide pour le mode `normal`.

### 8.2 Essais de robustesse et reprise

Exécutez les variantes suivantes :

```powershell
docker compose --profile tools run --rm event-generator --mode duplicates --count 5
docker compose --profile tools run --rm event-generator --mode invalid --count 8
docker compose --profile tools run --rm event-generator --mode late --count 5
```

- `duplicates` : les messages identiques partent deux fois ; les compteurs
  métier ne doivent pas compter deux fois le même `event_id`.
- `invalid` : les événements mal formés doivent apparaître dans
  `analytics.quarantine_events`, avec une raison.
- `late` : les événements ont cinq minutes de retard. Envoyez d'abord des
  événements `normal` pour faire avancer le watermark ; les événements au-delà
  des deux minutes ne doivent pas augmenter les agrégats temps réel.

Pour vérifier le redémarrage avec checkpoint, émettez quelques événements,
arrêtez puis redémarrez uniquement Spark :

```powershell
docker compose stop spark-streaming
docker compose start spark-streaming
docker compose logs -f spark-streaming
```

Le service doit revenir à l'état `running` et reprendre depuis le volume
`spark-checkpoints`. Les logs `[suivi]` donnent notamment le lag, le watermark
et le nombre de lignes écartées par le watermark. N'effacez pas le volume de
checkpoint si vous souhaitez tester une reprise.

Si Kafka ne publie pas les messages, vérifiez que les trois brokers et
`kafka-init` sont prêts, que le topic `orders-events` existe, et consultez
[http://localhost:18090](http://localhost:18090). Dans un conteneur, l'adresse
Kafka est `kafka:9092,kafka-2:9092,kafka-3:9092`; depuis Windows, le générateur
conteneurisé utilise cette adresse interne.

### 8.3 Tester les alertes et leur affichage

Le service d'alertes conserve les événements et les alertes dans PostgreSQL.
Les seuils sont réglables dans `.env` avec `ALERT_ORDER_SPIKE_COUNT`,
`ALERT_CART_ABANDON_MINUTES` et `ALERT_WATERMARK_DELAY`. Le seuil de stock
provient de chaque événement Stock (`available_quantity` et
`reorder_threshold`), pas d'une constante du processeur.

Envoyez des événements contrôlés :

```powershell
docker compose --profile tools run --rm event-generator --mode stock-low
docker compose --profile tools run --rm event-generator --mode stock-healthy
docker compose --profile tools run --rm event-generator --mode stock-low-duplicate
docker compose --profile tools run --rm event-generator --mode payment-failed
docker compose --profile tools run --rm event-generator --mode order-spike --count 9 --interval 0.01
docker compose --profile tools run --rm event-generator --mode order-spike --count 10 --interval 0.01
```

Le mode `stock-low` doit créer une alerte `stock_nearout`; `stock-healthy` ne
doit pas en créer. `stock-low-duplicate` envoie deux fois le même `event_id` et
ne doit créer qu'une alerte. `payment-failed` produit `payment_failed`.
`order-spike` crée une alerte dès que le nombre d'événements atteint
`ALERT_ORDER_SPIKE_COUNT`; le lot de 9 ne déclenche rien si le seuil est 10.
Les alertes de panier proviennent uniquement des actions réelles dans l'application
mobile (`CART_ADD`, puis éventuellement `CHECKOUT_STARTED`) avec son identifiant de
session persistant. Pour observer un abandon, ajoutez un article sans démarrer le
paiement et attendez le délai configuré. Pour vérifier l'absence d'alerte sous le seuil de commandes,
exécutez le lot de 9 en premier et consultez `/api/alerts` avant d'envoyer le
lot de 10; les deux essais sont ainsi observables séparément.

Vérifiez les alertes côté API et base :

```powershell
Invoke-RestMethod "http://localhost/api/alerts?active_only=true&limit=50"
docker compose exec -T postgres psql -U remarket -d remarket -c "SELECT alert_type,severity,source,occurred_at,details FROM analytics.alerts ORDER BY occurred_at DESC LIMIT 20;"
```

La réponse contient `items`, `total`, puis pour chaque alerte le type, la
sévérité, le message, la source, `occurred_at` et les détails métier. Le
dashboard est visible sur [http://localhost:3000](http://localhost:3000), bloc
« Alertes en temps réel » (rafraîchi toutes les 15 secondes). Après connexion,
l'application mobile affiche également l'onglet « Alertes ». `CART_ADD` et
`CHECKOUT_STARTED` portent le même identifiant de session pour éviter les
fausses alertes d'abandon.

Pour tester le watermark, envoyez d'abord des événements récents (par exemple
`order-spike`), puis `--mode late`. Les événements de cinq minutes de retard
doivent être écartés par le watermark de deux minutes. Pour tester la reprise,
relevez le nombre d'alertes, arrêtez et redémarrez Spark avec les commandes de
la section précédente, puis vérifiez que le service reprend et que les alertes
déjà persistées ne sont pas dupliquées :

```powershell
docker compose stop spark-streaming
docker compose start spark-streaming
docker compose logs --tail=100 spark-streaming
docker compose exec -T postgres psql -U remarket -d remarket -c "SELECT dedupe_key,count(*) FROM analytics.alerts GROUP BY dedupe_key HAVING count(*) > 1;"
```

La dernière requête ne doit retourner aucune ligne. Ne supprimez pas le volume
`spark-checkpoints` pendant un test de reprise.

## 9. Auth Java, frontend et application mobile

### Auth Java et clé JWKS

Le service Java Auth attend la clé RSA préparée à l'étape 3. Son endpoint JWKS
est routé par Traefik :

```powershell
Invoke-RestMethod http://localhost/.well-known/jwks.json
```

Résultat attendu : un JSON de clés publiques contenant une clé RSA. Une
connexion est disponible à `POST http://localhost/v1/auth/login`. Elle utilise
les identifiants de démonstration configurés par
`AUTH_SEED_SERVICE_EMAIL` / `AUTH_SEED_SERVICE_PASSWORD` dans `.env` ; les
identifiants de l'administrateur proviennent de
`AUTH_SEED_ADMIN_EMAIL` / `AUTH_SEED_ADMIN_PASSWORD`. Remplacez les exemples
par des valeurs locales non partagées. Le flux OTP exige en plus un fournisseur
configuré via `OTP_DELIVERY_URL`.

Le service `gateway-authz` doit aussi être démarré : il fournit à Traefik les
middlewares de corrélation, de limitation de débit et de vérification des JWT.
Si vous démarrez seulement Auth et Traefik, les routeurs concernés restent
désactivés et renvoient `404`. `docker compose up --build -d` démarre ce service
avec le reste de la plateforme.

Si un service Java reste `unhealthy`, inspectez `docker compose logs
java-auth-service` ou `docker compose logs java-payment-service`, l'état des
clés montées dans `secrets\jwt` et la disponibilité de `java-postgres` /
Kafka. Les services utilisent des comptes PostgreSQL propres à leurs schémas.

### Frontend web

Le frontend est servi par le conteneur NGINX sur le port 3000. Le contrôle
attendu est le chargement de la page et la réponse du service `frontend` :

```powershell
docker compose ps frontend
docker compose logs --tail=100 frontend
```

Pour un build local, depuis `Frontend_web` :

```powershell
npm ci
npm run build
```

Pour le serveur Vite de développement, les routes `/api`, `/graphql` et `/v1`
sont proxyfiées vers Traefik sur `http://127.0.0.1:80` par défaut. Si Traefik
est publié sur un autre port, définissez `VITE_API_PROXY_TARGET` dans
`Frontend_web/.env.local`, puis redémarrez Vite. La connexion Java est routée
par `/v1/auth/login`; une erreur proxy `ECONNREFUSED` signifie que la gateway
n'est pas joignable, pas que les identifiants sont invalides.

Résultat attendu : la commande de build se termine sans erreur et crée le
bundle de production dans `dist`.

### Application mobile (optionnelle, hors Compose)

L'application Expo située dans `mobile` n'est pas démarrée par
`docker compose up`. Pour la lancer séparément :

```powershell
Set-Location mobile
npm install
npm start
```

Scannez le QR code avec Expo Go ou choisissez un simulateur dans le terminal.
L'adresse d'API configurée par l'application doit être joignable depuis
l'appareil (sur un téléphone, `localhost` désigne le téléphone, pas le PC).
Traefik expose l'API sur le port `80` : utilisez l'IP LAN du PC avec
`http://<IP-DU-PC>` sur un téléphone, ou `http://10.0.2.2` dans l'émulateur
Android. Redémarrez Expo avec `npx expo start --clear` après modification de
`mobile/.env`.
Les tests et le contrôle TypeScript sont `npm test -- --watchAll=false` et
`npm run typecheck`.

## 10. Vérifier l'observabilité

Prometheus, Grafana, Tempo et le collecteur OpenTelemetry démarrent avec le
même `docker compose up --build -d` que le reste de la plateforme. Consultez
leur état :

```powershell
docker compose ps prometheus grafana tempo otel-collector spark-streaming data-lake
```

Résultats attendus : les quatre services d'observabilité et les deux pipelines
sont `running`. Ouvrez ensuite :

| Outil | Adresse | Contrôle |
|---|---|---|
| Grafana | http://localhost:3001 | Connexion avec `GRAFANA_ADMIN_USER` et `GRAFANA_ADMIN_PASSWORD` du `.env` ; dossier **ReMarket**, dashboard **ReMarket - Observability**. |
| Prometheus | http://localhost:9090 | **Status → Targets** : les APIs, les services Java, Spark et Data Lake doivent être `UP`. **Alerts** montre les règles actives. |
| Tempo | via Grafana → **Explore** → datasource **Tempo** | Rechercher les traces par `service.name` (`order-service`, `java-auth-service`, etc.). |
| Kafka lag Spark | http://localhost:9100/metrics | Contient `remarket_stream_kafka_lag_messages` après les premiers micro-batches. |
| Métriques Data Lake | http://localhost:9101/metrics | Contient `remarket_datalake_outbox_pending_events` et les compteurs d'ingestion. |

Générez du trafic pour remplir les métriques et traces, puis relisez le
dashboard :

```powershell
Invoke-WebRequest http://localhost:18084/docs
Invoke-WebRequest http://localhost:18083/docs
Invoke-WebRequest http://localhost:18086/docs
Invoke-RestMethod http://localhost:9090/api/v1/targets
```

Les appels aux docs produisent des métriques HTTP et des traces échantillonnées.
Pour voir toutes les traces pendant une démonstration, mettez
`OTEL_TRACES_SAMPLER_ARG=1` dans `.env`, puis recréez les services Python et
Java (`docker compose up -d --force-recreate auth-service order-service
inventory-service payment-service alerts-service java-auth-service
java-payment-service`). Les logs applicatifs sont des objets JSON sur stdout :

```powershell
docker compose logs --tail=100 order-service
docker compose logs --tail=100 spark-streaming
docker compose logs --tail=100 data-lake
```

Les traces HTTP des APIs Java/Python, les callbacks de lots Spark et les cycles
d'ingestion Data Lake sont exportés via OTLP ; les identifiants `traceId`/`spanId`
sont présents dans les logs Java et `trace_id`/`span_id` dans les logs JSON
Python. Le dashboard suit débit, erreurs, p95, lag Kafka,
durée des triggers Spark, reprise depuis checkpoint et backlog Data Lake.

| Règle | Seuil de démonstration |
|---|---|
| `ObservabilityTargetDown` | cible Prometheus absente pendant 2 minutes |
| `ApiServerErrorRateHigh` / `SpringApiServerErrorRateHigh` | plus de 5 % de réponses HTTP 5xx pendant 5 minutes |
| `ApiP95LatencyHigh` / `SpringApiP95LatencyHigh` | latence p95 au-dessus de 1 seconde pendant 5 minutes |
| `KafkaConsumerLagHigh` | plus de 1 000 offsets en retard pendant 5 minutes |
| `SparkStreamingBatchStalled` | aucun micro-batch terminé depuis plus de 2 minutes |
| `SparkProcessRestarted` / `DataLakeWorkerRestarted` | redémarrage détecté sur les 10 dernières minutes |
| `DataLakeOutboxBacklogHigh` | plus de 1 000 événements en attente pendant 10 minutes |

Pour vérifier une reprise Spark, suivez le scénario de checkpoint de la
section 8, puis consultez le panneau **Spark checkpoint recovery observed**.
Un `1` indique qu'au démarrage courant le premier batch observé a un identifiant
non nul (reprise d'un checkpoint antérieur) ; un premier démarrage sans
checkpoint affiche `0`.

### Dépannage observabilité

- **Cible `DOWN`** : `docker compose ps` puis
  `docker compose logs --tail=200 <service>` ; vérifiez les noms DNS Compose,
  le port interne et `/metrics` ou `/actuator/prometheus`.
- **Aucune métrique sur le dashboard** : générez des requêtes et des événements,
  attendez 1 à 2 intervalles de scrape (15 secondes), puis vérifiez l'endpoint
  dans Prometheus **Status → Targets**. Les compteurs de streaming n'apparaissent
  qu'après le premier batch.
- **Pas de traces dans Tempo** : vérifiez `otel-collector` et `tempo`, l'URL
  OTLP `4317` (gRPC Python) / `4318` (HTTP Java) et le taux
  `OTEL_TRACES_SAMPLER_ARG`. Les échecs d'export sont visibles dans leurs logs.
- **Grafana n'affiche pas de dashboard** : consultez les logs Grafana, vérifiez
  que le volume de provisioning est monté et sélectionnez le dossier **ReMarket**.
- **Port déjà occupé** : les ports d'observabilité sont `3001`, `3200`, `4317`,
  `4318`, `9090`, `9100` et `9101`. Modifiez uniquement le mapping hôte dans
  Compose si nécessaire ; conservez les ports internes des conteneurs.

## 11. Tests et validation du dépôt

### Validation Compose

Depuis la racine, avec `.env` préparé :

```powershell
docker compose config --quiet
docker compose build --parallel
```

Résultat attendu : configuration valide et build sans erreur. Si une image
échoue, relancez son build individuellement (`docker compose build
<service>`) puis lisez les logs de build avant de relancer toute la stack.

### Tests Python, frontend et Java

La CI du dépôt est définie dans [.github/workflows/ci.yml](.github/workflows/ci.yml).
Elle lance Ruff, les tests du pipeline Data Lake, le build web, les tests du
service Catalogue Java, puis valide Compose et construit les images.

```powershell
python -m pip install ruff==0.17.6
ruff check --select E4,E7,E9,F --ignore E701 --extend-per-file-ignores "Storage/data-generator/market_datagen.py:F401" --extend-per-file-ignores "Streaming/spark-streaming/sales_stream.py:E731" Plateforme_API Storage/data-generator infrastructure/data-lake Streaming/spark-streaming/sales_stream.py Streaming/spark-streaming/alert_processor.py Streaming/spark-streaming/alert_rules.py Streaming/spark-streaming/stream_metrics.py
python -m unittest discover -s infrastructure/data-lake -p "test_*.py" -v
python Streaming/spark-streaming/test_alert_rules.py
python Streaming/spark-streaming/test_alert_processor.py
python Plateforme_API/alerts-service/test_alert_api.py
python -m unittest Plateforme_API.common.test_observability -v

Push-Location Frontend_web
npm ci
npm run build
Pop-Location

Push-Location mobile
npm run typecheck
Pop-Location

Push-Location Plateforme_API\catalog-service
.\mvnw.cmd -B test
Pop-Location
```

Les tests unitaires complémentaires des services Python peuvent être lancés
depuis la racine avec leurs dépendances installées (`requirements.txt` du
service concerné) :

```powershell
py -3.13 -m venv .venv

Push-Location Plateforme_API\order-service
..\..\.venv\Scripts\python.exe -m pip install -r requirements.txt
..\..\.venv\Scripts\python.exe test_order_service.py
Pop-Location

Push-Location Plateforme_API\inventory-service
..\..\.venv\Scripts\python.exe -m pip install -r requirements.txt
..\..\.venv\Scripts\python.exe test_inventory_service.py
Pop-Location

Push-Location Plateforme_API\payment-service
..\..\.venv\Scripts\python.exe -m pip install -r requirements.txt
..\..\.venv\Scripts\python.exe test_payment_service.py
Pop-Location
```

Ils vérifient notamment l'idempotence de commande/paiement, la réservation du
stock et les conflits de clé. Les tests Java Auth/Paiement et les tests mobile
ne font pas partie des étapes de la CI actuelle. Pour les exécuter localement,
installez Java 25 et Maven, puis lancez `mvn -B test` dans chacun des dossiers
`services\auth-service` et `services\payment-service`. Pour l'application
mobile, lancez `npm test -- --watchAll=false` depuis `mobile`.

## 12. Arrêt, redémarrage et dépannage

Arrêter les conteneurs en gardant les données et checkpoints :

```powershell
docker compose down
```

Relancer ultérieurement :

```powershell
docker compose up -d
```

Les volumes nommés PostgreSQL, MongoDB, Kafka et Spark ainsi que
`Storage/datalake` persistent après `docker compose down`. Ne lancez pas
`docker compose down -v` si vous voulez conserver les données.

| Symptôme | Vérifications / action |
|---|---|
| `docker compose` ne répond pas | Démarrer Docker Desktop, attendre le moteur Linux, puis vérifier `docker version`. |
| Variable manquante / erreur d'interpolation | Vérifier le fichier `.env` à la racine et les variables demandées dans `.env.example`. `docker compose config --quiet` doit réussir. |
| Port déjà utilisé (`5432`, `27017`, `5672`, `8081`-`8090`, `3001`, `3200`, `4317`-`4318`, `9090`-`9101`, `19000`-`19001`) | Identifier et arrêter uniquement l'application qui utilise le port, ou modifier le mapping concerné dans Compose via `RUSTFS_S3_PORT` et `RUSTFS_CONSOLE_PORT`. |
| Un service est `unhealthy` ou redémarre | `docker compose ps -a`, puis `docker compose logs --tail=200 <service>` et logs de ses dépendances. Vérifier que les tâches `*-init` ont fini en code 0. |
| API renvoie `502 Bad Gateway` | Vérifier que le service cible est `running`, ses logs et ses labels/routeurs dans le dashboard Traefik. Tester également l'URL directe si un port hôte est publié. |
| `orders` ne passe pas à `PAID` | Vérifier stock disponible, RabbitMQ, puis logs de `order-service`, `inventory-service` et `payment-service`. Une commande sans stock peut finir `CANCELLED`. |
| Catalogue GraphQL vide | Vérifier MongoDB, la collection `catalog` et `totalCount`. Une base neuve ne contient pas forcément de produit. |
| `data-lake` échoue au démarrage | Vérifier `postgres-schema`, MongoDB, RustFS, identifiants S3, ports et logs du worker. |
| Pas de lignes d'analytics | Vérifier `spark-streaming`, l'existence du topic, envoyer des événements via `event-generator`, puis laisser passer un micro-batch. |
| Spark ne reprend pas au dernier offset | Vérifier que le volume `spark-checkpoints` est toujours présent ; ne pas le supprimer lors du test de redémarrage. Vérifier le panneau Grafana de reprise et les logs JSON. |
| Le build échoue sur téléchargement Maven/npm ou connecteur Spark | Vérifier l'accès réseau au registre correspondant, relancer le build du service fautif et conserver les logs complets. |
| Dashboard vide ou cible Prometheus indisponible | Voir la section 10 : vérifier les targets, le scrape path et les logs Prometheus/du service cible. |
| Grafana refuse la connexion | Vérifier les identifiants `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` dans `.env`, puis recréer uniquement le service Grafana si les variables ont changé. |
| Traces absentes | Vérifier le collecteur OTLP, Tempo, les ports gRPC/HTTP et la configuration de sampling de la section 10. |

Pour repartir d'une base locale vide, sauvegardez d'abord les données à
conserver. La suppression de volumes est destructive ; ne l'utilisez pas comme
première réponse à un problème de démarrage.

## 13. Références techniques

- Schéma PostgreSQL principal : [Storage/postgres/market_postgres_schema.sql](Storage/postgres/market_postgres_schema.sql)
- Initialisation PostgreSQL Java : [Storage/postgres/java_services_init.sql](Storage/postgres/java_services_init.sql)
- Initialisation MongoDB : [Storage/mongodb/mongo_init.js](Storage/mongodb/mongo_init.js)
- Contrat OpenAPI : [openapi.yaml](openapi.yaml)
- Contrat des événements Kafka : [contracts/events/README.md](contracts/events/README.md)
- Architecture globale : [docs/architecture/architecture-overview.md](docs/architecture/architecture-overview.md)
- Architecture Data Lake : [docs/architecture/data-lake.md](docs/architecture/data-lake.md)
- API REST et Saga : [docs/architecture/microservices-saga.md](docs/architecture/microservices-saga.md)
