<<<<<<< HEAD
import json
import os
import psycopg
import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
=======
from __future__ import annotations

import hashlib
import json
import os
from contextlib import asynccontextmanager
from typing import Annotated, Any, Literal

import psycopg
from fastapi import FastAPI, Header, HTTPException, Path, Query, Response
from pydantic import BaseModel, Field, model_validator

from common.messaging import EventRuntime
>>>>>>> feature/datalake

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://remarket:remarket@localhost:5432/remarket")
<<<<<<< HEAD
INVENTORY_URL = os.getenv("INVENTORY_URL", "http://localhost:8083")
PAYMENT_URL = os.getenv("PAYMENT_URL", "http://localhost:8085")
class Item(BaseModel):
    product_id: int
    quantity: int = Field(gt=0)
    unit_price_cents: int = Field(ge=0)
    product_name: str | None = None
class OrderRequest(BaseModel):
    customer_id: int
    items: list[Item] = Field(min_length=1)
=======
RABBITMQ_URL = os.getenv("RABBITMQ_URL", "amqp://remarket:change_me@localhost:5672/%2F")


class OrderItemInput(BaseModel):
    product_id: int = Field(gt=0, le=2_147_483_647)
    quantity: int = Field(gt=0, le=2_147_483_647)
    unit_price_cents: int = Field(ge=0, le=2_147_483_647)
    product_name: str | None = None


class CreateOrderRequest(BaseModel):
    customer_id: int = Field(gt=0, le=2_147_483_647)
    items: list[OrderItemInput] = Field(min_length=1)

    @model_validator(mode="after")
    def products_are_unique(self) -> CreateOrderRequest:
        product_ids = [item.product_id for item in self.items]
        if len(product_ids) != len(set(product_ids)):
            raise ValueError("An order cannot contain the same product more than once")
        return self


class OrderStatusUpdate(BaseModel):
    status: Literal["CANCELLED"]


OrderStatusFilter = Literal[
    "PENDING",
    "PAYMENT_PENDING",
    "PAID",
    "PREPARING",
    "PAYMENT_FAILED",
    "DELIVERED",
    "CANCELLED",
]


def _insert_outbox(conn: psycopg.Connection, event_type: str, payload: dict[str, Any]) -> None:
    conn.execute(
        """
        INSERT INTO orders.outbox(aggregate_type, aggregate_id, event_type, payload)
        VALUES ('order', %s, %s, %s::jsonb)
        """,
        (str(payload["order_id"]), event_type, json.dumps(payload)),
    )


def _insert_lake_event(conn: psycopg.Connection, event_type: str, payload: dict[str, Any]) -> None:
    conn.execute(
        "INSERT INTO orders.lake_outbox(event_type,payload) VALUES (%s,%s::jsonb)",
        (event_type, json.dumps(payload)),
    )


def _serialize_order(row: tuple[Any, ...]) -> dict[str, Any]:
    return dict(zip(("id", "customer_id", "status", "total_cents", "created_at"), row))


def _handle_saga_event(event: dict[str, Any]) -> None:
    event_id = event["event_id"]
    event_type = event["event_type"]
    payload = event["payload"]
    order_id = int(payload["order_id"])

    with psycopg.connect(DATABASE_URL) as conn:
        inserted = conn.execute(
            """
            INSERT INTO orders.inbox(message_id) VALUES (%s)
            ON CONFLICT DO NOTHING
            RETURNING message_id
            """,
            (event_id,),
        ).fetchone()
        if not inserted:
            return

        order = conn.execute(
            """
            SELECT id,customer_id,status,total_cents,created_at
            FROM orders.orders WHERE id=%s FOR UPDATE
            """,
            (order_id,),
        ).fetchone()
        if not order:
            raise RuntimeError(f"Order {order_id} referenced by {event_type} does not exist")

        order_data = _serialize_order((order[0], order[1], order[2], order[3], order[4]))
        if event_type == "inventory.reserved":
            if order[2] == "PENDING":
                conn.execute(
                    "UPDATE orders.orders SET status='PAYMENT_PENDING',updated_at=now() WHERE id=%s",
                    (order_id,),
                )
                _insert_outbox(
                    conn,
                    "payment.requested",
                    {
                        "order_id": order_id,
                        "amount_cents": order[3],
                        "idempotency_key": f"order-{order_id}",
                    },
                )
            elif order[2] == "CANCELLED":
                _insert_outbox(conn, "order.cancelled", {"order_id": order_id})
        elif event_type == "inventory.reservation_failed" and order[2] == "PENDING":
            conn.execute(
                "UPDATE orders.orders SET status='CANCELLED',updated_at=now() WHERE id=%s",
                (order_id,),
            )
            order_data["status"] = "CANCELLED"
            order_data["reason"] = payload.get("reason", "INSUFFICIENT_STOCK")
            _insert_lake_event(conn, "order.cancelled", order_data)
            _insert_outbox(conn, "order.cancelled", {"order_id": order_id})
        elif event_type == "payment.succeeded" and order[2] == "PAYMENT_PENDING":
            conn.execute(
                "UPDATE orders.orders SET status='PAID',updated_at=now() WHERE id=%s",
                (order_id,),
            )
            order_data["status"] = "PAID"
            _insert_lake_event(conn, "order.paid", order_data)
        elif event_type == "payment.failed" and order[2] == "PAYMENT_PENDING":
            conn.execute(
                "UPDATE orders.orders SET status='PAYMENT_FAILED',updated_at=now() WHERE id=%s",
                (order_id,),
            )
            order_data["status"] = "PAYMENT_FAILED"
            order_data["reason"] = payload.get("reason", "PAYMENT_FAILED")
            _insert_lake_event(conn, "order.payment_failed", order_data)


event_runtime = EventRuntime(
    database_url=DATABASE_URL,
    rabbitmq_url=RABBITMQ_URL,
    outbox_table="orders.outbox",
    queue_name="orders.saga",
    routing_keys=(
        "inventory.reserved",
        "inventory.reservation_failed",
        "payment.succeeded",
        "payment.failed",
    ),
    handler=_handle_saga_event,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    event_runtime.start()
    try:
        yield
    finally:
        event_runtime.stop()


app = FastAPI(title="ReMarket Orders", lifespan=lifespan)

>>>>>>> feature/datalake

@app.get("/health")
def health():
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "orders"}


@app.post("/api/orders", status_code=202)
def create_order(
    body: CreateOrderRequest,
    response: Response,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=255),
):
    total = sum(item.quantity * item.unit_price_cents for item in body.items)
<<<<<<< HEAD
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            for item in body.items:
                response = await client.post(f"{INVENTORY_URL}/api/inventory/reserve",
                                             json={"product_id": item.product_id, "quantity": item.quantity})
                if response.status_code >= 400: raise HTTPException(409, "Insufficient stock")
        with psycopg.connect(DATABASE_URL) as conn:
            if not conn.execute("SELECT 1 FROM orders.customers WHERE id=%s", (body.customer_id,)).fetchone():
                raise HTTPException(404, "Customer not found")
            order = conn.execute("""INSERT INTO orders.orders(customer_id,status,total_cents)
                                    VALUES (%s,'PENDING',%s) RETURNING id,customer_id,status,total_cents,created_at""",
                                 (body.customer_id, total)).fetchone()
            for item in body.items:
                conn.execute("""INSERT INTO orders.order_items
                                (order_id,order_created_at,product_id,product_name,quantity,unit_price_cents)
                                VALUES (%s,%s,%s,%s,%s,%s)""",
                             (order[0], order[4], item.product_id, item.product_name or f"Product {item.product_id}",
                              item.quantity, item.unit_price_cents))
            event = {
                "order_id": order[0],
                "customer_id": order[1],
                "status": order[2],
                "total_cents": order[3],
                "created_at": order[4].isoformat(),
                "items": [item.model_dump() for item in body.items],
            }
            conn.execute(
                "INSERT INTO orders.lake_outbox(event_type,payload) VALUES (%s,%s::jsonb)",
                ("order.created", json.dumps(event)),
            )
            conn.commit()
        async with httpx.AsyncClient(timeout=10) as client:
            payment = await client.post(f"{PAYMENT_URL}/api/payments", json={"order_id": order[0], "amount_cents": total})
        if payment.status_code >= 400: raise HTTPException(502, "Payment service failed")
        return dict(zip(("id","customer_id","status","total_cents","created_at"), order))
    except httpx.HTTPError as exc:
        raise HTTPException(502, "Dependent service unavailable") from exc
=======
    if total > 2_147_483_647:
        raise HTTPException(422, "Order total exceeds the supported range")
    request_hash = hashlib.sha256(
        json.dumps(body.model_dump(mode="json"), sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()

    with psycopg.connect(DATABASE_URL) as conn:
        inserted = conn.execute(
            """
            INSERT INTO orders.idempotency_keys(key,request_hash)
            VALUES (%s,%s)
            ON CONFLICT (key) DO NOTHING
            RETURNING key
            """,
            (idempotency_key, request_hash),
        ).fetchone()
        if not inserted:
            existing = conn.execute(
                "SELECT request_hash,order_id FROM orders.idempotency_keys WHERE key=%s",
                (idempotency_key,),
            ).fetchone()
            if not existing or existing[0] != request_hash:
                raise HTTPException(409, "Idempotency key was already used with a different request")
            if existing[1] is None:
                raise HTTPException(409, "The original request is still being processed")
            row = conn.execute(
                """
                SELECT id,customer_id,status,total_cents,created_at
                FROM orders.orders WHERE id=%s
                """,
                (existing[1],),
            ).fetchone()
            if not row:
                raise HTTPException(409, "The original order is no longer available")
            response.headers["Idempotent-Replay"] = "true"
            return {
                **_serialize_order(row),
                "status_url": f"/api/orders/{row[0]}",
            }

        if not conn.execute(
            "SELECT 1 FROM orders.customers WHERE id=%s",
            (body.customer_id,),
        ).fetchone():
            raise HTTPException(404, "Customer not found")

        order = conn.execute(
            """
            INSERT INTO orders.orders(customer_id,status,total_cents)
            VALUES (%s,'PENDING',%s)
            RETURNING id,customer_id,status,total_cents,created_at
            """,
            (body.customer_id, total),
        ).fetchone()
        items = [item.model_dump() for item in body.items]
        for item in items:
            conn.execute(
                """
                INSERT INTO orders.order_items
                    (order_id,order_created_at,product_id,product_name,quantity,unit_price_cents)
                VALUES (%s,%s,%s,%s,%s,%s)
                """,
                (
                    order[0],
                    order[4],
                    item["product_id"],
                    item["product_name"] or f"Product {item['product_id']}",
                    item["quantity"],
                    item["unit_price_cents"],
                ),
            )

        order_payload = {
            "order_id": order[0],
            "customer_id": order[1],
            "status": order[2],
            "total_cents": order[3],
            "created_at": order[4].isoformat(),
            "items": items,
        }
        _insert_outbox(conn, "order.created", order_payload)
        _insert_lake_event(conn, "order.created", order_payload)
        conn.execute(
            """
            UPDATE orders.idempotency_keys
            SET order_id=%s,response_status=202
            WHERE key=%s
            """,
            (order[0], idempotency_key),
        )
        conn.commit()

    response.headers["Idempotent-Replay"] = "false"
    return {
        **_serialize_order(order),
        "status_url": f"/api/orders/{order[0]}",
    }


@app.get("/api/orders")
def list_orders(
    customer_id: int | None = Query(default=None, gt=0, le=2_147_483_647),
    status: OrderStatusFilter | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    with psycopg.connect(DATABASE_URL) as conn:
        count = conn.execute(
            """
            SELECT COUNT(*) FROM orders.orders
            WHERE (%s IS NULL OR customer_id=%s) AND (%s IS NULL OR status=%s)
            """,
            (customer_id, customer_id, status, status),
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT id,customer_id,status,total_cents,created_at
            FROM orders.orders
            WHERE (%s IS NULL OR customer_id=%s) AND (%s IS NULL OR status=%s)
            ORDER BY created_at DESC,id DESC
            LIMIT %s OFFSET %s
            """,
            (customer_id, customer_id, status, status, limit, offset),
        ).fetchall()
    return {
        "items": [_serialize_order(row) for row in rows],
        "total": count,
        "limit": limit,
        "offset": offset,
    }

>>>>>>> feature/datalake

@app.get("/api/orders/{order_id}")
def get_order(
    order_id: Annotated[int, Path(gt=0, le=9_223_372_036_854_775_807)],
):
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute(
            """
            SELECT id,customer_id,status,total_cents,created_at
            FROM orders.orders WHERE id=%s
            """,
            (order_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Order not found")
        items = conn.execute(
            """
            SELECT product_id,product_name,quantity,unit_price_cents
            FROM orders.order_items WHERE order_id=%s AND order_created_at=%s
            ORDER BY id
            """,
            (row[0], row[4]),
        ).fetchall()
    result = _serialize_order(row)
    result["items"] = [
        dict(zip(("product_id", "product_name", "quantity", "unit_price_cents"), item))
        for item in items
    ]
    return result


def _cancel_order(order_id: int) -> tuple[Any, ...]:
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute(
            """
            SELECT id,customer_id,status,total_cents,created_at
            FROM orders.orders WHERE id=%s FOR UPDATE
            """,
            (order_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Order not found")
        if row[2] == "CANCELLED":
            return row
        if row[2] != "PENDING":
            raise HTTPException(409, "Only PENDING orders can be cancelled")

        updated = conn.execute(
            """
            UPDATE orders.orders SET status='CANCELLED',updated_at=now()
            WHERE id=%s
            RETURNING id,customer_id,status,total_cents,created_at
            """,
            (order_id,),
        ).fetchone()
        payload = {**_serialize_order(updated), "order_id": updated[0]}
        _insert_outbox(conn, "order.cancelled", {"order_id": order_id})
        _insert_lake_event(conn, "order.cancelled", payload)
        conn.commit()
        return updated


@app.patch("/api/orders/{order_id}")
def update_order(
    order_id: Annotated[int, Path(gt=0, le=9_223_372_036_854_775_807)],
    body: OrderStatusUpdate,
):
    if body.status != "CANCELLED":
        raise HTTPException(422, "Order content is immutable; only cancellation is supported")
    return _serialize_order(_cancel_order(order_id))


@app.delete("/api/orders/{order_id}", status_code=204)
def delete_order(
    order_id: Annotated[int, Path(gt=0, le=9_223_372_036_854_775_807)],
):
    _cancel_order(order_id)
    return Response(status_code=204)
