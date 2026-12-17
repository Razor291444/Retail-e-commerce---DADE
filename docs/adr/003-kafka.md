# Kafka pour les événements

**Statut** : accepté, décembre 2026

## Contexte

Plusieurs outils lisent les mêmes événements : alertes, indicateurs, Data Lake, Stock.

## Options

- **RabbitMQ** : simple, mais un message lu disparaît.
- **Appels directs entre services** : chaque panne se propage.
- **Kafka** : messages gardés 7 jours, relisibles, dans l'ordre pour une même clé.

## Décision

Kafka, 3 serveurs, 3 copies dont 2 obligatoires (**CP** : sans 2 copies, l'écriture est refusée). Les services écrivent d'abord dans une table *outbox*. RabbitMQ, présent au début du projet, est retiré.

## Conséquences

- **Avantage** : un serveur peut tomber sans perte (testé).
- **Avantage** : on peut tout recalculer en relisant les messages.
- **Limite** : environ 1 Go de mémoire.
- **Limite** : un message peut arriver deux fois : chaque lecteur écarte les doublons avec `event_id`.
