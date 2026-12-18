"""Accès aux données du schéma orders (aucun autre schéma n'est visible pour ce service)."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import unicodedata
import uuid
from datetime import timedelta
from typing import Any

from prometheus_client import Counter

from common.database import pool
from common.messaging import enqueue

OUTBOX, TOPIC = "orders.kafka_outbox", "orders-events"
# Plus court que la réservation du stock (15 min) : la commande est fermée avant que le stock ne soit rendu.
PAYMENT_WINDOW = timedelta(minutes=int(os.getenv("ORDER_PAYMENT_WINDOW_MINUTES", "10")))
LOG = logging.getLogger("orders")
ORDERS = Counter("market_orders_total", "Commandes passées par chaque statut.", ("status",))
for _status in ("CREATED", "AWAITING_PAYMENT", "PAID", "PAYMENT_FAILED", "CANCELLED", "PREPARING", "DELIVERED"):
    ORDERS.labels(_status)


class IdempotencyConflict(Exception):
    """La même clé a déjà servi pour une commande différente."""


def reference(order_id: int) -> str:
    return f"CMD-{order_id:06d}"


def request_hash(items: list[dict[str, int]], customer: Any) -> str:
    canonical = sorted((item["product_id"], item["quantity"]) for item in items)
    return hashlib.sha256(json.dumps([canonical, str(customer)]).encode()).hexdigest()


def find_by_key(key: uuid.UUID, body_hash: str) -> int | None:
    with pool.connection() as conn:
        row = conn.execute("SELECT request_hash, order_id FROM orders.idempotency_keys WHERE key = %s", (key,)).fetchone()
    if row and row[0] != body_hash:
        raise IdempotencyConflict
    return row[1] if row else None


def _customer(conn, subject: uuid.UUID, customer_id: int | None) -> int | None:
    if customer_id is not None:
        row = conn.execute("SELECT id FROM orders.customers WHERE id = %s", (customer_id,)).fetchone()
        return row[0] if row else None
    return conn.execute(
        "INSERT INTO orders.customers(name, auth_subject) VALUES ('Client application', %s) "
        "ON CONFLICT (auth_subject) DO UPDATE SET auth_subject = EXCLUDED.auth_subject RETURNING id", (subject,),
    ).fetchone()[0]


def create(subject: uuid.UUID, customer_id: int | None, key: uuid.UUID, body_hash: str,
           lines: list[dict[str, Any]], request_id: str) -> tuple[int | None, bool]:
    """Crée la commande, ses lignes et l'événement order_created dans UNE transaction. Renvoie (id, déjà créée)."""
    total = sum(line["quantity"] * line["unit_price_cents"] for line in lines)
    with pool.connection() as conn:
        inserted = conn.execute(
            "INSERT INTO orders.idempotency_keys(key, request_hash) VALUES (%s, %s) ON CONFLICT DO NOTHING RETURNING key",
            (key, body_hash)).fetchone()
        if not inserted:      # deux envois simultanés : le deuxième récupère la commande du premier
            stored, existing = conn.execute(
                "SELECT request_hash, order_id FROM orders.idempotency_keys WHERE key = %s", (key,)).fetchone()
            if stored != body_hash:
                raise IdempotencyConflict
            return existing, True
        customer = _customer(conn, subject, customer_id)
        if customer is None:
            conn.rollback()
            return None, False
        order_id, created_at, payment_reference = conn.execute(
            "INSERT INTO orders.orders(customer_id, total_cents) VALUES (%s, %s) RETURNING id, created_at, payment_reference",
            (customer, total)).fetchone()
        conn.cursor().executemany(
            "INSERT INTO orders.order_items(order_id, order_created_at, product_id, product_name, quantity, unit_price_cents) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            [(order_id, created_at, l["product_id"], l["name"], l["quantity"], l["unit_price_cents"]) for l in lines])
        conn.execute("UPDATE orders.idempotency_keys SET order_id = %s WHERE key = %s", (order_id, key))
        conn.execute("INSERT INTO orders.saga_steps(order_id, step, outcome) VALUES (%s, 'Commande créée', 'OK')", (order_id,))
        enqueue(conn, OUTBOX, TOPIC, order_id, "order_created", {
            "order_id": order_id, "payment_reference": str(payment_reference), "total_cents": total, "currency": "EUR",
            "items": _event_items(lines)}, request_id, created_at)
    ORDERS.labels("CREATED").inc()
    return order_id, False


def _event_items(lines: list[dict[str, Any]]) -> list[dict[str, int]]:
    return [{k: line[k] for k in ("product_id", "quantity", "unit_price_cents")} for line in lines]


def log_step(order_id: int, step: str, outcome: str, detail: str | None = None) -> None:
    with pool.connection() as conn:
        conn.execute("SET LOCAL synchronous_commit = off")      # simple journal : inutile d'attendre le disque
        conn.execute("INSERT INTO orders.saga_steps(order_id, step, outcome, detail) VALUES (%s, %s, %s, %s)",
                     (order_id, step, outcome, detail))


EVENT_BY_STATUS = {"PAID": "order_confirmed", "PAYMENT_FAILED": "order_failed", "CANCELLED": "order_cancelled",
                   "AWAITING_PAYMENT": "order_status_changed",
                   "PREPARING": "order_status_changed", "DELIVERED": "order_status_changed"}


def change_status(order_id: int, expected: str, new: str, reason: str | None = None, request_id: str | None = None) -> bool:
    """Change le statut et écrit l'événement ensemble. Faux si la commande n'est plus dans l'état attendu."""
    with pool.connection() as conn:
        row = conn.execute(
            "UPDATE orders.orders SET status = %s, failure_reason = %s, updated_at = now() "
            "WHERE id = %s AND status = %s RETURNING total_cents", (new, reason, order_id, expected)).fetchone()
        if row is None:
            return False
        payload: dict[str, Any] = {"order_id": order_id, "status": new}
        if new == "PAID":
            items = conn.execute("SELECT product_id, quantity, unit_price_cents FROM orders.order_items WHERE order_id = %s",
                                 (order_id,)).fetchall()
            payload |= {"total_cents": row[0], "currency": "EUR",
                        "items": [{"product_id": i[0], "quantity": i[1], "unit_price_cents": i[2]} for i in items]}
        elif reason:
            payload["reason"] = reason
        if new in EVENT_BY_STATUS:      # PENDING est un état de passage : pas d'événement
            enqueue(conn, OUTBOX, TOPIC, order_id, EVENT_BY_STATUS[new], payload, request_id)
            ORDERS.labels(new).inc()
    LOG.info("order_status_changed", extra={"order_id": order_id, "status": new, "reason": reason})
    return True


def get(order_id: int, subject: uuid.UUID | None = None, with_saga: bool = True) -> dict[str, Any] | None:
    with pool.connection() as conn:
        row = conn.execute(
            "SELECT o.id, o.status, o.total_cents, o.currency, o.created_at, o.updated_at, o.payment_reference, "
            "       o.failure_reason, c.id, c.name, c.auth_subject "
            "FROM orders.orders o JOIN orders.customers c ON c.id = o.customer_id "
            "WHERE o.id = %s AND (%s::uuid IS NULL OR c.auth_subject = %s)", (order_id, subject, subject)).fetchone()
        if row is None:
            return None
        items = conn.execute(
            "SELECT product_id, product_name, quantity, unit_price_cents FROM orders.order_items "
            "WHERE order_id = %s AND order_created_at = %s ORDER BY id", (order_id, row[4])).fetchall()
        steps = conn.execute("SELECT step, outcome, detail, created_at FROM orders.saga_steps WHERE order_id = %s ORDER BY id",
                             (order_id,)).fetchall() if with_saga else []
    return {
        "id": row[0], "reference": reference(row[0]), "status": row[1], "total_cents": row[2], "currency": row[3],
        "created_at": row[4].isoformat(), "updated_at": row[5].isoformat(), "payment_reference": str(row[6]),
        "failure_reason": row[7], "customer_id": row[8], "customer_name": row[9], "customer_subject": str(row[10]) if row[10] else None,
        "payment_deadline": (row[5] + PAYMENT_WINDOW).isoformat() if row[1] == "AWAITING_PAYMENT" else None,
        "items": [{"product_id": i[0], "product_name": i[1], "quantity": i[2], "unit_price_cents": i[3]} for i in items],
        "saga": [{"step": s[0], "outcome": s[1], "detail": s[2], "at": s[3].isoformat()} for s in steps],
    }


# « lea » doit trouver « Léa » : on compare sans majuscule ni accent.
PLAIN_NAME = "translate(lower(c.name), 'àâäçéèêëîïôöùûü', 'aaaceeeeiioouuu')"


def _plain(text: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(ch))


def search(subject: uuid.UUID | None, status: str | None, text: str | None, limit: int, offset: int) -> dict[str, Any]:
    clauses, values = ["true"], []
    if subject:
        clauses.append("c.auth_subject = %s")
        values.append(subject)
    if status:
        clauses.append("o.status = %s")
        values.append(status)
    if text:
        digits = text.upper().removeprefix("CMD-").lstrip("0")
        if digits.isdigit() and len(digits) < 19:
            clauses.append("o.id = %s")
            values.append(int(digits))
        else:
            clauses.append(f"{PLAIN_NAME} LIKE %s")
            values.append(f"%{_plain(text)}%")
    where = " AND ".join(clauses)
    source = "FROM orders.orders o JOIN orders.customers c ON c.id = o.customer_id"
    with pool.connection() as conn:
        total = conn.execute(f"SELECT count(*) {source} WHERE {where}", values).fetchone()[0]
        rows = conn.execute(
            f"SELECT o.id, o.status, o.total_cents, o.created_at, o.failure_reason, c.id, c.name, "
            f"  (SELECT sum(i.quantity) FROM orders.order_items i WHERE i.order_id = o.id AND i.order_created_at = o.created_at) "
            f"{source} WHERE {where} ORDER BY o.created_at DESC, o.id DESC LIMIT %s OFFSET %s", (*values, limit, offset)).fetchall()
    return {"total": total, "limit": limit, "offset": offset, "items": [{
        "id": r[0], "reference": reference(r[0]), "status": r[1], "total_cents": r[2], "created_at": r[3].isoformat(),
        "failure_reason": r[4], "customer_id": r[5], "customer_name": r[6], "items_count": int(r[7] or 0)} for r in rows]}


def save_customer(subject: uuid.UUID, name: str) -> dict[str, Any]:
    """Fiche du client connecté : créée à l'inscription, ou renommée."""
    with pool.connection() as conn:
        row = conn.execute("INSERT INTO orders.customers(name, auth_subject) VALUES (%s, %s) "
                           "ON CONFLICT (auth_subject) DO UPDATE SET name = EXCLUDED.name RETURNING id, name", (name, subject)).fetchone()
    return {"id": row[0], "name": row[1]}


def customers(text: str, limit: int) -> list[dict[str, Any]]:
    with pool.connection() as conn:
        rows = conn.execute(f"SELECT c.id, c.name FROM orders.customers c WHERE {PLAIN_NAME} LIKE %s ORDER BY c.name, c.id LIMIT %s",
                            (f"%{_plain(text)}%", limit)).fetchall()
    return [{"id": r[0], "name": r[1]} for r in rows]


def unfinished(older_than_seconds: int) -> list[int]:
    with pool.connection() as conn:
        rows = conn.execute("SELECT id FROM orders.orders WHERE status = 'PENDING' "
                            "AND updated_at < now() - make_interval(secs => %s) ORDER BY updated_at LIMIT 20",
                            (older_than_seconds,)).fetchall()
    return [r[0] for r in rows]


def unpaid() -> list[int]:
    """Commandes dont le délai de paiement est dépassé."""
    with pool.connection() as conn:
        rows = conn.execute("SELECT id FROM orders.orders WHERE status = 'AWAITING_PAYMENT' AND updated_at < now() - %s "
                            "ORDER BY updated_at LIMIT 50", (PAYMENT_WINDOW,)).fetchall()
    return [r[0] for r in rows]


def ensure_partitions() -> None:
    with pool.connection() as conn:
        conn.execute("SELECT orders.ensure_month_partition((now() + make_interval(months => m))::date) FROM generate_series(0, 3) m")
