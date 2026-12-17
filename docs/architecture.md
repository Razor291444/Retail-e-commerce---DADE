# Architecture

## Les services

| Service | Rôle | Données | API |
|---|---|---|---|
| Auth (Java) | Comptes, rôles, jetons | schéma `auth` | REST |
| Catalogue (Java) | Produits | MongoDB | GraphQL |
| Commandes (Python) | Commande et Saga | schéma `orders` | REST |
| Stock (Python) | Quantités, réservations, entrepôts | schéma `inventory` | REST |
| Paiement (Java) | Encaissement simulé, refusé au-dessus de 200 € | schéma `payments` | REST |
| Dashboard (Python) | Indicateurs, alertes, Data Lake, santé | schémas `analytics` et `lake` | REST |

Chaque service a son propre compte SQL, limité à son schéma. Aucune clé étrangère ne relie deux services. **Seul Commandes appelle les autres** ; tout le reste passe par Kafka.

## Passer une commande : la Saga

1. Commandes demande les prix au Catalogue, puis enregistre la commande (`PENDING`).
2. Stock **réserve** les quantités.
3. Paiement **encaisse**.
4. Stock **confirme** la sortie, et la commande passe à `PAID`.

| Échec | Ce qui se passe |
|---|---|
| Stock insuffisant | Commande annulée, aucun paiement |
| Paiement refusé | Stock rendu, commande `PAYMENT_FAILED` |
| Service arrêté | Stock rendu si besoin, commande annulée, réponse en moins d'une seconde |
| Réponse trop lente, résultat inconnu | On ne devine pas : la commande reste `PENDING` et une reprise automatique demande l'état réel, puis confirme ou annule |

Chaque étape est enregistrée et visible dans le détail d'une commande.

## Résistance aux pannes

| Protection | Réglage |
|---|---|
| Délai maximal | 2 s (4 s pour le paiement) |
| Nouveaux essais | 2, avec une attente qui double |
| Disjoncteur | coupé après 3 échecs, nouvel essai 15 s plus tard |
| Cloisonnement | 20 appels à la fois par service appelé, connexions SQL limitées par compte |
| Idempotence | même clé = même commande, jamais deux débits |
| Outbox | l'événement est écrit avec la donnée, dans la même transaction ; si Kafka est arrêté, il part plus tard |
| Kafka | 3 copies de chaque message, 2 obligatoires : un serveur peut tomber |

## Temps réel

Spark lit Kafka toutes les 10 secondes : ventes par minute, ventes par produit et par heure, alertes. Il accepte 2 minutes de retard, écarte les doublons, met les événements invalides en quarantaine et reprend où il s'était arrêté grâce à ses checkpoints.

## Sécurité

- Jeton JWT de 15 minutes signé en RS256, renouvelable une fois par refresh token ; mots de passe hachés avec bcrypt.
- Droits vérifiés **deux fois** : à la passerelle, puis dans chaque service. Une route non déclarée est refusée.
- Débit limité, plus strictement sur la connexion. Chaque refus est journalisé et compté.
- Tous les ports internes ne répondent que sur l'ordinateur ; seul le port 80 est ouvert au réseau.
- Aucun secret dans le dépôt : `start.sh` les crée.

## Supervision

Prometheus relève les mesures toutes les 5 secondes, Tempo garde les traces (10 % des requêtes) et Grafana les affiche. Un identifiant `X-Request-ID` suit chaque requête dans les journaux de tous les services.

## Limites connues

- Tout tourne sur **un seul ordinateur** : PostgreSQL et MongoDB n'ont pas de copie de secours. Une panne de la machine arrête tout ; la sauvegarde permet de repartir.
- La passerelle parle HTTP. Une mise en ligne demanderait HTTPS.
- Le paiement est simulé.
- Pendant un traitement du Data Lake, les réponses sont plus lentes : il partage le processeur du site.
