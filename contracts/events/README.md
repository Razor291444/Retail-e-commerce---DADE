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
| `orders-events` | `order_id` | Commandes | `order_created`, `order_confirmed`, `order_failed`, `order_cancelled`, `order_status_changed` |
| `inventory-events` | `warehouse_id` (ou `product_id` pour un nouveau stock) | Stock | `stock_updated`, `warehouse_capacity_updated`, `stock_initialized`, `stock_initialization_failed` |
| `payments-events` | `order_id` (référence de paiement) | Paiement | `payment_succeeded`, `payment_failed` |
| `catalog-events` | `product_id` | Catalogue | `product_created`, `product_updated`, `product_price_updated`, `product_deleted` |
| `auth-events` | identifiant de l'utilisateur | Auth | `user_authenticated`, `authentication_failed`, `user_registered`, `user_created`, `role_changed`, `user_enabled`, `user_disabled` |
| `clickstream-events` | `session_id` | Dashboard, pour le web et le mobile | `product_viewed`, `cart_item_added`, `checkout_started` |

## 3. Pourquoi ces choix

- **La clé détermine la partition** : tous les événements d'une même commande vont dans la
  même partition, donc ils sont lus **dans l'ordre**. Pour le stock, la clé `warehouse_id`
  permet de calculer le remplissage de chaque entrepôt sans mélanger les entrepôts.
- **Garantie de livraison** : les producteurs publient via un *outbox* (au moins une fois,
  un message peut arriver en double). Les consommateurs dédoublonnent avec `event_id`.
  Résultat : chaque événement est **compté une seule fois** (exactly-once de bout en bout).
- **Données personnelles** : aucune donnée personnelle dans Kafka ; on ne transmet que des identifiants.

## 4. Pour publier (rappel)

- Cluster de 3 brokers : réplication 3, `min.insync.replicas=2`, producteurs en `acks=all`.
- Adresse depuis un conteneur : `kafka-1:9092,kafka-2:9092,kafka-3:9092`
- Kafka n'est pas ouvert hors de Docker : pour lire les messages, `docker compose --profile tools up -d kafka-ui` puis http://localhost:8090.
- Valeur : le JSON de l'enveloppe ; clé : selon le tableau.

## 5. Payloads des événements de commande (v1)

Ce sont les champs que Spark lit pour les ventes.

```json
// order_created
{ "order_id": 42, "total_cents": 1598, "currency": "EUR",
  "items": [ { "product_id": 1, "quantity": 2, "unit_price_cents": 799 } ] }

// order_confirmed
{ "order_id": 42, "status": "PAID", "total_cents": 1598, "currency": "EUR",
  "items": [ { "product_id": 1, "quantity": 2, "unit_price_cents": 799 } ] }

// order_status_changed : AWAITING_PAYMENT (stock réservé), PREPARING, DELIVERED
// order_failed (paiement refusé), order_cancelled (stock insuffisant, annulation, délai de paiement dépassé, service arrêté)
{ "order_id": 42, "status": "CANCELLED", "reason": "INSUFFICIENT_STOCK" }
```

Pour les alertes personnelles, `payment_failed`, `cart_item_added` et `checkout_started` portent aussi `user_id` : l'identifiant technique du client, jamais son nom ni son email.

## 6. Stratégie d'évolution

Un consommateur doit **ignorer** les champs et les `event_type` qu'il ne connaît pas.

| Changement | Cassant ? | Que faire |
|---|---|---|
| Ajouter un champ **optionnel** au `payload` | non | Même `event_version`, mettre à jour ce contrat |
| Ajouter un nouvel `event_type` | non | Ajouter au tableau des topics |
| Ajouter un topic | non | Ajouter ici **et** dans `kafka-init` (docker-compose) |
| Supprimer, renommer un champ, changer son type ou son unité | **oui** | `event_version` + 1 (voir ci-dessous) |
| Changer la clé de partition ou le sens d'un champ | interdit | Créer un nouvel `event_type` |

Pour un changement cassant :
1. On documente la v2 ici, à côté de la v1.
2. Les consommateurs sont mis à jour pour lire **v1 et v2**.
3. Le producteur publie la v2.
4. La v1 est retirée du contrat après **7 jours** (la rétention Kafka) : plus aucun message v1 ne peut alors être relu.

## 7. Règles de traitement (Spark)

| Cas | Règle |
|---|---|
| **Événement invalide** (champ obligatoire manquant, mauvais type, JSON illisible) | Non compté, mis en **quarantaine** avec la raison du rejet |
| **Doublon** (même `event_id`) | Compté **une seule fois** |
| **Événement en retard** | Le temps de référence est `occurred_at`, pas l'heure d'arrivée. Spark accepte **2 minutes** de retard (watermark). Au-delà, l'événement n'est **pas compté** dans les chiffres temps réel. Il reste dans Kafka (7 jours) et dans la zone `raw` du Data Lake : un traitement batch peut le réintégrer. |
| **Arrêt de Spark** | Au redémarrage, Spark reprend depuis son **checkpoint** : rien n'est perdu ni compté deux fois |
| **Fenêtres** | Agrégats par fenêtre d'**1 minute**, basés sur `occurred_at` |

## 8. Sorties de Spark (à lire par le dashboard et les alertes)

Base PostgreSQL `remarket` (service `postgres`), schéma `analytics`. Les tables sont créées par `db-init` (`Storage/postgres/init/04_analytics.sql`). **Lecture seule** pour les autres services.

### `analytics.sales_per_minute` : une ligne par minute

| Colonne | Type | Sens |
|---|---|---|
| `window_start` | timestamptz (clé) | Début de la minute (UTC) |
| `window_end` | timestamptz | Fin de la minute |
| `orders_created` | integer | Commandes créées |
| `orders_confirmed` | integer | Commandes confirmées |
| `orders_failed` | integer | Commandes en échec |
| `revenue_cents` | bigint | Chiffre d'affaires des commandes **confirmées**, en centimes |
| `updated_at` | timestamptz | Dernière mise à jour de la ligne |

Une minute encore ouverte est **mise à jour** au fil des commandes, et ses chiffres sont définitifs 2 minutes après sa fin (watermark).
Exemple : `SELECT * FROM analytics.sales_per_minute WHERE window_start > now() - interval '1 hour' ORDER BY window_start;`

### Autres tables

- `analytics.product_sales_per_hour` : unités vendues et chiffre d'affaires par produit et par heure.
- `analytics.alerts` : alertes en cours et résolues.
- `analytics.alert_events` : événements déjà traités, pour écarter les doublons.

### `analytics.quarantine_events` : événements rejetés

| Colonne | Sens |
|---|---|
| `topic`, `kafka_partition`, `kafka_offset` | Position du message dans Kafka (clé) |
| `reason` | Raison du rejet |
| `raw_value` | Message brut, tel que reçu |
| `received_at` | Date du rejet |

### Exactly-once
Spark **remplace** la ligne d'une minute par son total à jour (`INSERT ... ON CONFLICT DO UPDATE`), au lieu d'y ajouter des chiffres. Un lot rejoué après une panne réécrit donc les mêmes valeurs.

### Lancer et tester
- Spark démarre avec la plateforme. Pour suivre son activité : `docker compose logs -f spark-streaming`
- Doublon, retard et événement invalide : `docker compose exec -T order-service python - < scripts/demo_streaming.py`
