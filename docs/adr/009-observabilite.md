# Prometheus, Grafana et Tempo

**Statut** : accepté, décembre 2026

## Contexte

Avec dix programmes, il faut savoir lequel ralentit ou tombe, et pourquoi.

## Options

- **Lire les journaux à la main** : trop lent.
- **Suite ELK** : puissante, mais plusieurs Go de mémoire.
- **Prometheus, Grafana, Tempo** : légers et libres.

## Décision

Mesures toutes les 5 secondes, 8 alertes techniques, traces OpenTelemetry, journaux en JSON avec un identifiant de requête commun.

## Conséquences

- **Avantage** : l'écran « Observabilité » montre l'essentiel sans ouvrir Grafana.
- **Limite** : seulement 10 % des requêtes sont tracées, pour ménager la mémoire.
- **Limite** : les journaux restent dans Docker, sans recherche centralisée.
