#!/usr/bin/env bash
# Lance toute la plateforme Zando. Crée les mots de passe et les clés au premier lancement.
set -euo pipefail
cd "$(dirname "$0")"

secret() { openssl rand -hex 16; }

if [ ! -f .env ]; then
  echo "Premier lancement : création du fichier .env (mots de passe aléatoires, jamais envoyés sur GitHub)"
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ "$line" == *=GENERATE ]]; then echo "${line%GENERATE}$(secret)"; else echo "$line"; fi
  done < .env.example > .env
  chmod 600 .env
fi

# Réglages ajoutés depuis la création du .env : on les complète, sans toucher aux autres.
while IFS= read -r line || [ -n "$line" ]; do
  if [[ "$line" =~ ^([A-Z0-9_]+)= ]] && ! grep -q "^${BASH_REMATCH[1]}=" .env; then
    if [[ "$line" == *=GENERATE ]]; then line="${line%GENERATE}$(secret)"; fi
    echo "$line" >> .env
  fi
done < .env.example

if [ ! -f secrets/jwt/private.pem ]; then
  echo "Création des clés qui signent les jetons de connexion"
  mkdir -p secrets/jwt
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets/jwt/private.pem 2>/dev/null
  openssl pkey -in secrets/jwt/private.pem -pubout -out secrets/jwt/public.pem
fi

docker compose up -d --build --remove-orphans

echo "Attente du site..."
for _ in $(seq 1 90); do
  if curl -fsS http://localhost/health >/dev/null 2>&1; then break; fi
  sleep 2
done

cat <<TXT

Zando est lancé.
  Site        http://localhost
$(ip=$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | cut -d" " -f1) || true; [ -n "${ip:-}" ] && echo "  Téléphone   http://$ip (adresse du serveur à donner à l'application)")
  Grafana     http://localhost:3001
  SMS reçus   http://localhost:8091
  Comptes     admin@  catalogue@  analyste@  logistique@  client@market.example
  Mot de passe : $(grep '^DEMO_PASSWORD=' .env | cut -d= -f2)

Arrêter sans perdre les données : docker compose stop
TXT
