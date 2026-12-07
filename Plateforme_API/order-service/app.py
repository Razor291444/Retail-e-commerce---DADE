import json
import os
import psycopg
import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://remarket:remarket@localhost:5432/remarket"
)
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


@app.get("/health")
def health():
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "orders"}


@app.post("/api/orders", status_code=202)
def create_order(
    body: CreateOrderRequest,
    response: Response,
    idempotency_key: str = Header(
        alias="Idempotency-Key", min_length=1, max_length=255
    ),
):
    total = sum(item.quantity * item.unit_price_cents for item in body.items)
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            for item in body.items:
                response = await client.post(
                    f"{INVENTORY_URL}/api/inventory/reserve",
                    json={"product_id": item.product_id, "quantity": item.quantity},
                )
                if response.status_code >= 400:
                    raise HTTPException(409, "Insufficient stock")
        with psycopg.connect(DATABASE_URL) as conn:
            if not conn.execute(
                "SELECT 1 FROM orders.customers WHERE id=%s", (body.customer_id,)
            ).fetchone():
                raise HTTPException(404, "Customer not found")
            order = conn.execute(
                """INSERT INTO orders.orders(customer_id,status,total_cents)
                                    VALUES (%s,'PENDING',%s) RETURNING id,customer_id,status,total_cents,created_at""",
                (body.customer_id, total),
            ).fetchone()
            for item in body.items:
                conn.execute(
                    """INSERT INTO orders.order_items
                                (order_id,order_created_at,product_id,product_name,quantity,unit_price_cents)
                                VALUES (%s,%s,%s,%s,%s,%s)""",
                    (
                        order[0],
                        order[4],
                        item.product_id,
                        item.product_name or f"Product {item.product_id}",
                        item.quantity,
                        item.unit_price_cents,
                    ),
                )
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
            payment = await client.post(
                f"{PAYMENT_URL}/api/payments",
                json={"order_id": order[0], "amount_cents": total},
            )
        if payment.status_code >= 400:
            raise HTTPException(502, "Payment service failed")
        return dict(
            zip(("id", "customer_id", "status", "total_cents", "created_at"), order)
        )
    except httpx.HTTPError as exc:
        raise HTTPException(502, "Dependent service unavailable") from exc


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
        raise HTTPException(
            422, "Order content is immutable; only cancellation is supported"
        )
    return _serialize_order(_cancel_order(order_id))


@app.delete("/api/orders/{order_id}", status_code=204)
def delete_order(
    order_id: Annotated[int, Path(gt=0, le=9_223_372_036_854_775_807)],
):
    _cancel_order(order_id)
    return Response(status_code=204)
