#!/bin/sh
# Prépare la base unique « remarket » : un schéma et un rôle SQL par service.
# Rejouable : lancé à chaque démarrage par le conteneur db-init.
set -eu
for var in ORDERS_DB_PASSWORD INVENTORY_DB_PASSWORD PAYMENTS_DB_PASSWORD AUTH_DB_PASSWORD ANALYTICS_DB_PASSWORD LAKE_DB_PASSWORD; do
  eval "value=\${$var:-}"
  [ -n "$value" ] || { echo "Variable $var manquante : lancez ./start.sh pour créer le fichier .env" >&2; exit 1; }
done
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
run -v orders_pw="$ORDERS_DB_PASSWORD" -v inventory_pw="$INVENTORY_DB_PASSWORD" \
    -v payments_pw="$PAYMENTS_DB_PASSWORD" -v auth_pw="$AUTH_DB_PASSWORD" \
    -v analytics_pw="$ANALYTICS_DB_PASSWORD" -v lake_pw="$LAKE_DB_PASSWORD" \
    -f /init/01_roles.sql
for file in 02_orders 03_inventory 04_analytics 05_lake 06_grants; do
  run -f "/init/$file.sql"
done
echo "Base prête."
