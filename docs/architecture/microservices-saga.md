# APIs Order, Inventory et Payment

## Choix de communication

Les appels HTTP restent adaptés aux lectures et à l'administration : consulter
une commande ou un stock, et modifier un emplacement de stock. La création
d'une commande suit un Saga asynchrone sur RabbitMQ afin qu'une indisponibilité
temporaire du stock ou du paiement ne bloque pas la requête HTTP et ne crée pas
de transaction distribuée entre services.

```mermaid
sequenceDiagram
    participant Client
    participant Orders
    participant Rabbit as RabbitMQ
    participant Inventory
    participant Payments
    Client->>Orders: POST /api/orders (Idempotency-Key)
    Orders-->>Client: 202 PENDING + status_url
    Orders->>Rabbit: order.created (outbox)
    Rabbit->>Inventory: order.created
    Inventory->>Rabbit: inventory.reserved / inventory.reservation_failed
    Rabbit->>Orders: résultat de réservation
    Orders->>Rabbit: payment.requested
    Rabbit->>Payments: payment.requested
    Payments->>Rabbit: payment.succeeded
    Rabbit->>Orders: payment.succeeded
    Orders->>Client: GET status_url -> PAID
    Rabbit->>Inventory: payment.succeeded (confirmer la réservation)
```

Chaque service écrit les changements métier et les événements de son outbox
dans la même transaction PostgreSQL. Le relay publie ensuite les messages
persistants sur l'exchange `remarket.events`. Les consommateurs utilisent une
inbox pour ignorer les redéliveries. Les erreurs de traitement sont réessayées
jusqu'à cinq fois; les messages en échec et les messages mal formés sont routés
dans une file `.dead` propre au service.
Les services ne font ni jointure ni lecture SQL dans le schéma d'un autre
domaine.

Statuts de commande utilisés par ce flux : `PENDING`,
`PAYMENT_PENDING`, `PAID`, `PAYMENT_FAILED` et `CANCELLED`. Une réservation
insuffisante annule automatiquement la commande. L'annulation manuelle n'est
permise que tant que la commande est `PENDING`; les lignes et prix de commande
restent immuables.

## Tester dans Swagger UI

Après `docker compose up --build`, les interfaces Swagger directes sont :

| Service | Swagger UI |
|---|---|
| Inventory | http://localhost:18083/docs |
| Orders | http://localhost:18084/docs |
| Payments | http://localhost:18085/docs |

1. Sur une base vide, créer un client et un entrepôt de test depuis PowerShell
   (ou utiliser des identifiants déjà présents). Notez les deux IDs retournés :

   ```powershell
   docker compose exec -T postgres psql -U remarket -d remarket -c "INSERT INTO orders.customers(name,email) VALUES ('Swagger test','swagger@example.test') ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name RETURNING id;"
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
3. Dans Swagger Orders, ouvrir `POST /api/orders`, ajouter
   `Idempotency-Key` dans **Parameters** (par exemple `demo-order-001`) et
   envoyer une commande avec le `customer_id` retourné (remplacez `1` dans
   l'exemple) et le même `product_id` :

   ```json
   {
     "customer_id": 1,
     "items": [
       {
         "product_id": 42,
         "product_name": "Produit de test",
         "quantity": 2,
         "unit_price_cents": 499
       }
     ]
   }
   ```

4. La réponse `202` contient `status_url`. Dans Swagger, appeler
   `GET /api/orders/{order_id}` avec l'identifiant reçu jusqu'à ce que le
   statut soit `PAID`. Une quantité indisponible produit `CANCELLED`.
5. Pour vérifier le paiement, appeler `GET /api/payments/{order_id}` dans
   Swagger Payments. L'endpoint `POST /api/payments` est idempotent et exige
   également `Idempotency-Key`. Le traitement de paiement actuel est un
   simulateur qui marque la demande `SUCCEEDED`; il ne débite pas de moyen de
   paiement réel.
6. Pour tester une annulation, créer une autre commande et appeler
   `PATCH /api/orders/{order_id}` avec `{"status":"CANCELLED"}` avant que le
   Saga ne quitte `PENDING`. Comme le Saga avance rapidement, pour faire ce test
   de façon déterministe arrêter temporairement `inventory-service` et
   `payment-service`, créer et annuler la commande, puis redémarrer les deux
   services avec `docker compose start inventory-service payment-service`.
   Les commandes déjà en cours ne peuvent pas être annulées par cette route.

Les clés d'idempotence sont à renouveler pour chaque nouvelle opération.
Réutiliser une clé d'une opération réussie rejoue son résultat; réutiliser la
même clé avec un autre payload renvoie `409`. L'API OpenAPI partagée est
disponible dans [openapi.yaml](../../openapi.yaml); les pages `/docs` sont
générées par chaque service.
