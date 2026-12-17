# REST partout, GraphQL pour le catalogue

**Statut** : accepté, décembre 2026

## Contexte

Le web affiche des listes, le mobile des fiches : ils n'ont pas besoin des mêmes champs de produit.

## Options

- **REST partout** : simple, mais des réponses trop grosses ou plusieurs appels par écran.
- **GraphQL partout** : droits et limites plus difficiles à contrôler par route.
- **REST, et GraphQL pour le catalogue seulement**.

## Décision

REST pour les actions (commande, stock, paiement), GraphQL pour lire les produits. Contrats écrits d'abord : `openapi.yaml` et `catalog.graphqls`. Version dans l'adresse (`/v1`).

## Conséquences

- **Avantage** : chaque écran demande les champs utiles.
- **Avantage** : un test vérifie que le contrat et les droits décrivent les mêmes routes.
- **Limite** : deux styles d'API à connaître.
- **Limite** : droits GraphQL vérifiés dans le service, car toutes les requêtes ont la même adresse.
