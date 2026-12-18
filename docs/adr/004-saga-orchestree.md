# Saga orchestrée pour les commandes

**Statut** : accepté, décembre 2026

## Contexte

Une commande modifie trois services. Une transaction unique entre eux n'existe pas.

## Options

- **Transaction en deux phases** : bloque tout si un service tombe.
- **Saga par événements** : souple, mais personne ne voit le parcours complet.
- **Saga orchestrée** : Commandes mène les étapes et les annulations.

## Décision

Saga orchestrée par Commandes, en appels REST. Le client a sa réponse tout de suite, et chaque étape est visible. Les autres effets (alertes, statistiques) passent par Kafka.

## Conséquences

- **Avantage** : le parcours se lit dans un seul fichier, `saga.py`.
- **Avantage** : si une réponse se perd, une reprise automatique termine la commande.
- **Limite** : Commandes dépend de Stock et de Paiement, d'où délais, nouveaux essais et disjoncteur.
