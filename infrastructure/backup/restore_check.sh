#!/usr/bin/env bash
# Restaure une sauvegarde dans des bases de TEST (restore_check), puis compare avec les bases en service.
set -euo pipefail
cd "$(dirname "$0")/../.."
DIR="${1:?usage : restore_check.sh backups/AAAAMMJJ-HHMMSS}"
started=$SECONDS
pg() { docker compose exec -T postgres sh -c "$1"; }
mongo() { docker compose exec -T mongodb sh -c "$1"; }
AUTH='-u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin'
cleanup() {
  pg 'dropdb -U "$POSTGRES_USER" --if-exists restore_check' || true
  mongo "mongosh $AUTH --quiet --eval 'db.getSiblingDB(\"restore_check\").dropDatabase()' >/dev/null" || true
}
trap cleanup EXIT
cleanup

pg 'createdb -U "$POSTGRES_USER" restore_check'
pg 'pg_restore -U "$POSTGRES_USER" -d restore_check --exit-on-error' < "$DIR/postgres.dump"
mongo "mongorestore $AUTH --archive --gzip --drop --nsFrom \"\$MONGO_DB.*\" --nsTo 'restore_check.*' --quiet" < "$DIR/mongo.archive.gz"

echo "Base en service, puis base restaurée (un écart = écrit après la sauvegarde) :"
for table in orders.customers orders.orders orders.order_items payments.payments inventory.stock; do
  echo "  $table : $(pg "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tAc 'SELECT count(*) FROM $table'") / $(pg "psql -U \"\$POSTGRES_USER\" -d restore_check -tAc 'SELECT count(*) FROM $table'")"
done
mongo "mongosh $AUTH --quiet --eval 'for (const n of [process.env.MONGO_DB, \"restore_check\"]) print(\"  produits \" + n + \" : \" + db.getSiblingDB(n).catalog.countDocuments())'"
echo "  fichiers du Data Lake dans l'archive : $(tar -tf "$DIR/datalake.tar" | wc -l | tr -d ' ')"
echo "Restauration vérifiée en $((SECONDS - started)) s. Les bases de test sont effacées."
