# MongoDB pour le catalogue

**Statut** : accepté, décembre 2026

## Contexte

Les produits n'ont pas tous les mêmes attributs, sont lus très souvent et modifiés rarement.

## Options

- **PostgreSQL avec JSONB** : possible, un système de moins, mais recherche dans les attributs moins naturelle.
- **Redis** : très rapide, mais fait pour un cache.
- **MongoDB** : un produit = un document, schéma contrôlé, recherche de texte.

## Décision

MongoDB avec un contrôle de schéma. Propriétés **BASE** acceptées : un nom de produit visible une seconde plus tard ne gêne personne. Le **prix**, lui, est relu et figé au moment de la commande.

## Conséquences

- **Avantage** : ajouter un attribut ne demande aucune migration.
- **Limite** : deux bases à sauvegarder.
- **Limite** : un seul serveur ici. Avec un replica set, MongoDB est **CP** pour les écritures.
