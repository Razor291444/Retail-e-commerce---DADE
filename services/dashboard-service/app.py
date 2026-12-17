"""API Dashboard : sert les calculs de Spark, les alertes, le catalogue du Data Lake et la santé des services."""
from __future__ import annotations

import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Annotated, Any, Literal

import httpx
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

import platform_health
import repository
from common.database import pool
from common.messaging import KafkaOutbox
from common.observability import configure_observability
from common.permissions import matrix
from common.security import allow, install_error_handlers

ALERT_TYPES = Literal["stock_nearout", "payment_failed", "order_spike", "cart_abandoned", "warehouse_saturation"]


@asynccontextmanager
async def lifespan(app: FastAPI):
    pool.open()
    outbox = KafkaOutbox(pool, os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092"), "analytics.clickstream_outbox", "clickstream-api")
    outbox.start()
    async with httpx.AsyncClient() as client:
        app.state.http = client
        yield
    outbox.stop()
    pool.close()


app = FastAPI(title="Market - Dashboard", version="1.0.0", lifespan=lifespan)
configure_observability(app, "dashboard-service")
install_error_handlers(app)


@app.get("/health", include_in_schema=False)
def health() -> dict[str, str]:
    with pool.connection() as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "dashboard-service"}


@app.get("/v1/dashboard/summary", dependencies=[allow("GET", "/v1/dashboard/summary")])
def summary():
    return repository.summary()


@app.get("/v1/dashboard/product-sales", dependencies=[allow("GET", "/v1/dashboard/product-sales")])
def product_sales(product_ids: Annotated[list[int], Query(min_length=1, max_length=100)], hours: int = Query(default=24, ge=1, le=168)):
    return {"hours": hours, "items": repository.product_sales(product_ids, hours)}


@app.get("/v1/alerts", dependencies=[allow("GET", "/v1/alerts")])
def alerts(type: ALERT_TYPES | None = None, limit: int = Query(default=20, ge=1, le=100), offset: int = Query(default=0, ge=0)):
    return repository.alerts(type, limit, offset)


@app.get("/v1/lake", dependencies=[allow("GET", "/v1/lake")])
def lake():
    return repository.lake()


@app.post("/v1/lake/runs", status_code=202)
def run_lake(claims: dict = allow("POST", "/v1/lake/runs")):
    if not repository.request_lake_run(claims["sub"]):
        raise HTTPException(409, {"code": "ALREADY_REQUESTED", "message": "Un traitement est déjà demandé."})
    return {"status": "requested"}


@app.get("/v1/platform/health", dependencies=[allow("GET", "/v1/platform/health")])
async def platform():
    try:
        return await platform_health.collect(app.state.http, repository.stream_freshness())
    except httpx.HTTPError as exc:
        raise HTTPException(503, {"code": "PROMETHEUS_UNAVAILABLE", "message": "Prometheus ne répond pas."}) from exc


@app.get("/v1/access/matrix", dependencies=[allow("GET", "/v1/access/matrix")])
def access_matrix():
    return {"rules": matrix()}


class ClickEvent(BaseModel):
    event: Literal["QR_SCAN", "CART_ADD", "PRODUCT_VIEW", "CHECKOUT_STARTED"]
    timestamp: datetime
    session_id: str = Field(min_length=8, max_length=64)
    data: dict[str, int | float | str | bool | None] = Field(default_factory=dict, max_length=20)


EVENT_TYPES = {"QR_SCAN": "product_viewed", "PRODUCT_VIEW": "product_viewed", "CART_ADD": "cart_item_added", "CHECKOUT_STARTED": "checkout_started"}


@app.post("/v1/clickstream-events", status_code=202, dependencies=[allow("POST", "/v1/clickstream-events")])
def clickstream(body: ClickEvent) -> dict[str, Any]:
    # L'horloge du téléphone peut être fausse : on n'accepte jamais une date dans le futur.
    occurred_at = min(body.timestamp if body.timestamp.tzinfo else body.timestamp.replace(tzinfo=timezone.utc), datetime.now(timezone.utc))
    return {"status": "accepted", "event_id": repository.record_click(EVENT_TYPES[body.event], body.session_id, body.data, occurred_at)}
