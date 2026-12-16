from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Literal

import psycopg
from fastapi import FastAPI, HTTPException, Query, status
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
    outbox_table="analytics.clickstream_outbox",
    source="clickstream-api",
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    kafka_runtime.start()
    try:
        yield
    finally:
        kafka_runtime.stop()


app = FastAPI(title="ReMarket Alerts", version="1.0.0", lifespan=lifespan)
configure_observability(app, "alerts-service")


class ClickstreamRequest(BaseModel):
    event: Literal["QR_SCAN", "CART_ADD", "PRODUCT_VIEW", "CHECKOUT_STARTED"]
    timestamp: datetime
    data: dict[str, Any] = Field(default_factory=dict)


EVENT_TYPES = {
    "QR_SCAN": "product_viewed",
    "CART_ADD": "cart_item_added",
    "PRODUCT_VIEW": "product_viewed",
    "CHECKOUT_STARTED": "checkout_started",
}


@app.get("/health")
def health() -> dict[str, str]:
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "alerts"}


@app.get("/api/alerts")
def list_alerts(
    active_only: bool = True,
    alert_type: str | None = None,
    search: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    if search is not None and len(search) > 100:
        raise HTTPException(422, "search must be at most 100 characters")
    normalized_search = search.strip() if search and search.strip() else None
    search_pattern = f"%{normalized_search}%" if normalized_search else None
    with psycopg.connect(DATABASE_URL) as conn:
        total = conn.execute(
            """
            SELECT count(*) FROM analytics.alerts
            WHERE (%s = false OR resolved_at IS NULL)
              AND COALESCE(details->>'session_id', '') NOT LIKE 'demo-%%'
              AND (%s::text IS NULL OR alert_type=%s::text)
              AND (%s::text IS NULL OR title ILIKE %s OR message ILIKE %s
                   OR alert_type ILIKE %s OR source ILIKE %s)
            """,
            (
                active_only,
                alert_type,
                alert_type,
                normalized_search,
                search_pattern,
                search_pattern,
                search_pattern,
                search_pattern,
            ),
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT id, alert_type, severity, title, message, source, occurred_at,
                   details, created_at, resolved_at
            FROM analytics.alerts
            WHERE (%s = false OR resolved_at IS NULL)
              AND COALESCE(details->>'session_id', '') NOT LIKE 'demo-%%'
              AND (%s::text IS NULL OR alert_type=%s::text)
              AND (%s::text IS NULL OR title ILIKE %s OR message ILIKE %s
                   OR alert_type ILIKE %s OR source ILIKE %s)
            ORDER BY occurred_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            (
                active_only,
                alert_type,
                alert_type,
                normalized_search,
                search_pattern,
                search_pattern,
                search_pattern,
                search_pattern,
                limit,
                offset,
            ),
        ).fetchall()
    return {
        "items": [
            {
                "id": str(row[0]),
                "type": row[1],
                "severity": row[2],
                "title": row[3],
                "message": row[4],
                "source": row[5],
                "occurred_at": row[6].astimezone(timezone.utc).isoformat(),
                "details": row[7],
                "created_at": row[8].astimezone(timezone.utc).isoformat(),
                "resolved_at": row[9].astimezone(timezone.utc).isoformat()
                if row[9]
                else None,
            }
            for row in rows
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@app.post(
    "/v1/clickstream-events",
    status_code=status.HTTP_202_ACCEPTED,
)
def publish_clickstream_event(event: ClickstreamRequest) -> dict[str, str]:
    event_type = EVENT_TYPES[event.event]
    session_id = event.data.get("session_id")
    if event_type in {"cart_item_added", "checkout_started"} and not session_id:
        raise HTTPException(422, "data.session_id is required for cart events")
    payload = {**event.data}
    occurred_at = event.timestamp
    if occurred_at.tzinfo is None:
        occurred_at = occurred_at.replace(tzinfo=timezone.utc)
    if session_id:
        payload["session_id"] = str(session_id)
    key = str(session_id or payload.get("productId") or "anonymous")
    with psycopg.connect(DATABASE_URL) as conn:
        event_id = conn.execute(
            """
            INSERT INTO analytics.clickstream_outbox
                (topic, message_key, event_type, payload, occurred_at)
            VALUES ('clickstream-events', %s, %s, %s::jsonb, %s)
            RETURNING event_id
            """,
            (key, event_type, json.dumps(payload), occurred_at),
        ).fetchone()[0]
    return {"status": "accepted", "event_id": str(event_id)}