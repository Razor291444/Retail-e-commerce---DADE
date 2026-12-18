# Zando (et non Zalando!!)

Zándo (souvent écrit Zando) signifie « marché » (et plus précisément « grand marché »), il appartient avant tout au lingala et au kikongo. 

C'est une Marketplace alimentaire construite comme une vraie plateforme data : microservices, événements Kafka, calculs Spark en temps réel, Data Lake et supervision.

## Lancer

Il faut Docker avec **au moins 8 Go de mémoire**. Fermez les autres conteneurs : la plateforme en utilise environ 5,5 Go.

```bash
./start.sh
```

Sous Windows, lancez cette commande dans Git Bash. Le premier lancement télécharge les images, crée des mots de passe aléatoires dans `.env` et remplit les bases : 5 000 produits, 5 000 clients, 50 000 commandes.

| Adresse | Contenu |
|---|---|
| http://localhost | Le site |
| http://localhost:3001 | Grafana : courbes, traces et journaux (compte `admin`, mot de passe `GRAFANA_ADMIN_PASSWORD` du fichier `.env`) |
| http://localhost:8091 | SMS de connexion reçus par le téléphone de démonstration |
| http://localhost:9090 | Prometheus : mesures et alertes |
| http://localhost:9001 | Fichiers du Data Lake (`RUSTFS_ACCESS_KEY` et `RUSTFS_SECRET_KEY`) |
| http://localhost/contracts/openapi.yaml | Contrat des API |

Cinq comptes : `admin@`, `catalogue@`, `analyste@`, `logistique@` et `client@market.example`. Leur mot de passe est la ligne `DEMO_PASSWORD` du fichier `.env` : `grep DEMO_PASSWORD .env`. Chaque ordinateur a le sien, créé au premier lancement ; en base, il n'y a que son empreinte (bcrypt). On parcourt l'application mobile sans compte : la connexion n'est demandée que pour commander.

**Connexion par SMS** : le client a le numéro fictif 06 39 98 00 01, l'administrateur le 06 39 98 00 02. Sans compte Twilio, le code s'affiche sur http://localhost:8091. Pour de vrais SMS, remplissez les trois lignes `TWILIO_` de `.env`, relancez `./start.sh`, puis mettez votre numéro sur un compte dans **Accès & rôles**.

| Besoin | Commande |
|---|---|
| Arrêter sans rien perdre | `docker compose stop` |
| Relancer | `./start.sh` |
| Voir les messages Kafka (http://localhost:8090) | `docker compose --profile tools up -d kafka-ui` |
| Ouvrir PostgreSQL dans pgAdmin | hôte `localhost`, port `5433`, base et compte `remarket`, mot de passe `POSTGRES_PASSWORD` |
| Ouvrir MongoDB | port `27018` |

## Sur un autre ordinateur

1. Récupérer le dépôt et lancer `./start.sh` : il crée ses propres mots de passe, ses clés et ses données. Ne pas copier le `.env` d'un autre.
2. Pour un autre volume de données, changer `SEED_PROFILE` (`small`, `demo` ou `large`) dans `.env.example` **avant** le premier lancement.
3. Le même APK convient à tous les ordinateurs : mettre le téléphone sur le même Wi-Fi et lui donner l'adresse affichée à la ligne « Téléphone ».

## Architecture

```mermaid
flowchart LR
  Web[Site web] & Mobile --> GW[Passerelle Traefik<br/>JWT, droits, débit]
  GW --> Auth & Catalogue & Commandes & Stock & Dashboard
  Commandes -->|Saga| Catalogue & Stock & Paiement
  Catalogue --> M[(MongoDB)]
  Auth & Commandes & Stock & Paiement --> P[(PostgreSQL<br/>un schéma par service)]
  Auth & Catalogue & Commandes & Stock & Paiement -->|outbox| K[[Kafka, 3 serveurs]]
  K --> SS[Spark Streaming] --> A[(Indicateurs<br/>et alertes)] --> Dashboard
  K --> SS --> L[(Data Lake Delta)]
  P & M --> SB[Spark batch] --> L
```

Explications : [docs/architecture.md](docs/architecture.md) · choix techniques : [docs/adr](docs/adr) · données : [docs/donnees.md](docs/donnees.md) · démonstration et exploitation : [docs/exploitation.md](docs/exploitation.md) · événements : [contracts/events/README.md](contracts/events/README.md)

## Organisation du dépôt

| Dossier | Contenu |
|---|---|
| `ui/`, `mobile/` | Site React et application Expo |
| `services/` | Auth et Paiement (Java), Catalogue (Java, GraphQL), Commandes, Stock, Dashboard, SMS et contrôle d'accès (Python) |
| `Streaming/spark/` | Temps réel et traitements du Data Lake |
| `Storage/` | Tables PostgreSQL, MongoDB et générateur de données |
| `infrastructure/` | Passerelle, supervision, sauvegarde |
| `contracts/` | Contrats d'API et d'événements |
| `scripts/` | Démonstrations et mesures |

## Tests

```bash
docker compose build order-service spark-streaming
```
```bash
docker run --rm -v "$PWD:/repo:ro" -w /repo -e OTEL_SDK_DISABLED=true --entrypoint sh market-order-service -c "pip install -q --target /tmp/l pyyaml && PYTHONPATH=/tmp/l python -m unittest discover -s services/tests"
```
```bash
docker run --rm -v "$PWD/Streaming/spark:/t:ro" -w /t --entrypoint python3 market/spark -m unittest discover -p "test_*.py"
```

Les tests Java (`mvn test` dans chaque service) lancent de vraies bases avec Testcontainers. Tout est rejoué par GitHub Actions à chaque pull request.
