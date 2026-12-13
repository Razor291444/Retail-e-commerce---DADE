#!/usr/bin/env sh
# Sauvegarde PostgreSQL + MongoDB + Data Lake dans backups/<date>/
set -eu
cd "$(dirname "$0")/../.."
DIR="backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DIR"

docker compose exec -T postgres pg_dump -U remarket -d remarket -Fc > "$DIR/postgres.dump"
docker compose exec -T mongodb sh -c 'mongodump -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db "$MONGO_DB" --archive --gzip' > "$DIR/mongo.archive.gz"
tar -czf "$DIR/datalake.tar.gz" -C Storage datalake

echo "Sauvegarde terminée : $DIR"
ls -lh "$DIR"