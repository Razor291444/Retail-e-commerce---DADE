# Issue #12 — Analyse des APIs et écarts avant implémentation

## Périmètre et état du dépôt

L'audit est basé sur le dépôt actuellement ouvert, pas sur les chemins supposés
dans la description de l'issue. Le dépôt contient `Plateforme_API/` (services
FastAPI), `services/` (Auth et Paiement Java), `Frontend_web/`, `mobile/`,
`Storage/` et `infrastructure/`. Il ne contient pas de dossiers `contracts/`
ou `gateway/`; la définition de Traefik est dans les labels de
`docker-compose.yml`. Les contrats ci-dessous sont donc vérifiés dans les
contrôleurs, modèles et labels réellement présents.

Le worktree était déjà modifié à l'ouverture de cette phase (notamment les
clients, pages, styles Web, écrans Mobile et la suppression de
`mobile/package-lock.json`). La branche active est
`feat/ecrans-web-mobile-api`, et non `main` ni
`feat/connect-web-mobile-apis`. Ces changements n'ont pas été réinitialisés ni
déplacés. L'audit n'a ajouté aucun changement au code applicatif.

## Architecture réelle

| Zone | Implémentation observée |
|---|---|
| Authentification | Spring Boot / Java dans `services/auth-service`; JWT RS256, JWKS, refresh rotatif, OTP et rôles |
| Paiement | Spring Boot / Java dans `services/payment-service`; montant en centimes, limite de 20 000 centimes, outbox Kafka |
| Commandes | FastAPI dans `Plateforme_API/order-service`; PostgreSQL et orchestration HTTP synchrone vers Catalogue, Stock et Paiement |
| Stock et entrepôts | FastAPI dans `Plateforme_API/inventory-service`; PostgreSQL |
| Catalogue | FastAPI + Strawberry GraphQL dans `Plateforme_API/catalog-service`; MongoDB |
| Gateway | Traefik v3.2 configuré par labels dans `docker-compose.yml`, port hôte 8080 |
| Web | Vite + React + TypeScript dans `Frontend_web`; navigation hash manuelle; Nginx relaie `/v1/` vers Traefik |
| Mobile | Expo SDK 51, React Native 0.74, React Navigation; écrans organisés en doublons/réexports autour de `MoreScreens.tsx` |
| Services analytiques | Aucun service Dashboard, Observabilité ou ingestion clickstream exposé dans Compose |

`README.md` confirme l'absence des APIs Dashboard et Observabilité. Il décrit
les routes Traefik et les rôles, mais ne documente pas encore les variables
d'environnement des clients. `.env.example` ne contient ni
`VITE_API_GATEWAY_URL`, ni `EXPO_PUBLIC_API_GATEWAY_URL`, ni identifiant
d'entrepôt/client par défaut.

## Routes exposées par la gateway

Les services FastAPI authentifient aussi les requêtes. Le middleware commun
valide le JWT RS256 et exige les claims `sub`, `roles`, `iat` et `exp`.
Traefik ajoute un `X-Request-ID` et applique une limite de débit aux routes
auth et API. Aucun middleware CORS ni Circuit Breaker n'est défini dans
Compose. Les routes de santé internes ne sont pas publiées.

| Méthode et chemin public | Chemin/service interne | Rôles d'accès | Requête → réponse réelle | Erreurs observées / limites |
|---|---|---|---|---|
| `POST /v1/auth/login` | Identique → Auth Java | Public | `{email,password}` → `{access_token,refresh_token,token_type,roles,expires_in}` | `401` identifiants invalides; limite Traefik `429`; validation Spring |
| `POST /v1/auth/refresh` | Identique → Auth Java | Public | `{refresh_token}` → même paire de jetons; l'ancien refresh est révoqué à la rotation | `401` jeton invalide, expiré ou révoqué |
| `POST /v1/auth/logout` | Identique → Auth Java | JWT requis | `{refresh_token}` → `204` | Route protégée Traefik; `401/403` |
| `POST /v1/auth/otp/request` | Identique → Auth Java | Public | `{phone_number}` E.164 → `202 {status:"accepted"}` | OTP valide 5 min; `429` après 3 essais de vérification; validation téléphone |
| `POST /v1/auth/otp/verify` | Identique → Auth Java | Public | `{phone_number,code}` à 6 chiffres → paire de jetons | `401` code invalide/expiré; `429` après 3 erreurs |
| `GET /.well-known/jwks.json` | Identique → Auth Java | Public | Clés publiques JWKS | Le fournisseur de clés doit être disponible |
| `GET /v1/admin/users` | Identique → Auth Java | `admin` | Tableau `{id,email,is_active,roles}` | `403` |
| `POST /v1/admin/roles` | Identique → Auth Java | `admin` | `{user_id: UUID, role}` → `204` | `403`; validation de rôle/utilisateur |
| `POST /v1/graphql` | Traefik remplace `/v1/graphql` par `/graphql` → Catalogue | Lecture: rôles connus, dont `customer`; mutations: `admin`, `catalog_manager` | GraphQL `products(search,limit)` → tableau de produits; `product(productId)` → produit; mutations décrites ci-dessous | Refus resolver et erreurs de mutation dans `errors[].extensions.code` avec HTTP GraphQL généralement `200`; middleware JWT peut répondre HTTP `401/503` |
| `GET /v1/orders` | Traefik remplace par `/api/orders` → Commandes | `admin`, `analyst`, `logistics`, `customer` (client limité à ses commandes) | `?limit=` (défaut 100, plafond 200) → tableau `{id,customer_id,status,total_cents,created_at}` | Pas de filtre statut, `offset`, total ni pagination dans la réponse |
| `POST /v1/orders` | Traefik remplace par `/api/orders` → Commandes | `admin`, `customer` | Header `Idempotency-Key` UUID obligatoire; `{items:[{product_id,quantity}]}` → commande après exécution synchrone de la Saga | `400` clé absente/invalide; `409` conflit idempotence/stock; `422` paiement refusé ou total invalide; `502/503` dépendance ou résultat incertain |
| `GET /v1/orders/{id}` | Traefik remplace par `/api/orders/{id}` → Commandes | `admin`, `analyst`, `logistics`, `customer` (propriétaire ou personnel) | Identifiant entier → `{id,customer_id,status,total_cents,created_at,payment_reference,items:[{product_id,product_name,quantity,unit_price_cents}]}` | `404`; `401/403` |
| `PATCH /v1/orders/{id}/status` | Traefik remplace par `/api/orders/{id}/status` → Commandes | `admin`, `logistics` | `{status:"PREPARING"|"DELIVERED"}` → `{id,status}` | `422` autre statut; `409` transition invalide; transitions permises `PAID→PREPARING→DELIVERED` |
| `GET /v1/inventory/{product_id}` | Traefik remplace le préfixe par `/api/inventory/{product_id}` → Stock | `admin`, `analyst`, `logistics`, `service_account` | ID entier → `{product_id,warehouses:[{warehouse_id,quantity,available_quantity}],quantity}` | `404` sans stock; aucune route collection `/v1/inventory` |
| `PUT /v1/inventory/{product_id}` | Même réécriture → Stock | `admin`, `logistics` | `{product_id,quantity}` → quantités et `warehouse_id`; modifie le premier entrepôt sélectionné par le service | `400` ID différent; `409` quantité sous le stock réservé |
| `POST /v1/inventory/reserve`, `/release`, `/confirm` | Réécriture vers `/api/inventory/...` → Stock | `admin`, `service_account` | `{order_id:int,product_id:int,quantity>0}` → état de réservation | `409` stock ou réservation incompatible; ces routes servent à l'orchestration |
| `GET /v1/warehouses` | Traefik remplace par `/api/warehouses` → Stock | `admin`, `analyst`, `logistics` | Tableau `{id,name,city,capacity_units}` | La route existe, contrairement à l'hypothèse initiale |
| `POST /v1/warehouses`, `PUT /v1/warehouses/{id}` | Réécriture vers `/api/warehouses...` → Stock | `admin`, `logistics` | `{name,city?,capacity_units>0}` → entrepôt | `404` en mise à jour si absent; validation |
| `POST /v1/payments` | Identique → Paiement Java | JWT requis par la gateway | Header `Idempotency-Key`; `{order_id:UUID,amount_cents>0}` → paiement | `400` clé absente; `422` statut `failed` si montant > 20 000 centimes |
| `GET /v1/payments/{id}`, `GET /v1/payments/order/{orderId}` | Identique → Paiement Java | JWT requis par la gateway | UUID → paiement(s) avec `amount_cents`, `currency`, `status`, dates | `404` pour paiement absent |

Les seules opérations GraphQL réellement définies sont :

| Opération | Signature / champs disponibles | Rôle et remarques |
|---|---|---|
| `products` | `products(search: String, limit: Int = 20)` → `productId, barcode, name, brand, category, imageUrl, price, quantity, status` | Lecture; limite maximale 100; les comptes sans rôle catalogue écriture ne voient pas `inactive` |
| `product` | `product(productId: Int!)` → même type | Lecture; aucun `productByBarcode` |
| `createProduct` | `createProduct(product: ProductInput!)`; input: `barcode,name,brand,category,imageUrl,priceCents,quantity` | `admin`, `catalog_manager`; `CONFLICT` pour code-barres déjà présent |
| `updateProduct` | `updateProduct(productId: Int!, product: ProductUpdateInput!)` | `admin`, `catalog_manager`; permet de modifier le statut |
| `archiveProduct` | `archiveProduct(productId: Int!)` | `admin`, `catalog_manager`; met le statut à `inactive` |
| `deleteProduct` | `deleteProduct(productId: Int!)` → `Boolean` | `admin`, `catalog_manager`; suppression physique MongoDB, sans contrôle de commandes ni conflit métier implémenté |

Le type GraphQL expose `price` comme nombre en euros; les inputs de création et
mise à jour utilisent `priceCents`. Les données nutritionnelles, Nutri-Score
et tarifs B2B ne figurent pas dans le type GraphQL actuel.

## Écarts entre demande, hypothèses de l'issue et code exécuté

| Sujet | Hypothèse / demande | Constat vérifié | Décision client proposée |
|---|---|---|---|
| Dossiers de contrats et gateway | `contracts/`, `gateway/` avec contrats dédiés | Ces dossiers n'existent pas; sources de vérité = code des services et labels Compose | Documenter les contrats observés ici; ne pas créer de contrat fictif ni modifier le backend |
| Saga des commandes | Saga RabbitMQ asynchrone, `202/PENDING`, `customer_id` entier fourni par le client | `POST /api/orders` exécute la Saga synchroniquement via HTTP; l'API crée le client via `sub` UUID et renvoie `201` en cas de succès; `PENDING` est l'état initial interne | Envoyer uniquement `{items}` et un UUID `Idempotency-Key`; en succès consommer le `201` et son objet; sur `503`, garder la clé et rechercher/réessayer sans afficher de succès présumé |
| Statuts et consultation des commandes | Statuts minuscules, liste `{items,total,limit,offset}`, filtre statut et pagination | Statuts stockés/renvoyés en majuscules (`PENDING`, `PAID`, `PREPARING`, `PAYMENT_FAILED`, `DELIVERED`, `CANCELLED`); liste = tableau sans filtre ni offset; détail contient les lignes figées | Mapper les statuts à l'affichage, garder la valeur API; pagination seulement via `limit`; afficher « — » pour canal et clé absents de la réponse liste; n'inventer aucun client |
| Avancement logistique | `PATCH /orders/{id}` accepte CANCELLED ou progression métier | Route réelle `/orders/{id}/status`; accepte `PREPARING` et `DELIVERED`; rôle `admin/logistics`; transitions strictes | Utiliser le chemin suffixé `/status`, envoyer majuscules, présenter `409/422` comme erreurs explicites |
| Stocks | `GET /inventory` paginé et mise à jour par entrepôt | Pas de collection; lecture par produit; mise à jour par produit choisit le premier entrepôt; les routes d'entrepôt existent séparément | Charger le stock des produits affichés via `GET /inventory/{id}`; ne pas simuler un identifiant d'entrepôt modifiable; afficher quantité totale et détail réellement reçu |
| Entrepôts | `GET /warehouses` absent | Existe via `/v1/warehouses`, renvoie id/nom/ville/capacité | Utiliser les capacités reçues pour calculer le taux; ne jamais coder en dur les quatre villes ou capacités |
| Catalogue / GraphQL | Filtres objet, pagination offset, `includeInactive`, `onlyTerroirB2b`, payload `attributes`, prix en centimes | Requête `products(search,limit)` sans offset; `status` minuscule; type réduit; `price` en euros en sortie et `priceCents` en entrée; pas de `attributes`, scan EAN ou paliers B2B | Adapter le client au schéma réel et convertir en centimes dans le mapper; aucune donnée nutritionnelle/B2B sans support API; recherche EAN et pagination complète nécessitent une évolution backend |
| Suppression / archivage | `deleteProduct` renvoie un conflit si produit actif ou déjà commandé | Suppression physique directe; le service ne vérifie pas les commandes; archivage séparé existe | Confirmer avant suppression; proposer l'archivage en réponse à un conflit réellement remonté, sans prétendre qu'un contrôle métier est garanti |
| Dashboard / observabilité | APIs d'agrégats, métriques, circuit breaker et lag | Aucun service/route de ces domaines; README le confirme; les endpoints de santé et `/metrics` Java ne sont pas routés publiquement par Traefik | Dashboard: état API absente ou calcul local explicitement partiel depuis données accessibles; observabilité: uniquement sondes réseau mesurées; aucun chiffre simulé |
| Clickstream | `POST /v1/clickstream-events` | Aucun service ni route publique; le client mobile actuel tente déjà cette URL | Ne pas dépendre de l'ingestion; événements best-effort uniquement si un endpoint réel est déployé |
| Paiement | `order_id` UUID dans Paiement vs entier dans Commandes | Commandes crée un `payment_reference` UUID séparé et le transmet au service Paiement; l'ID public commande reste entier | Le client ne compose pas d'appel paiement; laisser la Saga gérer le paiement. L'association de référence reste interne et doit être documentée |
| Idempotence | Clé conservée après réponse incertaine | Commandes exige un UUID, stocke le hash de la requête et rejoue la commande liée; le client mobile persiste déjà une clé | Réutiliser la même clé uniquement après coupure/503; la libérer après réponse définitive (201/409/422) |
| Auth et claims | rôle du JWT décodé, refresh simple | Refresh rotatif, ancien jeton révoqué; OTP E.164, 5 min, 3 essais; les rôles sont retournés par Auth | Mutualiser le refresh; mettre à jour access ET refresh; décoder le rôle avec priorité stable; traiter 401/429 distinctement |
| Routeur / accès Web | Connexion et 6 vues, routes gardées et accès admin | Hash route actuellement sur 5 pages; pas d'accès/rôles; onglets grisés par rôle sans garde réelle de navigation | Ajouter route `access`, garder les routes par rôle et rendre un panneau 403 pour accès direct |
| Client Web | appels gateway directs et erreurs robustes | Client actuel utilise localStorage, `AbortSignal.timeout`, UUID de secours non UUIDv4; refresh rejoue avec un autre Request-ID; la configuration gateway existe mais le proxy Vite local n'est pas configuré | Centraliser URL/headers/timeouts/refresh; assurer Request-ID identique au rejeu; choisir explicitement proxy Nginx (présent pour `/v1/`) ou URL Gateway via env |
| Clients Mobile | clients et modèles alignés aux API | stockage natif SecureStore/Web localStorage; client emploie `AbortSignal.timeout`; GraphQL contient encore requêtes Relay non supportées; modèles mélangent camelCase et attributs absents | Garder SecureStore natif; remplacer le timeout par AbortController; mapper explicitement produits/commandes; session doit s'expirer au refresh échoué |
| Écrans Mobile | parcours spécialisés connectés | Réexports et écrans parallèles coexistent; `MoreScreens.tsx` contient des produits/commandes codés en dur; chemins d'import de stores/API sont inconsistants | Conserver une seule source par écran, retirer les données de démo des vues, corriger la navigation et les imports avant d'étendre les parcours |
| Interface visuelle | Maquettes desktop et mobile fournies | Maquettes montrent dashboard, catalogue, commandes, détail nutritionnel, parcours Saga et panier; le design doit rester dense mais lisible sur petits écrans | Prendre les deux captures comme référence de hiérarchie; respecter contrastes, cibles tactiles ≥44 px, focus et états accessibles du brief |

## Inventaire de travail proposé après validation

### Web

- Configurer scripts et versions dans `Frontend_web/package.json`; ajouter
  types Vite et variables d'environnement; vérifier `vite.config.ts`,
  `Dockerfile` et `nginx.conf`.
- Reprendre `src/api/httpClient.ts` et `src/api/graphqlClient.ts`; ajouter
  mappers typés et tests réseau.
- Compléter `src/components/common/` (états, badges, cartes, bannières,
  modales accessibles, lecture seule et panneau 403).
- Mettre à jour `App.tsx`, `AppShell.tsx`, les cinq pages et créer `AccessPage`.
- Ajouter tests Web pour RBAC, mapping, erreurs et calculs dérivés.

### Mobile

- Reprendre `src/api/httpClient.ts`, `graphqlClient.ts`, `clickstream.ts`,
  `idempotency.ts`, `types/models.ts` et `utils/`.
- Ajouter `ready`/expiration à `store/AuthContext.tsx`; unifier les écrans sous
  `screens/auth`, `screens/catalog`, `screens/cart`, `screens/orders`.
- Compléter scan et navigation (`AppNavigator.tsx`, `navigation/types.ts`);
  supprimer les sources de démo seulement quand plus référencées.
- Ajouter les tests du client API, des mappers, de l'idempotence et des états
  de Saga, en conservant les tests existants.

### Documentation et déploiement

- Mettre à jour `.env.example`, `README.md` et `Frontend_web/nginx.conf` selon
  les choix d'URL gateway.
- Ne pas modifier les microservices dans cette issue; ajouter les contrats
  backend manquants à la section suivante.

## Dépendances backend et questions ouvertes

Ces fonctionnalités ne peuvent pas être livrées comme données API fiables
sans évolution backend. Elles sont proposées, pas implémentées dans le client :

1. `GET /v1/dashboard/summary` et `GET /v1/observability/summary` avec schémas
   versionnés.
2. Pagination et filtres de statut/offset, total, canal et `idempotency_key`
   dans la liste des commandes.
3. Catalogue: pagination, filtre catégorie/statut/B2B, recherche exacte par
   EAN, champs nutritionnels/Nutri-Score/producteur/tarifs dans le schéma.
4. Stock: liste paginée et mutation explicite par `warehouse_id`; contrat pour
   créer le stock initial sans dépendre implicitement du premier entrepôt.
5. Ingestion clickstream `POST /v1/clickstream-events` (ou retrait de la
   promesse d'ingestion).
6. Contrat de `Retry-After`, politique CORS si le Web appelle Traefik
   cross-origin, et éventuelles probes Prometheus exposées derrière une
   autorisation appropriée.

Question de branche à trancher avant un commit : faut-il poursuivre sur la
branche déjà active `feat/ecrans-web-mobile-api` (qui porte des modifications
non commitées) ou créer une branche dédiée à partir d'une copie propre de
`main`? Aucun checkout, stash ou commit n'a été exécuté pendant l'audit afin de
préserver les changements présents.

## Vérifications d'état avant l'implémentation

- Arborescence et labels Compose inspectés; `contracts/` et `gateway/`
  inexistants.
- Worktree non propre au début de la phase; aucun fichier applicatif modifié
  pendant cet audit.
- Les trois suites Jest mobiles existantes comptent 8 tests; une exécution
  précédente dans ce worktree les a passés.
- La vérification TypeScript Mobile précédente échouait sur des imports de
  `authStore`, `cartStore`, `httpClient` et `graphqlClient` inexistants, et sur
  des types associés. Le lint échouait sur les imports de stores absents.
- Le build Web précédent échouait au chargement du binding natif Rolldown de
  la version Vite « latest » installée. Une version épinglée et un lockfile
  contrôlé sont nécessaires avant la validation finale.

## Phase 2 — Design system et composants communs

La première base visuelle partagée est maintenant intégrée via des tokens
équivalents CSS et TypeScript mobile :

| Rôle | Valeur |
|---|---|
| Fond / surface | `#F8FAFC` / `#FFFFFF` |
| Bordure / bordure forte | `#E4E7EC` / `#D0D5DD` |
| Texte / secondaire / discret | `#101828` / `#475467` / `#667085` |
| Accent / survol | `#2563EB` / `#1D4ED8` |
| Navigation sombre | `#101828` |
| Échelle d'espacement | 4, 8, 12, 16, 24, 32 px |
| Rayons | 6, 10, 14, 18 px |
| Transitions Web | 150 ms rapide, 220 ms standard; arrêt via `prefers-reduced-motion` |

Les couleurs d'états utilisent des paires texte/fond dédiées; le texte
secondaire a été choisi pour un contraste AA sur surface blanche. La typographie
utilise la pile système sans téléchargement externe, une pile monospace pour
les métadonnées et les chiffres tabulaires côté Web.

Fichiers ajoutés/modifiés pour ce socle : `Frontend_web/src/theme/tokens.css`,
`Frontend_web/tailwind.config.js`, `Frontend_web/src/style.css`,
`Frontend_web/src/components/common/{Button,PageHeader,StatusBadge,Surface,TextField}.tsx`,
`mobile/src/theme/tokens.ts` et `mobile/src/components/common/{Button,StatusBadge,TextField}.tsx`.
Les formulaires de connexion Web et Mobile utilisent maintenant les contrôles
partagés; les états mobile réutilisent le bouton et le badge de statut. Le
lockfile Mobile a été restauré, car `mobile/package.json` n'avait pas changé.

Web est épinglé à `vite@^5.4.11` et `@vitejs/plugin-react@^4.3.4`; le lockfile
résout respectivement Vite 5.4.21 et le plugin 4.7.0. Les déclarations `@types`
React et l'environnement Vite permettent aussi un contrôle TypeScript Web.

### Résultats de validation de la phase 2

- Web : `npx tsc --noEmit` réussi; build Vite 5 réussi dans un dossier de
  validation temporaire.
- Mobile : Jest réussi, 3 suites / 11 tests (dont états bouton, badge et champ).
- Mobile : `npm run typecheck` reste en échec sur les anciens écrans
  `CartScreen.tsx`, `ProductDetailScreen.tsx` et `OrdersScreen.tsx` : exports
  `httpClient`/`graphqlClient` inexistants, store `cartStore` absent et erreurs
  implicites qui en découlent. Les nouveaux composants communs et l'écran de
  connexion ne figurent plus dans les diagnostics.
