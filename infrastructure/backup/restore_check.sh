#!/usr/bin/env sh
# Restaure une sauvegarde dans des bases de TEST et compare avec les bases en service.
set -eu
cd "$(dirname "$0")/../.."
DIR="${1:?usage: restore_check.sh backups/AAAAMMJJ-HHMMSS}"

echo "== PostgreSQL"
docker compose exec -T postgres sh -c 'dropdb -U remarket --if-exists restore_check && createdb -U remarket restore_check'
docker compose exec -T postgres pg_restore -U remarket -d restore_check --no-owner < "$DIR/postgres.dump" || true
for db in remarket restore_check; do
  printf "%s : clients=" "$db"
  docker compose exec -T postgres psql -U remarket -d "$db" -tAc "SELECT count(*) FROM orders.customers"
done

echo "== MongoDB"
docker compose exec -T mongodb sh -c 'mongorestore -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive --gzip --drop --nsFrom "$MONGO_DB.*" --nsTo "restore_check.*" --quiet' < "$DIR/mongo.archive.gz"
docker compose exec -T mongodb sh -c 'for db in "$MONGO_DB" restore_check; do printf "%s : produits=" "$db"; mongosh -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --quiet --eval "db.getSiblingDB(\"$db\").catalog.countDocuments()"; done'

echo "== Data Lake"
tar -tzf "$DIR/datalake.tar.gz" | wc -l | xargs echo "fichiers dans l'archive :"