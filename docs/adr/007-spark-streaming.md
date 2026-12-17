# Spark pour le temps réel et le batch

**Statut** : accepté, décembre 2026

## Contexte

Il faut des chiffres à la minute, malgré les doublons, les retards et les redémarrages.

## Options

- **Flink** : délai plus court, mais un outil de plus à apprendre et à héberger.
- **Kafka Streams** : léger, mais Java seulement et sans batch.
- **Spark** : un seul outil pour les deux.

## Décision

Spark Structured Streaming, par lots de 10 secondes : fenêtres d'une minute, 2 minutes de retard acceptées, checkpoints. Les totaux sont **remplacés** et non ajoutés : un lot rejoué donne le même résultat.

## Conséquences

- **Avantage** : doublon, retard et événement invalide testés (`scripts/demo_streaming.py`).
- **Limite** : délai de quelques secondes, suffisant pour une alerte de stock.
- **Limite** : environ 1 Go de mémoire.
