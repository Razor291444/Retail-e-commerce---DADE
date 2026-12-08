# Contrat des événements Kafka — v1

Règle : tout service qui publie un événement métier respecte ce contrat.
Les consommateurs (Spark, Data Lake, alertes) s'appuient dessus.

## 1. Enveloppe commune (JSON)

```json
{
  "event_id": "8f0c9b5e-2d1a-4c3b-9e7f-1a2b3c4d5e6f",
  "event_type": "order_created",
  "event_version": 1,
  "occurred_at": "2026-12-08T10:15:30.123Z",
  "source": "order-service",
  "correlation_id": "commande-1234",
  "payload": { }
}
```

| Champ | Obligatoire | Rôle |
|---|---|---|
| `event_id` | oui | UUID unique. Sert au **dédoublonnage** (exactly-once côté consommateur). |
| `event_type` | oui | Nom de l'événement, en snake_case (voir tableau des topics). |
| `event_version` | oui | Version du format du `payload`. On l'incrémente si on casse le format. |
| `occurred_at` | oui | Heure **métier** de l'événement, ISO 8601 UTC. Sert aux **fenêtres** et au **watermark** de Spark. |
| `source` | oui | Service émetteur. |
| `correlation_id` | non | Relie les événements d'un même parcours (ex. une commande). |
| `payload` | oui | Données propres à l'événement. Montants **en centimes**. Jamais d'email ni d'adresse. |

## 2. Topics

Nommage : `<domaine>-events`. 3 partitions, rétention 7 jours.

| Topic | Clé du message | Producteur | Événements |
|---|---|---|---|
| `orders-events` | `order_id` | Commandes | `order_created`, `order_confirmed`, `order_failed`, `order_cancelled` |
| `inventory-events` | `warehouse_id` | Stock | `stock_reserved`, `stock_released`, `stock_updated`, `warehouse_capacity_updated` |
| `payments-events` | `order_id` | Paiement | `payment_succeeded`, `payment_failed` |
| `catalog-events` | `product_id` | Catalogue | `product_created`, `product_updated`, `product_price_updated` |
| `auth-events` | `user_id` (sub) | Auth | `user_authenticated`, `authentication_failed` |
| `clickstream-events` | `session_id` | Simulateur / front | `page_viewed`, `product_viewed`, `cart_item_added`, `checkout_started` |

## 3. Pourquoi ces choix

- **La clé détermine la partition** : tous les événements d'une même commande vont dans la
  même partition, donc ils sont lus **dans l'ordre**. Pour le stock, la clé `warehouse_id`
  permet de calculer le remplissage de chaque entrepôt sans mélanger les entrepôts.
- **Garantie de livraison** : les producteurs publient via un *outbox* (au moins une fois,
  un message peut arriver en double). Les consommateurs dédoublonnent avec `event_id`.
  Résultat : chaque événement est **compté une seule fois** (exactly-once de bout en bout).
- **Données personnelles** : aucune donnée personnelle dans Kafka ; on ne transmet que des identifiants.

## 4. Pour publier (rappel)

- Adresse depuis un conteneur : `kafka:9092`
- Adresse depuis votre machine : `localhost:29092`
- Valeur : le JSON de l'enveloppe ; clé : selon le tableau.