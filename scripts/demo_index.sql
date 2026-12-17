-- Effet des index et des partitions : docker compose exec -T postgres psql -U remarket -d remarket < scripts/demo_index.sql
-- Les index sont retirés dans une transaction annulée à la fin : rien n'est modifié.
ANALYZE orders.orders; ANALYZE orders.order_items;
\echo '=== 1. Commandes d un client, AVEC index'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT id, status, total_cents FROM orders.orders WHERE customer_id = 42 ORDER BY created_at DESC LIMIT 25;
\echo '=== 2. Ventes d un produit, AVEC index'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT sum(quantity) FROM orders.order_items WHERE product_id = 2500;
BEGIN;
SET LOCAL lock_timeout = '3s';
DROP INDEX orders.idx_orders_customer_created;
DROP INDEX orders.idx_order_items_product;
\echo '=== 1. Commandes d un client, SANS index'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT id, status, total_cents FROM orders.orders WHERE customer_id = 42 ORDER BY created_at DESC LIMIT 25;
\echo '=== 2. Ventes d un produit, SANS index'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT sum(quantity) FROM orders.order_items WHERE product_id = 2500;
ROLLBACK;
\echo '=== 3. Chiffre d affaires des 7 derniers jours : seules les partitions utiles sont lues'
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) SELECT sum(total_cents) FROM orders.orders WHERE created_at >= now() - interval '7 days' AND status IN ('PAID','PREPARING','DELIVERED');
