from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from typing import Annotated, Any

import psycopg
from fastapi import FastAPI, HTTPException, Path, Query
from pydantic import BaseModel, Field, model_validator

from common.messaging import EventRuntime, KafkaOutboxRuntime
from common.observability import configure_observability

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://remarket:remarket@localhost:5432/remarket")
RABBITMQ_URL = os.getenv("RABBITMQ_URL", "amqp://remarket:change_me@localhost:5672/%2F")
KAFKA_BOOTSTRAP_SERVERS = os.getenv(
    "KAFKA_BOOTSTRAP_SERVERS", "localhost:29092"
)


class CreateStockRequest(BaseModel):
    product_id: int = Field(gt=0, le=2_147_483_647)
    warehouse_id: int = Field(gt=0, le=2_147_483_647)
    quantity: int = Field(ge=0, le=2_147_483_647)
    reorder_threshold: int = Field(default=10, ge=0, le=2_147_483_647)


class ReplaceStockRequest(BaseModel):
    quantity: int = Field(ge=0, le=2_147_483_647)
    reorder_threshold: int = Field(default=10, ge=0, le=2_147_483_647)


class PatchStockRequest(BaseModel):
    quantity: int | None = Field(default=None, ge=0, le=2_147_483_647)
    reorder_threshold: int | None = Field(default=None, ge=0, le=2_147_483_647)

    @model_validator(mode="after")
    def has_changes(self) -> PatchStockRequest:
        if (
            "quantity" in self.model_fields_set and self.quantity is None
        ) or (
            "reorder_threshold" in self.model_fields_set and self.reorder_threshold is None
        ):
            raise ValueError("Stock fields cannot be null")
        if self.quantity is None and self.reorder_threshold is None:
            raise ValueError("At least one stock field must be provided")
        return self


class LegacyStockRequest(BaseModel):
    product_id: int = Field(gt=0, le=2_147_483_647)
    quantity: int = Field(gt=0, le=2_147_483_647)
    warehouse_id: int | None = Field(default=None, gt=0, le=2_147_483_647)


class ReservationRequest(BaseModel):
    order_id: int = Field(gt=0, le=9_223_372_036_854_775_807)
    product_id: int = Field(gt=0, le=2_147_483_647)
    quantity: int = Field(gt=0, le=2_147_483_647)
    warehouse_id: int | None = Field(default=None, gt=0, le=2_147_483_647)


def _stock_dict(row: tuple[Any, ...]) -> dict[str, Any]:
    product_id, warehouse_id, quantity, reserved, threshold, updated_at = row
    return {
        "product_id": product_id,
        "warehouse_id": warehouse_id,
        "quantity": quantity,
        "reserved_quantity": reserved,
        "available_quantity": quantity - reserved,
        "reorder_threshold": threshold,
        "updated_at": updated_at,
    }


def _insert_outbox(conn: psycopg.Connection, event_type: str, order_id: int, payload: dict[str, Any]) -> None:
    conn.execute(
        """
        INSERT INTO inventory.outbox(aggregate_type,aggregate_id,event_type,payload)
        VALUES ('order',%s,%s,%s::jsonb)
        """,
        (str(order_id), event_type, json.dumps(payload)),
    )


def _insert_stock_kafka_event(
    conn: psycopg.Connection,
    product_id: int,
    warehouse_id: int,
    quantity: int,
    reserved_quantity: int,
    reorder_threshold: int,
) -> None:
    payload = {
        "product_id": product_id,
        "warehouse_id": warehouse_id,
        "quantity": quantity,
        "reserved_quantity": reserved_quantity,
        "available_quantity": quantity - reserved_quantity,
        "reorder_threshold": reorder_threshold,
    }
    conn.execute(
        """
        INSERT INTO inventory.kafka_outbox(topic,message_key,event_type,payload)
        VALUES ('inventory-events',%s,'stock_updated',%s::jsonb)
        """,
        (str(warehouse_id), json.dumps(payload)),
    )


def _reserve_for_order(
    conn: psycopg.Connection,
    order_id: int,
    items: list[dict[str, int]],
    warehouse_id: int | None = None,
) -> list[dict[str, int]] | None:
    conn.execute("SELECT pg_advisory_xact_lock(%s::bigint)", (order_id,))
    requested: dict[int, int] = {}
    for item in items:
        product_id = item["product_id"]
        requested[product_id] = requested.get(product_id, 0) + item["quantity"]

    existing = conn.execute(
        """
        SELECT product_id,warehouse_id,quantity,status
        FROM inventory.reservations WHERE order_id=%s
        ORDER BY product_id,warehouse_id FOR UPDATE
        """,
        (order_id,),
    ).fetchall()
    if existing:
        if any(row[3] != "RESERVED" for row in existing):
            raise HTTPException(409, "Reservation for this order is no longer active")
        reserved_by_product: dict[int, int] = {}
        for product_id, _, quantity, _ in existing:
            reserved_by_product[product_id] = reserved_by_product.get(product_id, 0) + quantity
        if reserved_by_product != requested or (
            warehouse_id is not None and any(row[1] != warehouse_id for row in existing)
        ):
            raise HTTPException(409, "Order reservation already exists with different quantities")
        return [
            {"product_id": product_id, "warehouse_id": warehouse_id, "quantity": quantity}
            for product_id, warehouse_id, quantity, _ in existing
        ]

    plans: list[tuple[int, int, int]] = []
    for product_id in sorted(requested):
        remaining = requested[product_id]
        if warehouse_id is None:
            stock_rows = conn.execute(
                """
                SELECT warehouse_id,quantity,reserved_quantity
                FROM inventory.stock
                WHERE product_id=%s
                ORDER BY warehouse_id
                FOR UPDATE
                """,
                (product_id,),
            ).fetchall()
        else:
            stock_rows = conn.execute(
                """
                SELECT warehouse_id,quantity,reserved_quantity
                FROM inventory.stock
                WHERE product_id=%s AND warehouse_id=%s
                FOR UPDATE
                """,
                (product_id, warehouse_id),
            ).fetchall()
        for allocated_warehouse_id, quantity, reserved in stock_rows:
            allocation = min(remaining, quantity - reserved)
            if allocation > 0:
                plans.append((product_id, allocated_warehouse_id, allocation))
                remaining -= allocation
            if remaining == 0:
                break
        if remaining:
            return None

    for product_id, warehouse_id, quantity in plans:
        conn.execute(
            """
            UPDATE inventory.stock
            SET reserved_quantity=reserved_quantity+%s,updated_at=now()
            WHERE product_id=%s AND warehouse_id=%s
            """,
            (quantity, product_id, warehouse_id),
        )
        current_stock = conn.execute(
            """
            SELECT quantity,reserved_quantity,reorder_threshold
            FROM inventory.stock WHERE product_id=%s AND warehouse_id=%s
            """,
            (product_id, warehouse_id),
        ).fetchone()
        _insert_stock_kafka_event(
            conn,
            product_id,
            warehouse_id,
            current_stock[0],
            current_stock[1],
            current_stock[2],
        )
        conn.execute(
            """
            INSERT INTO inventory.reservations(order_id,product_id,warehouse_id,quantity)
            VALUES (%s,%s,%s,%s)
            """,
            (order_id, product_id, warehouse_id, quantity),
        )
    return [
        {"product_id": product_id, "warehouse_id": warehouse_id, "quantity": quantity}
        for product_id, warehouse_id, quantity in plans
    ]


def _release_order_reservations(conn: psycopg.Connection, order_id: int, confirm: bool) -> None:
    reservations = conn.execute(
        """
        SELECT product_id,warehouse_id,quantity
        FROM inventory.reservations
        WHERE order_id=%s AND status='RESERVED'
        ORDER BY product_id,warehouse_id FOR UPDATE
        """,
        (order_id,),
    ).fetchall()
    for product_id, warehouse_id, quantity in reservations:
        if confirm:
            conn.execute(
                """
                UPDATE inventory.stock
                SET quantity=quantity-%s,reserved_quantity=reserved_quantity-%s,updated_at=now()
                WHERE product_id=%s AND warehouse_id=%s
                """,
                (quantity, quantity, product_id, warehouse_id),
            )
            status = "CONFIRMED"
        else:
            conn.execute(
                """
                UPDATE inventory.stock
                SET reserved_quantity=reserved_quantity-%s,updated_at=now()
                WHERE product_id=%s AND warehouse_id=%s
                """,
                (quantity, product_id, warehouse_id),
            )
            status = "RELEASED"
        current_stock = conn.execute(
            """
            SELECT quantity,reserved_quantity,reorder_threshold
            FROM inventory.stock WHERE product_id=%s AND warehouse_id=%s
            """,
            (product_id, warehouse_id),
        ).fetchone()
        _insert_stock_kafka_event(
            conn,
            product_id,
            warehouse_id,
            current_stock[0],
            current_stock[1],
            current_stock[2],
        )
        conn.execute(
            """
            UPDATE inventory.reservations SET status=%s,updated_at=now()
            WHERE order_id=%s AND product_id=%s AND warehouse_id=%s AND status='RESERVED'
            """,
            (status, order_id, product_id, warehouse_id),
        )


def _handle_inventory_event(event: dict[str, Any]) -> None:
    event_type = event["event_type"]
    payload = event["payload"]
    order_id = int(payload["order_id"])

    with psycopg.connect(DATABASE_URL) as conn:
        inserted = conn.execute(
            """
            INSERT INTO inventory.inbox(message_id) VALUES (%s)
            ON CONFLICT DO NOTHING
            RETURNING message_id
            """,
            (event["event_id"],),
        ).fetchone()
        if not inserted:
            return

        if event_type == "order.created":
            allocations = _reserve_for_order(conn, order_id, payload["items"])
            if allocations is None:
                _insert_outbox(
                    conn,
                    "inventory.reservation_failed",
                    order_id,
                    {"order_id": order_id, "reason": "INSUFFICIENT_STOCK"},
                )
            else:
                _insert_outbox(
                    conn,
                    "inventory.reserved",
                    order_id,
                    {"order_id": order_id, "allocations": allocations},
                )
        elif event_type == "order.cancelled":
            _release_order_reservations(conn, order_id, confirm=False)
        elif event_type == "payment.succeeded":
            _release_order_reservations(conn, order_id, confirm=True)
        elif event_type == "payment.failed":
            _release_order_reservations(conn, order_id, confirm=False)


event_runtime = EventRuntime(
    database_url=DATABASE_URL,
    rabbitmq_url=RABBITMQ_URL,
    outbox_table="inventory.outbox",
    queue_name="inventory.saga",
    routing_keys=("order.created", "order.cancelled", "payment.succeeded", "payment.failed"),
    handler=_handle_inventory_event,
)
kafka_runtime = KafkaOutboxRuntime(
    database_url=DATABASE_URL,
    bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
    outbox_table="inventory.kafka_outbox",
    source="inventory-service",
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    event_runtime.start()
    kafka_runtime.start()
    try:
        yield
    finally:
        kafka_runtime.stop()
        event_runtime.stop()


app = FastAPI(title="ReMarket Inventory", lifespan=lifespan)
configure_observability(app, "inventory-service")



class WarehouseChange(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    city: str | None = None
    capacity_units: int = Field(gt=0)


@app.get("/health")
def health():
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "inventory"}


@app.get("/api/inventory")
def list_stock(
    product_id: int | None = Query(default=None, gt=0),
    product_ids: list[int] | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    if product_ids is not None and (
        not product_ids or any(value <= 0 for value in product_ids)
    ):
        raise HTTPException(422, "product_ids must contain positive product IDs")
    if product_id is not None and product_ids is not None:
        raise HTTPException(422, "Use product_id or product_ids, not both")
    with psycopg.connect(DATABASE_URL) as conn:
        count = conn.execute(
            """
            SELECT COUNT(*) FROM inventory.stock
            WHERE (%s::integer IS NULL OR product_id=%s::integer)
              AND (%s::integer[] IS NULL OR product_id=ANY(%s::integer[]))
            """,
            (product_id, product_id, product_ids, product_ids),
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT product_id,warehouse_id,quantity,reserved_quantity,reorder_threshold,updated_at
            FROM inventory.stock
            WHERE (%s::integer IS NULL OR product_id=%s::integer)
              AND (%s::integer[] IS NULL OR product_id=ANY(%s::integer[]))
            ORDER BY product_id,warehouse_id
            LIMIT %s OFFSET %s
            """,
            (product_id, product_id, product_ids, product_ids, limit, offset),
        ).fetchall()
    return {
        "items": [_stock_dict(row) for row in rows],
        "total": count,
        "limit": limit,
        "offset": offset,
    }


@app.get("/api/inventory/availability")
def list_product_availability(
    product_ids: list[int] = Query(min_length=1),
):
    if any(product_id <= 0 for product_id in product_ids):
        raise HTTPException(422, "product_ids must contain positive product IDs")
    with psycopg.connect(DATABASE_URL) as conn:
        rows = conn.execute(
            """
            SELECT product_id, SUM(quantity-reserved_quantity)::integer
            FROM inventory.stock
            WHERE product_id=ANY(%s::integer[])
            GROUP BY product_id
            """,
            (product_ids,),
        ).fetchall()
    return {
        "items": [
            {"product_id": row[0], "available_quantity": row[1]}
            for row in rows
        ]
    }


@app.get("/api/inventory/{product_id}")
def get_stock(product_id: Annotated[int, Path(gt=0, le=2_147_483_647)]):
    with psycopg.connect(DATABASE_URL) as conn:
        rows = conn.execute(
            """
            SELECT product_id,warehouse_id,quantity,reserved_quantity,reorder_threshold,updated_at
            FROM inventory.stock WHERE product_id=%s ORDER BY warehouse_id
            """,
            (product_id,),
        ).fetchall()
    if not rows:
        raise HTTPException(404, "Stock not found")
    locations = [_stock_dict(row) for row in rows]
    return {
        "product_id": product_id,
        "total_quantity": sum(row["quantity"] for row in locations),
        "available_quantity": sum(row["available_quantity"] for row in locations),
        "warehouses": locations,
    }


@app.get("/api/inventory/{product_id}/warehouses/{warehouse_id}")
def get_stock_location(
    product_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
    warehouse_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
):
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute(
            """
            SELECT product_id,warehouse_id,quantity,reserved_quantity,reorder_threshold,updated_at
            FROM inventory.stock WHERE product_id=%s AND warehouse_id=%s
            """,
            (product_id, warehouse_id),
        ).fetchone()
    if not row:
        raise HTTPException(404, "Stock location not found")
    return _stock_dict(row)


def _upsert_stock(
    product_id: int,
    warehouse_id: int,
    quantity: int,
    reorder_threshold: int,
    create_only: bool = False,
) -> dict[str, Any]:
    with psycopg.connect(DATABASE_URL) as conn:
        if not conn.execute("SELECT 1 FROM inventory.warehouse WHERE id=%s", (warehouse_id,)).fetchone():
            raise HTTPException(404, "Warehouse not found")
        current = conn.execute(
            """
            SELECT reserved_quantity FROM inventory.stock
            WHERE product_id=%s AND warehouse_id=%s FOR UPDATE
            """,
            (product_id, warehouse_id),
        ).fetchone()
        if create_only and current:
            raise HTTPException(409, "Stock location already exists")
        if current and quantity < current[0]:
            raise HTTPException(409, "Quantity cannot be lower than reserved stock")
        if create_only:
            row = conn.execute(
                """
                INSERT INTO inventory.stock(product_id,warehouse_id,quantity,reorder_threshold)
                VALUES (%s,%s,%s,%s)
                ON CONFLICT(product_id,warehouse_id) DO NOTHING
                RETURNING product_id,warehouse_id,quantity,reserved_quantity,reorder_threshold,updated_at
                """,
                (product_id, warehouse_id, quantity, reorder_threshold),
            ).fetchone()
            if not row:
                raise HTTPException(409, "Stock location already exists")
        else:
            row = conn.execute(
                """
                INSERT INTO inventory.stock(product_id,warehouse_id,quantity,reorder_threshold)
                VALUES (%s,%s,%s,%s)
                ON CONFLICT(product_id,warehouse_id) DO UPDATE
                SET quantity=EXCLUDED.quantity,reorder_threshold=EXCLUDED.reorder_threshold,updated_at=now()
                RETURNING product_id,warehouse_id,quantity,reserved_quantity,reorder_threshold,updated_at
                """,
                (product_id, warehouse_id, quantity, reorder_threshold),
            ).fetchone()
        _insert_stock_kafka_event(
            conn,
            row[0],
            row[1],
            row[2],
            row[3],
            row[4],
        )
        conn.commit()
    return _stock_dict(row)


@app.post("/api/inventory", status_code=201)
def create_stock(body: CreateStockRequest):
    return _upsert_stock(
        body.product_id,
        body.warehouse_id,
        body.quantity,
        body.reorder_threshold,
        create_only=True,
    )


@app.put("/api/inventory/{product_id}/warehouses/{warehouse_id}")
def replace_stock_location(
    product_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
    warehouse_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
    body: ReplaceStockRequest,
):
    return _upsert_stock(product_id, warehouse_id, body.quantity, body.reorder_threshold)


@app.patch("/api/inventory/{product_id}/warehouses/{warehouse_id}")
def patch_stock_location(
    product_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
    warehouse_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
    body: PatchStockRequest,
):
    with psycopg.connect(DATABASE_URL) as conn:
        current = conn.execute(
            """
            SELECT quantity,reserved_quantity,reorder_threshold
            FROM inventory.stock
            WHERE product_id=%s AND warehouse_id=%s FOR UPDATE
            """,
            (product_id, warehouse_id),
        ).fetchone()
        if not current:
            raise HTTPException(404, "Stock location not found")
        quantity = body.quantity if body.quantity is not None else current[0]
        threshold = body.reorder_threshold if body.reorder_threshold is not None else current[2]
        if quantity < current[1]:
            raise HTTPException(409, "Quantity cannot be lower than reserved stock")
        row = conn.execute(
            """
            UPDATE inventory.stock
            SET quantity=%s,reorder_threshold=%s,updated_at=now()
            WHERE product_id=%s AND warehouse_id=%s
            RETURNING product_id,warehouse_id,quantity,reserved_quantity,reorder_threshold,updated_at
            """,
            (quantity, threshold, product_id, warehouse_id),
        ).fetchone()
        _insert_stock_kafka_event(
            conn,
            row[0],
            row[1],
            row[2],
            row[3],
            row[4],
        )
        conn.commit()
    return _stock_dict(row)


@app.delete("/api/inventory/{product_id}/warehouses/{warehouse_id}", status_code=204)
def delete_stock_location(
    product_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
    warehouse_id: Annotated[int, Path(gt=0, le=2_147_483_647)],
):
    with psycopg.connect(DATABASE_URL) as conn:
        current = conn.execute(
            """
            SELECT reserved_quantity FROM inventory.stock
            WHERE product_id=%s AND warehouse_id=%s FOR UPDATE
            """,
            (product_id, warehouse_id),
        ).fetchone()
        if not current:
            raise HTTPException(404, "Stock location not found")
        history = conn.execute(
            """
            SELECT 1 FROM inventory.reservations
            WHERE product_id=%s AND warehouse_id=%s LIMIT 1
            """,
            (product_id, warehouse_id),
        ).fetchone()
        if current[0] > 0 or history:
            raise HTTPException(409, "Stock locations with reservations must be retained for audit")
        conn.execute(
            "DELETE FROM inventory.stock WHERE product_id=%s AND warehouse_id=%s",
            (product_id, warehouse_id),
        )
        conn.commit()


@app.put("/api/inventory/{product_id}", deprecated=True)
def legacy_set_stock(product_id: int, body: LegacyStockRequest):
    if body.product_id != product_id:
        raise HTTPException(422, "product_id in body must match the path")
    warehouse_id = body.warehouse_id
    if warehouse_id is None:
        with psycopg.connect(DATABASE_URL) as conn:
            warehouse = conn.execute("SELECT id FROM inventory.warehouse ORDER BY id LIMIT 1").fetchone()
        if not warehouse:
            raise HTTPException(404, "No warehouse is configured")
        warehouse_id = warehouse[0]
    return _upsert_stock(product_id, warehouse_id, body.quantity, 10)


@app.post("/api/inventory/reserve", deprecated=True)
def reserve(body: ReservationRequest):
    requested = [{"product_id": body.product_id, "quantity": body.quantity}]
    with psycopg.connect(DATABASE_URL) as conn:
        allocations = _reserve_for_order(conn, body.order_id, requested, body.warehouse_id)
        if allocations is None:
            raise HTTPException(409, "Insufficient stock")
        _insert_outbox(
            conn,
            "inventory.reserved",
            body.order_id,
            {"order_id": body.order_id, "allocations": allocations},
        )
        conn.commit()
    return {"order_id": body.order_id, "allocations": allocations}
