#!/usr/bin/env bash
# Sauvegarde PostgreSQL + MongoDB + Data Lake dans backups/<date>/
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077      # la sauvegarde contient des données personnelles : lisible par vous seul
DIR="backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DIR"

docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$DIR/postgres.dump"
docker compose exec -T mongodb sh -c 'mongodump -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db "$MONGO_DB" --archive --gzip --quiet' > "$DIR/mongo.archive.gz"
docker run --rm -v market_lake-data:/lake:ro postgres:16-alpine tar -cf - -C /lake . > "$DIR/datalake.tar"

echo "Sauvegarde terminée : $DIR"
ls -lh "$DIR"
