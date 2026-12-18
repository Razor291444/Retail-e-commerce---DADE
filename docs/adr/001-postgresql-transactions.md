# PostgreSQL pour commandes, stock, paiements et comptes

**Statut** : accepté, décembre 2026

## Contexte

Une commande touche de l'argent et des quantités. Une écriture à moitié faite est inacceptable.

## Options

- **MongoDB** : souple, mais les contrôles entre lignes restent à notre charge.
- **Cassandra** : très rapide en écriture, mais pas de transaction entre lignes.
- **PostgreSQL** : transactions complètes, contraintes, partitions.

## Décision

PostgreSQL, sur **un seul serveur** avec un schéma et un compte SQL par service. Théorème CAP : **CP**. En cas de coupure, on préfère refuser une commande plutôt que vendre deux fois le même article. Transactions **ACID**.

## Conséquences

- **Avantage** : stock jamais négatif, vérifié par la base elle-même.
- **Avantage** : un seul serveur à sauvegarder.
- **Limite** : ce serveur est un point de panne unique. En production, il faudrait une copie de secours.
- **Limite** : pas de jointure entre services : le Data Lake s'en charge.
