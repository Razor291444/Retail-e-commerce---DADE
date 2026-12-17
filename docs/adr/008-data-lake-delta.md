# Data Lake avec Delta sur RustFS

**Statut** : accepté, décembre 2026

## Contexte

L'analyse doit croiser les services sans ralentir les bases, et pouvoir revenir en arrière.

## Options

- **Parquet seul** : simple, mais ni transaction ni retour en arrière.
- **Iceberg** : équivalent, demande un catalogue en plus.
- **Delta Lake** : versions et mises à jour, rien de plus à héberger.

## Décision

Delta Lake dans un stockage compatible S3 (RustFS), en quatre zones et une quarantaine. Lecture incrémentale des commandes et des paiements.

## Conséquences

- **Avantage** : un lecteur ne voit jamais un fichier à moitié écrit.
- **Avantage** : retour à une ancienne version (testé).
- **Limite** : les anciennes versions prennent de la place : il faudra un nettoyage.
- **Limite** : RustFS tourne sur un seul disque ici.
