-- Après une panne, tout doit valoir 0 : docker compose exec -T postgres psql -U remarket -d remarket < scripts/verifier_coherence.sql
-- Lecture entre schémas réservée à ce contrôle d'administrateur : aucun service n'a ce droit.
SELECT 'commandes bloquées depuis plus de 2 minutes' AS controle, count(*) AS anomalies
FROM orders.orders WHERE status = 'PENDING' AND created_at < now() - interval '2 minutes'
UNION ALL SELECT 'stock resté réservé pour une commande annulée', count(*)
FROM inventory.reservations r JOIN orders.orders o ON o.id = r.order_id
WHERE r.status = 'RESERVED' AND o.status IN ('CANCELLED', 'PAYMENT_FAILED')
UNION ALL SELECT 'commandes payées sans paiement', count(*)
FROM orders.orders o WHERE o.status IN ('PAID', 'PREPARING', 'DELIVERED')
  AND NOT EXISTS (SELECT 1 FROM payments.payments p WHERE p.order_id = o.payment_reference AND p.status = 'paid')
UNION ALL SELECT 'clients débités pour une commande annulée', count(*)
FROM payments.payments p JOIN orders.orders o ON o.payment_reference = p.order_id
WHERE p.status = 'paid' AND o.status IN ('CANCELLED', 'PAYMENT_FAILED')
UNION ALL SELECT 'commandes débitées deux fois', count(*)
FROM (SELECT order_id FROM payments.payments WHERE status = 'paid' GROUP BY order_id HAVING count(*) > 1) d;
