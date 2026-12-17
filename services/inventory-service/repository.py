"""Accès aux données du schéma inventory. Les lignes sont toujours verrouillées dans le même ordre
(produit, entrepôt) : deux commandes simultanées ne peuvent ni se bloquer, ni vendre le même article."""
from __future__ import annotations

import uuid
import logging
from typing import Any

from prometheus_client import Gauge

from common.database import pool
from common.messaging import enqueue

OUTBOX, TOPIC = "inventory.kafka_outbox", "inventory-events"
DEFAULT_THRESHOLD = 10
LOG = logging.getLogger("stock")
PRODUCTS = Gauge("market_stock_products", "Produits en rupture ou sous leur seuil.", ("state",))


class StockError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _line(row: tuple) -> dict[str, Any]:
    product_id, warehouse_id, quantity, reserved, threshold, updated_at, warehouse = row
    available = quantity - reserved
    return {"product_id": product_id, "warehouse_id": warehouse_id, "warehouse_name": warehouse, "quantity": quantity,
            "reserved_quantity": reserved, "available_quantity": available, "reorder_threshold": threshold,
            "status": "RUPTURE" if available == 0 else "FAIBLE" if available <= threshold else "OK",
            "updated_at": updated_at.isoformat()}


LINE_COLUMNS = ("s.product_id, s.warehouse_id, s.quantity, s.reserved_quantity, s.reorder_threshold, s.updated_at, w.name "
                "FROM inventory.stock s JOIN inventory.warehouse w ON w.id = s.warehouse_id")


def _stock_event(conn, product_id: int, warehouse_id: int, correlation_id: str | None) -> None:
    quantity, reserved, threshold = conn.execute(
        "SELECT quantity, reserved_quantity, reorder_threshold FROM inventory.stock WHERE product_id = %s AND warehouse_id = %s",
        (product_id, warehouse_id)).fetchone()
    enqueue(conn, OUTBOX, TOPIC, warehouse_id, "stock_updated", {
        "product_id": product_id, "warehouse_id": warehouse_id, "quantity": quantity, "reserved_quantity": reserved,
        "available_quantity": quantity - reserved, "reorder_threshold": threshold}, correlation_id)


def reserve(order_id: int, items: dict[int, int], correlation_id: str | None = None) -> list[dict[str, int]]:
    """Réserve tous les produits ou aucun. Rejouable : un deuxième appel renvoie la même réservation."""
    with pool.connection() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(%s)", (order_id,))
        existing = conn.execute("SELECT product_id, warehouse_id, quantity, status FROM inventory.reservations "
                                "WHERE order_id = %s ORDER BY product_id, warehouse_id", (order_id,)).fetchall()
        if existing:
            if any(row[3] != "RESERVED" for row in existing):
                raise StockError(409, "RESERVATION_CLOSED", "Cette réservation est déjà terminée.")
            return [{"product_id": r[0], "warehouse_id": r[1], "quantity": r[2]} for r in existing]

        plan: list[tuple[int, int, int]] = []
        for product_id, wanted in sorted(items.items()):
            rows = conn.execute("SELECT warehouse_id, quantity - reserved_quantity FROM inventory.stock "
                                "WHERE product_id = %s ORDER BY warehouse_id FOR UPDATE", (product_id,)).fetchall()
            # Un seul colis si possible : on préfère l'entrepôt qui a toute la quantité.
            whole = next((w for w, free in rows if free >= wanted), None)
            if whole is not None:
                plan.append((product_id, whole, wanted))
                continue
            for warehouse_id, free in rows:
                take = min(wanted, free)
                if take > 0:
                    plan.append((product_id, warehouse_id, take))
                    wanted -= take
            if wanted > 0:
                raise StockError(409, "INSUFFICIENT_STOCK", f"Stock insuffisant pour le produit {product_id}.")

        for product_id, warehouse_id, quantity in plan:
            conn.execute("UPDATE inventory.stock SET reserved_quantity = reserved_quantity + %s, updated_at = now() "
                         "WHERE product_id = %s AND warehouse_id = %s", (quantity, product_id, warehouse_id))
            conn.execute("INSERT INTO inventory.reservations(order_id, product_id, warehouse_id, quantity) VALUES (%s, %s, %s, %s)",
                         (order_id, product_id, warehouse_id, quantity))
            _stock_event(conn, product_id, warehouse_id, correlation_id)
    return [{"product_id": p, "warehouse_id": w, "quantity": q} for p, w, q in plan]


def close_reservation(order_id: int, outcome: str, correlation_id: str | None = None) -> int:
    """CONFIRMED : le stock sort de l'entrepôt. RELEASED / EXPIRED : il redevient disponible. Rejouable."""
    with pool.connection() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(%s)", (order_id,))
        rows = conn.execute("SELECT product_id, warehouse_id, quantity, status FROM inventory.reservations "
                            "WHERE order_id = %s ORDER BY product_id, warehouse_id FOR UPDATE", (order_id,)).fetchall()
        active = [row for row in rows if row[3] == "RESERVED"]
        if outcome == "CONFIRMED" and not active:
            if rows and all(row[3] == "CONFIRMED" for row in rows):
                return 0
            raise StockError(409, "RESERVATION_NOT_ACTIVE", "Aucune réservation active pour cette commande.")
        for product_id, warehouse_id, quantity, _ in active:
            conn.execute("UPDATE inventory.stock SET reserved_quantity = reserved_quantity - %s, quantity = quantity - %s, "
                         "updated_at = now() WHERE product_id = %s AND warehouse_id = %s",
                         (quantity, quantity if outcome == "CONFIRMED" else 0, product_id, warehouse_id))
            conn.execute("UPDATE inventory.reservations SET status = %s, updated_at = now() "
                         "WHERE order_id = %s AND product_id = %s AND warehouse_id = %s",
                         (outcome, order_id, product_id, warehouse_id))
            _stock_event(conn, product_id, warehouse_id, correlation_id)
    return len(active)


def expire_reservations() -> bool:
    with pool.connection() as conn:
        orders = [row[0] for row in conn.execute(
            "SELECT DISTINCT order_id FROM inventory.reservations WHERE status = 'RESERVED' AND expires_at < now() LIMIT 50")]
    for order_id in orders:
        close_reservation(order_id, "EXPIRED")
    return len(orders) == 50


def set_stock(product_id: int, warehouse_id: int | None, quantity: int, threshold: int | None,
              correlation_id: str | None = None) -> dict[str, Any]:
    with pool.connection() as conn:
        if warehouse_id is None:
            row = conn.execute("SELECT warehouse_id FROM inventory.stock WHERE product_id = %s ORDER BY warehouse_id", (product_id,)).fetchall()
            if len(row) != 1:
                raise StockError(422, "WAREHOUSE_REQUIRED", "Précisez l'entrepôt.")
            warehouse_id = row[0][0]
        _upsert(conn, product_id, warehouse_id, quantity, threshold, correlation_id)
        return _line(conn.execute(f"SELECT {LINE_COLUMNS} WHERE s.product_id = %s AND s.warehouse_id = %s",
                                  (product_id, warehouse_id)).fetchone())


def restock(product_id: int, warehouse_id: int, quantity: int, threshold: int | None, correlation_id: str | None = None) -> dict[str, Any]:
    """Ajoute une livraison au stock. L'ajout est fait par la base : deux livraisons simultanées comptent toutes les deux."""
    with pool.connection() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext('warehouse'), %s)", (warehouse_id,))
        _check_capacity(conn, warehouse_id, quantity)
        if not conn.execute("UPDATE inventory.stock SET quantity = quantity + %s, reorder_threshold = COALESCE(%s, reorder_threshold), "
                            "updated_at = now() WHERE product_id = %s AND warehouse_id = %s",
                            (quantity, threshold, product_id, warehouse_id)).rowcount:
            raise StockError(404, "NOT_FOUND", "Ce produit n'est pas stocké dans cet entrepôt.")
        _stock_event(conn, product_id, warehouse_id, correlation_id)
        line = _line(conn.execute(f"SELECT {LINE_COLUMNS} WHERE s.product_id = %s AND s.warehouse_id = %s", (product_id, warehouse_id)).fetchone())
    LOG.info("stock_restocked", extra={"product_id": product_id, "warehouse_id": warehouse_id, "quantity": quantity})
    return line


def _upsert(conn, product_id: int, warehouse_id: int, quantity: int, threshold: int | None, correlation_id: str | None) -> None:
    if not conn.execute("SELECT 1 FROM inventory.warehouse WHERE id = %s", (warehouse_id,)).fetchone():
        raise StockError(404, "WAREHOUSE_NOT_FOUND", "Entrepôt inconnu.")
    current = conn.execute("SELECT reserved_quantity FROM inventory.stock WHERE product_id = %s AND warehouse_id = %s FOR UPDATE",
                           (product_id, warehouse_id)).fetchone()
    if current and quantity < current[0]:
        raise StockError(409, "STOCK_RESERVED", f"{current[0]} unité(s) sont déjà réservées par des commandes.")
    conn.execute(
        "INSERT INTO inventory.stock(product_id, warehouse_id, quantity, reorder_threshold) VALUES (%s, %s, %s, COALESCE(%s, %s)) "
        "ON CONFLICT (product_id, warehouse_id) DO UPDATE SET quantity = EXCLUDED.quantity, "
        "reorder_threshold = COALESCE(%s, inventory.stock.reorder_threshold), updated_at = now()",
        (product_id, warehouse_id, quantity, threshold, DEFAULT_THRESHOLD, threshold))
    _stock_event(conn, product_id, warehouse_id, correlation_id)


def handle_catalog_event(event: dict[str, Any]) -> None:
    """Saga « création de produit » : le produit ne devient vendable que si sa ligne de stock existe."""
    if event["event_type"] not in ("product_created", "product_deleted"):
        return
    payload, correlation_id = event["payload"], event.get("correlation_id")
    product_id = payload["product_id"]
    with pool.connection() as conn:
        if not conn.execute("INSERT INTO inventory.inbox(message_id) VALUES (%s) ON CONFLICT DO NOTHING RETURNING message_id",
                            (uuid.UUID(event["event_id"]),)).fetchone():
            return                          # événement déjà traité
        if event["event_type"] == "product_deleted":
            conn.execute("DELETE FROM inventory.stock s WHERE product_id = %s AND NOT EXISTS (SELECT 1 FROM "
                         "inventory.reservations r WHERE r.product_id = s.product_id AND r.warehouse_id = s.warehouse_id)", (product_id,))
            return
        initial = payload.get("initial_stock") or {}
        try:
            with conn.transaction():        # point de reprise : un refus n'efface pas l'inbox
                warehouse_id = initial.get("warehouse_id") or conn.execute(
                    "SELECT warehouse_id FROM inventory.v_warehouse_fill ORDER BY fill_rate_pct LIMIT 1").fetchone()[0]
                if not conn.execute("SELECT 1 FROM inventory.stock WHERE product_id = %s", (product_id,)).fetchone():
                    _check_capacity(conn, warehouse_id, int(initial.get("quantity") or 0))
                    _upsert(conn, product_id, warehouse_id, int(initial.get("quantity") or 0), initial.get("reorder_threshold"), correlation_id)
        except StockError as exc:
            enqueue(conn, OUTBOX, TOPIC, product_id, "stock_initialization_failed",
                    {"product_id": product_id, "reason": exc.message}, correlation_id)
        else:
            enqueue(conn, OUTBOX, TOPIC, product_id, "stock_initialized",
                    {"product_id": product_id, "warehouse_id": warehouse_id}, correlation_id)


def _check_capacity(conn, warehouse_id: int, quantity: int) -> None:
    row = conn.execute("SELECT capacity_units - stored_units, name FROM inventory.v_warehouse_fill WHERE warehouse_id = %s",
                       (warehouse_id,)).fetchone()
    if row is None:
        raise StockError(404, "WAREHOUSE_NOT_FOUND", "Entrepôt inconnu.")
    if quantity > row[0]:
        raise StockError(409, "WAREHOUSE_FULL", f"{row[1]} n'a plus que {row[0]} places.")


AVAILABLE = "s.quantity - s.reserved_quantity"
STATES = {"out": f" AND {AVAILABLE} = 0", "low": f" AND {AVAILABLE} > 0 AND {AVAILABLE} <= s.reorder_threshold",
          "tension": f" AND {AVAILABLE} <= s.reorder_threshold", "ok": f" AND {AVAILABLE} > s.reorder_threshold"}


def search(product_ids: list[int] | None, warehouse_id: int | None, state: str | None, limit: int, offset: int) -> dict[str, Any]:
    where = ("WHERE (%(ids)s::int[] IS NULL OR s.product_id = ANY(%(ids)s)) AND (%(warehouse)s::int IS NULL OR s.warehouse_id = %(warehouse)s)"
             + STATES.get(state or "", ""))
    order = "s.quantity - s.reserved_quantity, s.product_id" if state else "s.product_id, s.warehouse_id"
    values = {"ids": product_ids, "warehouse": warehouse_id, "limit": limit, "offset": offset}
    with pool.connection() as conn:
        total = conn.execute(f"SELECT count(*) FROM inventory.stock s {where}", values).fetchone()[0]
        rows = conn.execute(f"SELECT {LINE_COLUMNS} {where} ORDER BY {order} LIMIT %(limit)s OFFSET %(offset)s", values).fetchall()
    return {"items": [_line(row) for row in rows], "total": total, "limit": limit, "offset": offset}


def product_stock(product_id: int) -> dict[str, Any] | None:
    page = search([product_id], None, None, 100, 0)
    if not page["items"]:
        return None
    return {"product_id": product_id, "available_quantity": sum(i["available_quantity"] for i in page["items"]),
            "quantity": sum(i["quantity"] for i in page["items"]), "warehouses": page["items"]}


def availability(product_ids: list[int]) -> list[dict[str, int]]:
    with pool.connection() as conn:
        rows = conn.execute("SELECT product_id, sum(quantity - reserved_quantity)::int FROM inventory.stock "
                            "WHERE product_id = ANY(%s) GROUP BY product_id", (product_ids,)).fetchall()
    return [{"product_id": r[0], "available_quantity": r[1]} for r in rows]


def summary() -> dict[str, Any]:
    """Un produit est en rupture quand il n'a plus rien de disponible, tous entrepôts confondus."""
    with pool.connection() as conn:
        products, out, low = conn.execute(
            "SELECT count(*), count(*) FILTER (WHERE available = 0), count(*) FILTER (WHERE available > 0 AND available <= threshold) "
            "FROM (SELECT sum(quantity - reserved_quantity) AS available, max(reorder_threshold) AS threshold "
            "      FROM inventory.stock GROUP BY product_id) p").fetchone()
        lines = conn.execute(f"SELECT count(*) FILTER (WHERE {AVAILABLE} = 0), count(*) FILTER (WHERE {AVAILABLE} > 0 AND "
                             f"{AVAILABLE} <= s.reorder_threshold), count(*) FROM inventory.stock s").fetchone()
    return {"products": products, "out_of_stock": out, "low_stock": low,
            "lines": {"out": lines[0], "low": lines[1], "total": lines[2]},
            "out_of_stock_rate_pct": round(100 * out / products, 2) if products else 0.0}


def warehouses() -> list[dict[str, Any]]:
    with pool.connection() as conn:
        rows = conn.execute("SELECT warehouse_id, name, city, capacity_units, stored_units, fill_rate_pct, status "
                            "FROM inventory.v_warehouse_fill ORDER BY warehouse_id").fetchall()
    return [{"id": r[0], "name": r[1], "city": r[2], "capacity_units": r[3], "stored_units": r[4],
             "fill_rate_pct": float(r[5]), "status": r[6]} for r in rows]


def set_capacity(warehouse_id: int, capacity: int) -> None:
    with pool.connection() as conn:
        stored = conn.execute("SELECT stored_units FROM inventory.v_warehouse_fill WHERE warehouse_id = %s", (warehouse_id,)).fetchone()
        if stored is None:
            raise StockError(404, "WAREHOUSE_NOT_FOUND", "Entrepôt inconnu.")
        if capacity < stored[0]:
            raise StockError(409, "CAPACITY_TOO_SMALL", f"{stored[0]} unités sont déjà stockées dans cet entrepôt.")
        conn.execute("UPDATE inventory.warehouse SET capacity_units = %s WHERE id = %s", (capacity, warehouse_id))


class WarehouseMonitor:
    """Publie le remplissage des entrepôts dans Kafka quand il change (clé = entrepôt)."""

    def __init__(self) -> None:
        self.last: dict[int, tuple] = {}

    def publish_changes(self) -> None:
        totals = summary()
        PRODUCTS.labels("out").set(totals["out_of_stock"])
        PRODUCTS.labels("low").set(totals["low_stock"])
        for warehouse in warehouses():
            state = (warehouse["stored_units"], warehouse["capacity_units"])
            if self.last.get(warehouse["id"]) == state:
                continue
            payload = {"warehouse_id": warehouse["id"], **{k: warehouse[k] for k in ("name", "capacity_units", "stored_units", "fill_rate_pct")}}
            with pool.connection() as conn:
                enqueue(conn, OUTBOX, TOPIC, warehouse["id"], "warehouse_capacity_updated", payload)
            self.last[warehouse["id"]] = state
