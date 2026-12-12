from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from typing import Annotated, Any

import psycopg
from fastapi import FastAPI, Header, HTTPException, Path, Response
from pydantic import BaseModel, Field

from common.messaging import EventRuntime
from common.observability import configure_observability

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://remarket:remarket@localhost:5432/remarket")
RABBITMQ_URL = os.getenv("RABBITMQ_URL", "amqp://remarket:change_me@localhost:5672/%2F")


class PaymentRequest(BaseModel):
    order_id: int = Field(gt=0, le=9_223_372_036_854_775_807)
    amount_cents: int = Field(ge=0, le=2_147_483_647)


def _insert_outbox(conn: psycopg.Connection, event_type: str, payload: dict[str, Any]) -> None:
    conn.execute(
        """
        INSERT INTO payments.outbox(aggregate_type,aggregate_id,event_type,payload)
        VALUES ('order',%s,%s,%s::jsonb)
        """,
        (str(payload["order_id"]), event_type, json.dumps(payload)),
    )


def _create_payment(
    conn: psycopg.Connection,
    order_id: int,
    amount_cents: int,
    idempotency_key: str,
) -> tuple[tuple[Any, ...], bool]:
    conn.execute("SELECT pg_advisory_xact_lock(%s::bigint)", (order_id,))
    existing = conn.execute(
        """
        SELECT id,order_id,amount_cents,status,created_at
        FROM payments.payments WHERE idempotency_key=%s
        """,
        (idempotency_key,),
    ).fetchone()
    if existing:
        if existing[1] != order_id or existing[2] != amount_cents:
            raise HTTPException(409, "Idempotency key was already used for a different payment")
        return existing, False

    if conn.execute(
        "SELECT 1 FROM payments.payments WHERE order_id=%s",
        (order_id,),
    ).fetchone():
        raise HTTPException(409, "Payment already exists for this order")

    row = conn.execute(
        """
        INSERT INTO payments.payments(order_id,amount_cents,status,idempotency_key)
        VALUES (%s,%s,'SUCCEEDED',%s)
        ON CONFLICT (idempotency_key) DO UPDATE
            SET idempotency_key=EXCLUDED.idempotency_key
        RETURNING id,order_id,amount_cents,status,created_at
        """,
        (order_id, amount_cents, idempotency_key),
    ).fetchone()
    if row[1] != order_id or row[2] != amount_cents:
        raise HTTPException(409, "Idempotency key was already used for a different payment")
    _insert_outbox(
        conn,
        "payment.succeeded",
        {
            "payment_id": row[0],
            "order_id": row[1],
            "amount_cents": row[2],
            "status": row[3],
        },
    )
    return row, True


def _handle_payment_event(event: dict[str, Any]) -> None:
    if event["event_type"] != "payment.requested":
        raise ValueError(f"Unsupported payment event: {event['event_type']}")
    payload = event["payload"]
    order_id = int(payload["order_id"])
    amount_cents = int(payload["amount_cents"])
    idempotency_key = str(payload["idempotency_key"])

    with psycopg.connect(DATABASE_URL) as conn:
        inserted = conn.execute(
            """
            INSERT INTO payments.inbox(message_id) VALUES (%s)
            ON CONFLICT DO NOTHING
            RETURNING message_id
            """,
            (event["event_id"],),
        ).fetchone()
        if not inserted:
            return
        _create_payment(conn, order_id, amount_cents, idempotency_key)
        conn.commit()


event_runtime = EventRuntime(
    database_url=DATABASE_URL,
    rabbitmq_url=RABBITMQ_URL,
    outbox_table="payments.outbox",
    queue_name="payments.saga",
    routing_keys=("payment.requested",),
    handler=_handle_payment_event,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    event_runtime.start()
    try:
        yield
    finally:
        event_runtime.stop()


app = FastAPI(title="ReMarket Payments", lifespan=lifespan)
configure_observability(app, "payment-service")


@app.get("/health")
def health():
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "payment"}


@app.post("/api/payments", status_code=201, responses={200: {"description": "Replayed payment"}})
def pay(
    body: PaymentRequest,
    response: Response,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=255),
):
    with psycopg.connect(DATABASE_URL) as conn:
        row, created = _create_payment(
            conn,
            body.order_id,
            body.amount_cents,
            idempotency_key,
        )
        conn.commit()
    response.status_code = 201 if created else 200
    response.headers["Idempotent-Replay"] = "false" if created else "true"
    return dict(zip(("id", "order_id", "amount_cents", "status", "created_at"), row))


@app.get("/api/payments/{order_id}")
def get_payment(
    order_id: Annotated[int, Path(gt=0, le=9_223_372_036_854_775_807)],
):
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute(
            """
            SELECT id,order_id,amount_cents,status,created_at
            FROM payments.payments WHERE order_id=%s
            """,
            (order_id,),
        ).fetchone()
    if not row:
        raise HTTPException(404, "Payment not found")
    return dict(zip(("id", "order_id", "amount_cents", "status", "created_at"), row))
