# APIs Order, Inventory et Payment

## Choix de communication

`order-service` orchestre la création d'une commande par appels HTTP synchrones
vers Catalogue, Inventory et Payment. Chaque service reste propriétaire de son
schéma; les événements Kafka servent aux flux asynchrones d'intégration et
d'analytique, pas à l'orchestration de cette commande.

```mermaid
sequenceDiagram
    participant Client
    participant Orders
    participant Catalog
    participant Inventory
    participant Payments
    participant Kafka
    Client->>Orders: POST /api/orders (JWT, Idempotency-Key)
    Orders->>Catalog: Lire produit et prix (GraphQL/HTTP)
    Orders->>Inventory: Réserver le stock (HTTP)
    Orders->>Payments: Créer le paiement (HTTP)
    Orders->>Inventory: Confirmer ou libérer la réservation (HTTP)
    Orders-->>Client: 201 + état final
    Inventory->>Kafka: stock_updated (outbox)
    Payments->>Kafka: événements de paiement (outbox)
```

Les modifications de stock et leur événement `stock_updated` sont enregistrés
dans la même transaction, puis publiés par le relay Kafka. Les services Java
Auth et Payment publient également leurs événements depuis leurs outbox Kafka.
Les créations de commandes alimentent séparément l'outbox consommée par le
Data Lake. Les services ne lisent ni ne joignent les tables d'un autre domaine.

Une réservation insuffisante déclenche la compensation des réservations déjà
effectuées et marque la commande `CANCELLED`. Un paiement refusé libère le stock
et marque la commande `PAYMENT_FAILED`. En cas de succès, Inventory confirme la
réservation et la commande passe à `PAID`. Si une dépendance est indisponible
après une opération dont le résultat est incertain, réessayer avec la même clé
d'idempotence.

La confirmation et la libération sont des opérations HTTP idempotentes au
niveau de la commande (`POST /api/inventory/confirm` et
`POST /api/inventory/release`). Confirmer consomme les unités réservées; libérer
les rend disponibles sans diminuer la quantité physique. Une nouvelle tentative
après un paiement réussi ne consomme donc pas le stock une seconde fois.

## Tester dans Swagger UI

Après `docker compose up --remove-orphans --build`, les interfaces Swagger
directes sont :

| Service | Swagger UI |
|---|---|
| Inventory | http://localhost:18083/docs |
| Orders | http://localhost:18084/docs |
| Payments FastAPI historique | http://localhost:18085/docs |

Le flux de commande utilise le service Java Payment via `/v1/payments` derrière
Traefik; il n'utilise pas l'API FastAPI historique.

1. Obtenir un jeton Bearer d'un utilisateur `customer` via Auth. Créer ensuite
   un entrepôt de test depuis PowerShell (ou utiliser un entrepôt existant) et
   noter l'ID retourné :

   ```powershell
   docker compose exec -T postgres psql -U remarket -d remarket -c "INSERT INTO inventory.warehouse(name,city,capacity_units) VALUES ('Swagger test warehouse','Test city',1000) ON CONFLICT (name) DO UPDATE SET city=EXCLUDED.city,capacity_units=EXCLUDED.capacity_units RETURNING id;"
   ```

   Les routes de santé sont disponibles sur `/health`.
2. Dans Swagger Inventory, exécuter `POST /api/inventory` avec le `warehouse_id`
   retourné (remplacez `1` dans l'exemple) et un identifiant produit de test :

   ```json
   {
     "product_id": 42,
     "warehouse_id": 1,
     "quantity": 10,
     "reorder_threshold": 2
   }
   ```

   Cette route crée l'emplacement; une répétition retourne `409`. Utiliser
   `PUT /api/inventory/{product_id}/warehouses/{warehouse_id}` pour le
   remplacer ou `PATCH` pour ne changer qu'un champ.
3. Dans Swagger Orders, cliquer sur **Authorize** et fournir le jeton Bearer.
   Ouvrir `POST /api/orders`, fournir un nouvel UUID dans `Idempotency-Key`,
   puis envoyer une commande avec le même `product_id` :

   ```json
   {
     "items": [
       {
         "product_id": 42,
         "quantity": 2
       }
     ]
   }
   ```

4. La réponse `201` contient la commande après l'orchestration HTTP. Un succès
   de paiement produit `PAID`; une quantité indisponible marque la commande
   `CANCELLED` et renvoie `409`.
5. Vérifier l'état final avec `GET /api/orders/{order_id}`. Le paiement local
   est un simulateur; aucun moyen de paiement réel n'est débité. Les événements
   Java Payment sont visibles dans le topic Kafka `payments-events`.
6. La route `PATCH /api/orders/{order_id}` permet d'annuler une commande encore
   `PENDING`. L'orchestration étant synchrone et généralement rapide, cet état
   peut être bref.

Les clés d'idempotence sont à renouveler pour chaque nouvelle opération.
Réutiliser une clé d'une opération réussie rejoue son résultat; réutiliser la
même clé avec un autre payload renvoie `409`. L'API OpenAPI partagée est
disponible dans [openapi.yaml](../../openapi.yaml); les pages `/docs` sont
générées par chaque service.
