-- Moindre privilège : chaque rôle ne voit que son schéma.
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"DBNAME" TO orders_svc, inventory_svc, payments_svc, auth_svc, analytics_svc, lake_svc;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

GRANT USAGE ON SCHEMA orders TO orders_svc;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA orders TO orders_svc;   -- pas de DELETE : une commande ne s'efface pas
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA orders TO orders_svc;
REVOKE EXECUTE ON FUNCTION orders.ensure_month_partition(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION orders.ensure_month_partition(DATE) TO orders_svc;
ALTER ROLE orders_svc SET search_path = orders;

GRANT USAGE ON SCHEMA inventory TO inventory_svc;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA inventory TO inventory_svc;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA inventory TO inventory_svc;
ALTER ROLE inventory_svc SET search_path = inventory;

ALTER ROLE payments_svc SET search_path = payments;
ALTER ROLE auth_svc SET search_path = auth;

GRANT USAGE ON SCHEMA analytics TO analytics_svc;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA analytics TO analytics_svc;
GRANT USAGE ON SCHEMA lake TO analytics_svc;
GRANT SELECT ON ALL TABLES IN SCHEMA lake TO analytics_svc;
GRANT INSERT ON lake.run_requests TO analytics_svc;

-- Le traitement batch lit les schémas métier en LECTURE SEULE. Il n'a aucun accès à auth.
GRANT USAGE ON SCHEMA lake TO lake_svc;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA lake TO lake_svc;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA lake TO lake_svc;
GRANT USAGE ON SCHEMA orders, inventory, analytics TO lake_svc;
GRANT SELECT ON orders.customers, orders.orders, orders.order_items TO lake_svc;
GRANT SELECT ON inventory.warehouse, inventory.stock, inventory.reservations TO lake_svc;
GRANT SELECT ON analytics.sales_per_minute TO lake_svc;
-- payments appartient à payments_svc (Flyway) : on donne la lecture aux tables futures et existantes.
GRANT USAGE ON SCHEMA payments TO lake_svc;
ALTER DEFAULT PRIVILEGES FOR ROLE payments_svc IN SCHEMA payments GRANT SELECT ON TABLES TO lake_svc;
GRANT SELECT ON ALL TABLES IN SCHEMA payments TO lake_svc;
