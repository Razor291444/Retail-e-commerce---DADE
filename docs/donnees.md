# Données

## Où sont les données

| Donnée | Système | Pourquoi |
|---|---|---|
| Commandes, stock, paiements, comptes | PostgreSQL | Argent et quantités : il faut des transactions |
| Produits | MongoDB | Attributs différents selon le produit (Nutri-Score, allergènes) |
| Événements | Kafka, 7 jours | Relier les services sans les bloquer |
| Historique pour l'analyse | Data Lake (RustFS + Delta) | Gros volumes, versions, sans ralentir les bases |

Les commandes sont **partitionnées par mois**. `scripts/demo_index.sql` montre l'effet des index et des partitions.

## Zones du Data Lake

| Zone | Contenu | Donnée personnelle |
|---|---|---|
| `raw` | Copie des sources et de tous les événements | oui, accès réservé |
| `staging` | Lignes contrôlées et typées | non : nom supprimé, email remplacé par un code |
| `curated` | `fact_sales`, `dim_products`, `fact_stock` : données de plusieurs services réunies | non |
| `consumption` | Ventes par jour et par catégorie, meilleurs produits, entrepôts | non |
| `quarantine` | Lignes rejetées, avec la raison | non |

Le traitement tourne toutes les heures, ou à la demande depuis l'écran **Logistique**. Commandes et paiements sont lus en **incrémental** : seules les lignes modifiées sont relues.

Le **catalogue de données** est rempli par le traitement lui-même et s'affiche dans l'écran Logistique : description, source, responsable, sensibilité, colonnes, nombre de lignes, version, date. Il ne peut donc pas être en retard sur la réalité.

## Qualité

Chaque jeu est contrôlé à chaque traitement, et le résultat s'affiche dans le même écran.

| Dimension | Contrôle |
|---|---|
| Complétude | clé présente, nom du produit présent |
| Unicité | clé unique |
| Validité | email, code-barres, devise, statut connu, total et quantité positifs |
| Cohérence | stock réservé inférieur au stock, aucun paiement accepté au-dessus de 200 € |
| Actualité | date de commande plausible |

Les règles sont dans `Streaming/spark/lake_rules.py`.

## Versions

Delta Lake garde les anciennes versions. Pour relire la première :

```bash
docker compose exec lakehouse /opt/spark/bin/spark-submit --master 'local[1]' --driver-memory 512m /app/time_travel.py consumption/daily_sales 0
```

## RGPD

- Données générées : aucune vraie personne.
- Aucun nom ni email dans Kafka, seulement des identifiants.
- L'analyste voit « Client n° 42 », pas le nom.
- Après la zone `raw`, l'email devient un code impossible à inverser sans la clé secrète.
- Les sauvegardes ne sont lisibles que par leur propriétaire et ne vont jamais sur GitHub.
