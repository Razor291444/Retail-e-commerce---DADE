from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from typing import Annotated, Any

import psycopg
from fastapi import FastAPI, Header, HTTPException, Response
from pydantic import BaseModel, Field

from common.messaging import KafkaOutboxRuntime
from common.observability import configure_observability

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://remarket:remarket@localhost:5432/remarket"
)
KAFKA_BOOTSTRAP_SERVERS = os.getenv(
    "KAFKA_BOOTSTRAP_SERVERS", "localhost:29092"
)
kafka_runtime = KafkaOutboxRuntime(
    database_url=DATABASE_URL,
    bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
    outbox_table="payments.kafka_outbox",
    source="payment-service",
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    kafka_runtime.start()
    try:
        yield
    finally:
        kafka_runtime.stop()


app = FastAPI(title="ReMarket Payments", lifespan=lifespan)
configure_observability(app, "payment-service")


class PaymentRequest(BaseModel):
    order_id: int = Field(gt=0, le=9_223_372_036_854_775_807)
    amount_cents: int = Field(ge=0, le=2_147_483_647)


def _insert_kafka_outbox(
    conn: psycopg.Connection, event_type: str, payload: dict[str, Any]
) -> None:
    conn.execute(
        """
        INSERT INTO payments.kafka_outbox(topic,message_key,event_type,payload)
        VALUES ('payments-events',%s,%s,%s::jsonb)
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
            raise HTTPException(
                409, "Idempotency key was already used for a different payment"
            )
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
        raise HTTPException(
            409, "Idempotency key was already used for a different payment"
        )
    _insert_kafka_outbox(
        conn,
        "payment_succeeded",
        {
            "payment_id": row[0],
            "order_id": row[1],
            "amount_cents": row[2],
            "status": row[3],
        },
    )
    return row, True


@app.get("/health")
def health():
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "payment"}


@app.post("/api/payments")
def pay(
    body: PaymentRequest,
    response: Response,
    idempotency_key: str = Header(alias="Idempotency-Key"),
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
def get_payment(order_id: int):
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
