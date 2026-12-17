# Architecture

## Les services

| Service | Rôle | Données | API |
|---|---|---|---|
| Auth (Java) | Comptes, rôles, jetons | schéma `auth` | REST |
| Catalogue (Java) | Produits | MongoDB | GraphQL |
| Commandes (Python) | Commande et Saga | schéma `orders` | REST |
| Stock (Python) | Quantités, réservations, entrepôts | schéma `inventory` | REST |
| Paiement (Java) | Encaissement simulé, refusé au-dessus de 200 € | schéma `payments` | REST |
| SMS (Python) | Envoi des codes de connexion : Twilio, ou téléphone de démonstration | aucune | REST interne |
| Dashboard (Python) | Indicateurs, alertes, Data Lake, santé | schémas `analytics` et `lake` | REST |

Chaque service a son propre compte SQL, limité à son schéma. Aucune clé étrangère ne relie deux services. **Seul Commandes appelle les autres** ; tout le reste passe par Kafka.

## Passer une commande : la Saga

**Commander**
1. Commandes demande les prix au Catalogue, puis enregistre la commande (`PENDING`).
2. Stock **réserve** les quantités : la commande passe à `AWAITING_PAYMENT`. Rien n'est débité.

**Payer** (10 minutes au plus, par le client seulement). Sur le mobile, le panier reste plein jusqu'au paiement.

3. Paiement **encaisse**.
4. Stock **confirme** la sortie : la commande passe à `PAID`, puis `PREPARING` et `DELIVERED`.

| Échec | Ce qui se passe |
|---|---|
| Stock insuffisant | Commande annulée, aucun paiement |
| Paiement refusé | Stock rendu, commande `PAYMENT_FAILED` |
| Le client annule avant de payer | Stock rendu, commande `CANCELLED` |
| Le délai de paiement est dépassé | Même chose, automatiquement |
| Service arrêté | Stock rendu si besoin, commande annulée, réponse en moins d'une seconde |
| Réponse trop lente, résultat inconnu | On ne devine pas : la commande reste `PENDING` et une reprise automatique demande l'état réel, puis confirme ou annule |

Payer et annuler en même temps est impossible : la première action prend la commande, l'autre est refusée (409). Une commande déjà payée ne s'annule pas : le remboursement n'est pas prévu.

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

Spark lit Kafka toutes les 5 à 10 secondes : ventes par minute, ventes par produit et par heure, alertes. Il accepte 2 minutes de retard, écarte les doublons, met les événements invalides en quarantaine et reprend où il s'était arrêté grâce à ses checkpoints.

### Alertes métier

| Alerte | Événement Kafka | Seuil | Fin de l'alerte |
|---|---|---|---|
| Rupture ou stock bas | `stock_updated` | celui du produit, envoyé dans l'événement | le stock repasse au-dessus |
| Paiement refusé | `payment_failed` | aucun | le client paie ensuite avec succès (`payment_succeeded`), sinon après 24 h |
| Pic de commandes | `order_created` | commandes par minute | après 24 h |
| Panier abandonné | `cart_item_added` sans `checkout_started` | minutes d'attente | le client revient ou commande |
| Entrepôt plein | `warehouse_capacity_updated` | % de remplissage | l'entrepôt se vide, ou le seuil est relevé |

Les seuils sont dans la table `analytics.alert_settings`. L'administrateur les change sur le site et Spark les relit à chaque lot. Pour les entrepôts, il garde le dernier remplissage connu et le compare au nouveau seuil en quelques secondes, même si le stock ne bouge pas. Une clé unique empêche de créer deux fois la même alerte. Chaque alerte garde l'heure de l'événement, l'heure de détection et le service d'origine. Elle est lue par l'API `/v1/alerts`, le site et le mobile ; un client ne voit que les siennes.

## Sécurité

- Jeton JWT de 15 minutes signé en RS256, renouvelable une fois par refresh token ; mots de passe hachés avec bcrypt.
- Droits vérifiés **deux fois** : à la passerelle, puis dans chaque service. Une route non déclarée est refusée.
- Connexion par mot de passe ou par code SMS : 6 chiffres, 5 minutes, 3 essais, 5 codes au plus par quart d'heure. Le code est haché en base.
- Sans connexion, on peut seulement lire le catalogue et les quantités disponibles. Commander et payer demandent un compte.
- Débit limité, plus strictement sur la connexion. Chaque refus est journalisé et compté.
- Tous les ports internes ne répondent que sur l'ordinateur ; seul le port 80 est ouvert au réseau.
- Aucun secret dans le dépôt : `start.sh` les crée.

## Supervision

Prometheus relève les mesures toutes les 5 secondes, Tempo garde les traces (10 % des requêtes), **Loki** rassemble les journaux de tous les conteneurs pendant 3 jours, et Grafana affiche le tout. Les journaux se lisent dans Grafana. Aux mesures techniques s'ajoutent des mesures métier : commandes par statut, alertes créées, produits en rupture. Un identifiant `X-Request-ID` suit chaque requête dans les journaux de tous les services.

## Limites connues

- Tout tourne sur **un seul ordinateur** : PostgreSQL et MongoDB n'ont pas de copie de secours. Une panne de la machine arrête tout ; la sauvegarde permet de repartir.
- La passerelle parle HTTP. Une mise en ligne demanderait HTTPS.
- Le paiement est simulé. Les SMS le sont aussi tant qu'aucun compte Twilio n'est renseigné.
- Pendant un traitement du Data Lake, les réponses sont plus lentes : il partage le processeur du site.
