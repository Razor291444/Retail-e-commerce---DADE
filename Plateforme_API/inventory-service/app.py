import json
import os

import psycopg
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field

from common.security import authorize, configure_json_logging, install_security

configure_json_logging()
app = FastAPI(title="ReMarket Inventory")
DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://remarket:remarket@localhost:5432/remarket"
)
install_security(app)

READ_ROLES = {"admin", "analyst", "logistics", "service_account"}
WRITE_ROLES = {"admin", "logistics"}
ORCHESTRATION_ROLES = {"admin", "service_account"}


class StockChange(BaseModel):
    product_id: int
    quantity: int = Field(gt=0)


class ReservationRequest(StockChange):
    order_id: int


class WarehouseChange(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    city: str | None = None
    capacity_units: int = Field(gt=0)


@app.get("/health")
def health():
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "inventory"}


@app.get("/api/inventory/{product_id}")
def get_stock(product_id: int, request: Request):
    authorize(request, READ_ROLES)
    with psycopg.connect(DATABASE_URL) as conn:
        rows = conn.execute(
            "SELECT product_id, warehouse_id, quantity, reserved_quantity "
            "FROM inventory.stock WHERE product_id=%s ORDER BY warehouse_id",
            (product_id,),
        ).fetchall()
    if not rows:
        raise HTTPException(404, "Stock not found")
    return {
        "product_id": product_id,
        "warehouses": [
            {
                "warehouse_id": row[1],
                "quantity": row[2],
                "available_quantity": row[2] - row[3],
            }
            for row in rows
        ],
        "quantity": sum(row[2] - row[3] for row in rows),
    }


@app.put("/api/inventory/{product_id}")
def set_stock(product_id: int, body: StockChange, request: Request):
    authorize(request, WRITE_ROLES)
    if body.product_id != product_id:
        raise HTTPException(400, "Product id does not match path")
    with psycopg.connect(DATABASE_URL) as conn:
        warehouse = conn.execute(
            "SELECT id FROM inventory.warehouse ORDER BY id LIMIT 1"
        ).fetchone()
        if not warehouse:
            warehouse = conn.execute(
                "INSERT INTO inventory.warehouse(name,capacity_units) "
                "VALUES ('default',100000) RETURNING id"
            ).fetchone()
        reserved = conn.execute(
            "SELECT reserved_quantity FROM inventory.stock "
            "WHERE product_id=%s AND warehouse_id=%s",
            (product_id, warehouse[0]),
        ).fetchone()
        if reserved and body.quantity < reserved[0]:
            raise HTTPException(409, "Quantity cannot be lower than reserved stock")
        row = conn.execute(
            "INSERT INTO inventory.stock(product_id,warehouse_id,quantity) "
            "VALUES (%s,%s,%s) ON CONFLICT(product_id,warehouse_id) "
            "DO UPDATE SET quantity=EXCLUDED.quantity,updated_at=now() "
            "RETURNING product_id,warehouse_id,quantity,reserved_quantity",
            (product_id, warehouse[0], body.quantity),
        ).fetchone()
        conn.commit()
    return {
        "product_id": row[0],
        "warehouse_id": row[1],
        "quantity": row[2],
        "available_quantity": row[2] - row[3],
    }


@app.post("/api/inventory/reserve")
def reserve(body: ReservationRequest, request: Request):
    authorize(request, ORCHESTRATION_ROLES)
    with psycopg.connect(DATABASE_URL) as conn:
        existing = conn.execute(
            "SELECT quantity,status,warehouse_id FROM inventory.reservations "
            "WHERE order_id=%s AND product_id=%s FOR UPDATE",
            (body.order_id, body.product_id),
        ).fetchone()
        if existing:
            if existing[0] != body.quantity:
                raise HTTPException(409, "Reservation already exists with another quantity")
            if existing[1] in {"RESERVED", "CONFIRMED"}:
                return {
                    "order_id": body.order_id,
                    "product_id": body.product_id,
                    "warehouse_id": existing[2],
                    "quantity": body.quantity,
                    "status": existing[1],
                }
            raise HTTPException(409, "Reservation is no longer active")
        stock = conn.execute(
            "SELECT warehouse_id FROM inventory.stock "
            "WHERE product_id=%s AND quantity-reserved_quantity >= %s "
            "ORDER BY warehouse_id LIMIT 1 FOR UPDATE SKIP LOCKED",
            (body.product_id, body.quantity),
        ).fetchone()
        if not stock:
            raise HTTPException(409, "Insufficient stock")
        warehouse_id = stock[0]
        conn.execute(
            "UPDATE inventory.stock SET reserved_quantity=reserved_quantity+%s,updated_at=now() "
            "WHERE product_id=%s AND warehouse_id=%s",
            (body.quantity, body.product_id, warehouse_id),
        )
        conn.execute(
            "INSERT INTO inventory.reservations(order_id,product_id,warehouse_id,quantity) "
            "VALUES (%s,%s,%s,%s)",
            (body.order_id, body.product_id, warehouse_id, body.quantity),
        )
        conn.execute(
            "INSERT INTO inventory.outbox(aggregate_type,aggregate_id,event_type,payload) "
            "VALUES ('reservation',%s,'inventory.reserved',%s::jsonb)",
            (
                f"{body.order_id}:{body.product_id}",
                json.dumps({"order_id": body.order_id, "product_id": body.product_id}),
            ),
        )
        conn.commit()
    return {
        "order_id": body.order_id,
        "product_id": body.product_id,
        "warehouse_id": warehouse_id,
        "quantity": body.quantity,
        "status": "RESERVED",
    }


@app.post("/api/inventory/release")
def release(body: ReservationRequest, request: Request):
    authorize(request, ORCHESTRATION_ROLES)
    with psycopg.connect(DATABASE_URL) as conn:
        reservation = conn.execute(
            "SELECT warehouse_id,quantity,status FROM inventory.reservations "
            "WHERE order_id=%s AND product_id=%s FOR UPDATE",
            (body.order_id, body.product_id),
        ).fetchone()
        if not reservation or reservation[1] != body.quantity:
            raise HTTPException(409, "Active reservation not found")
        if reservation[2] == "RESERVED":
            conn.execute(
                "UPDATE inventory.stock SET reserved_quantity=reserved_quantity-%s,updated_at=now() "
                "WHERE product_id=%s AND warehouse_id=%s",
                (reservation[1], body.product_id, reservation[0]),
            )
        elif reservation[2] == "CONFIRMED":
            conn.execute(
                "UPDATE inventory.stock SET quantity=quantity+%s,updated_at=now() "
                "WHERE product_id=%s AND warehouse_id=%s",
                (reservation[1], body.product_id, reservation[0]),
            )
        else:
            raise HTTPException(409, "Reservation is no longer active")
        conn.execute(
            "UPDATE inventory.reservations SET status='RELEASED',updated_at=now() "
            "WHERE order_id=%s AND product_id=%s",
            (body.order_id, body.product_id),
        )
        conn.execute(
            "INSERT INTO inventory.outbox(aggregate_type,aggregate_id,event_type,payload) "
            "VALUES ('reservation',%s,'inventory.released',%s::jsonb)",
            (
                f"{body.order_id}:{body.product_id}",
                json.dumps({"order_id": body.order_id, "product_id": body.product_id}),
            ),
        )
        conn.commit()
    return {
        "order_id": body.order_id,
        "product_id": body.product_id,
        "quantity": reservation[1],
        "status": "RELEASED",
    }


@app.post("/api/inventory/confirm")
def confirm(body: ReservationRequest, request: Request):
    authorize(request, ORCHESTRATION_ROLES)
    with psycopg.connect(DATABASE_URL) as conn:
        existing = conn.execute(
            "SELECT quantity,status FROM inventory.reservations "
            "WHERE order_id=%s AND product_id=%s FOR UPDATE",
            (body.order_id, body.product_id),
        ).fetchone()
        if existing and existing[1] == "CONFIRMED":
            if existing[0] != body.quantity:
                raise HTTPException(409, "Reservation quantity does not match")
            return {
                "order_id": body.order_id,
                "product_id": body.product_id,
                "quantity": existing[0],
                "status": "CONFIRMED",
            }
        row = conn.execute(
            "UPDATE inventory.reservations SET status='CONFIRMED',updated_at=now() "
            "WHERE order_id=%s AND product_id=%s AND quantity=%s AND status='RESERVED' "
            "RETURNING warehouse_id,quantity",
            (body.order_id, body.product_id, body.quantity),
        ).fetchone()
        if not row:
            raise HTTPException(409, "Active reservation not found")
        conn.execute(
            "UPDATE inventory.stock SET quantity=quantity-%s,"
            "reserved_quantity=reserved_quantity-%s,updated_at=now() "
            "WHERE product_id=%s AND warehouse_id=%s",
            (row[1], row[1], body.product_id, row[0]),
        )
        conn.execute(
            "INSERT INTO inventory.outbox(aggregate_type,aggregate_id,event_type,payload) "
            "VALUES ('reservation',%s,'inventory.confirmed',%s::jsonb)",
            (
                f"{body.order_id}:{body.product_id}",
                json.dumps({"order_id": body.order_id, "product_id": body.product_id}),
            ),
        )
        conn.commit()
    return {
        "order_id": body.order_id,
        "product_id": body.product_id,
        "quantity": row[1],
        "status": "CONFIRMED",
    }


@app.get("/api/warehouses")
def list_warehouses(request: Request):
    authorize(request, {"admin", "analyst", "logistics"})
    with psycopg.connect(DATABASE_URL) as conn:
        rows = conn.execute(
            "SELECT id,name,city,capacity_units FROM inventory.warehouse ORDER BY id"
        ).fetchall()
    return [
        {
            "id": row[0],
            "name": row[1],
            "city": row[2],
            "capacity_units": row[3],
        }
        for row in rows
    ]


@app.post("/api/warehouses", status_code=201)
def create_warehouse(body: WarehouseChange, request: Request):
    authorize(request, WRITE_ROLES)
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute(
            "INSERT INTO inventory.warehouse(name,city,capacity_units) "
            "VALUES (%s,%s,%s) RETURNING id,name,city,capacity_units",
            (body.name.strip(), body.city, body.capacity_units),
        ).fetchone()
        conn.commit()
    return {
        "id": row[0],
        "name": row[1],
        "city": row[2],
        "capacity_units": row[3],
    }


@app.put("/api/warehouses/{warehouse_id}")
def update_warehouse(
    warehouse_id: int, body: WarehouseChange, request: Request
):
    authorize(request, WRITE_ROLES)
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute(
            "UPDATE inventory.warehouse SET name=%s,city=%s,capacity_units=%s "
            "WHERE id=%s RETURNING id,name,city,capacity_units",
            (body.name.strip(), body.city, body.capacity_units, warehouse_id),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Warehouse not found")
        conn.commit()
    return {
        "id": row[0],
        "name": row[1],
        "city": row[2],
        "capacity_units": row[3],
    }
