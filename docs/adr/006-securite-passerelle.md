# Passerelle Traefik et droits vérifiés deux fois

**Statut** : accepté, décembre 2026

## Contexte

Le web et le mobile appellent six services. Chaque rôle a ses limites.

## Options

- **Contrôle dans chaque service seulement** : règles vite différentes.
- **Contrôle à la passerelle seulement** : un appel interne passe sans contrôle.
- **Les deux, avec une liste de droits commune**.

## Décision

Traefik demande l'avis d'un petit service avant chaque requête. Les services revérifient. La liste est dans `permissions.py` et s'affiche dans l'écran « Accès & rôles ». Tout ce qui n'est pas prévu est refusé.

## Conséquences

- **Avantage** : changer un droit REST se fait à un seul endroit.
- **Limite** : un appel de plus par requête (6 ms au p95, mesuré sans surcharge).
- **Limite** : un jeton reste valable jusqu'à 15 minutes après le blocage d'un compte.
