"""Service Stock : quantités, réservations de la Saga et entrepôts."""
from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

import repository
from common.database import pool
from common.messaging import BackgroundLoop, KafkaConsumerLoop, KafkaOutbox
from common.observability import configure_observability, current_request_id
from common.security import allow, error, install_error_handlers

KAFKA = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092")
MAX_INT = 2_147_483_647
ProductIds = Annotated[list[Annotated[int, Field(gt=0, le=MAX_INT)]], Query(min_length=1, max_length=200)]


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool.open()
    loops = [
        KafkaOutbox(pool, KAFKA, repository.OUTBOX, "inventory-service"),
        KafkaConsumerLoop(KAFKA, "inventory-service", ["catalog-events"], repository.handle_catalog_event),
        BackgroundLoop("reservation-expiry", repository.expire_reservations, pause=15),
        BackgroundLoop("warehouse-monitor", repository.WarehouseMonitor().publish_changes, pause=10),
    ]
    for loop in loops:
        loop.start()
    yield
    for loop in loops:
        loop.stop()
    pool.close()


app = FastAPI(title="Zando - Stock", version="1.0.0", lifespan=lifespan)
configure_observability(app, "inventory-service")
install_error_handlers(app)


class StockRequest(BaseModel):
    quantity: int = Field(ge=0, le=MAX_INT)
    warehouse_id: int | None = Field(default=None, gt=0, description="Obligatoire si le produit est dans plusieurs entrepôts")
    reorder_threshold: int | None = Field(default=None, ge=0, le=MAX_INT)


class RestockRequest(BaseModel):
    warehouse_id: int = Field(gt=0)
    quantity: int = Field(ge=0, le=1_000_000, description="Unités livrées, ajoutées au stock actuel")
    reorder_threshold: int | None = Field(default=None, ge=0, le=MAX_INT)


class Line(BaseModel):
    product_id: int = Field(gt=0, le=MAX_INT)
    quantity: int = Field(gt=0, le=MAX_INT)


class ReservationRequest(BaseModel):
    order_id: int = Field(gt=0)
    items: list[Line] = Field(min_length=1, max_length=50)


class WarehouseRequest(BaseModel):
    capacity_units: int = Field(gt=0, le=MAX_INT)


@app.exception_handler(repository.StockError)
async def stock_error(_, exc: repository.StockError):
    return error(exc.code, exc.message, exc.status)


@app.get("/health", include_in_schema=False)
def health() -> dict[str, str]:
    with pool.connection() as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "inventory-service"}


@app.get("/v1/inventory", dependencies=[allow("GET", "/v1/inventory")])
def list_stock(product_ids: Annotated[list[Annotated[int, Field(gt=0, le=MAX_INT)]] | None, Query(max_length=200)] = None,
               warehouse_id: int | None = Query(default=None, gt=0), state: Literal["out", "low", "tension", "ok"] | None = None,
               limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0)):
    return repository.search(product_ids, warehouse_id, state, limit, offset)


@app.get("/v1/inventory/products", dependencies=[allow("GET", "/v1/inventory/products")])
def list_products(product_ids: Annotated[list[Annotated[int, Field(gt=0, le=MAX_INT)]] | None, Query(max_length=200)] = None,
                  warehouse_id: int | None = Query(default=None, gt=0), state: Literal["out", "low", "tension", "gap", "ok"] | None = None,
                  limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0)):
    return repository.products(product_ids, warehouse_id, state, limit, offset)


@app.get("/v1/inventory/summary", dependencies=[allow("GET", "/v1/inventory/summary")])
def stock_summary():
    return repository.summary()


@app.get("/v1/inventory/availability", dependencies=[allow("GET", "/v1/inventory/availability")])
def stock_availability(product_ids: ProductIds):
    return {"items": repository.availability(product_ids)}


@app.get("/v1/inventory/{product_id}", dependencies=[allow("GET", "/v1/inventory/{id}")])
def get_stock(product_id: int):
    stock = repository.product_stock(product_id)
    if stock is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Aucun stock pour ce produit."})
    return stock


@app.put("/v1/inventory/{product_id}", dependencies=[allow("PUT", "/v1/inventory/{id}")])
def update_stock(product_id: int, body: StockRequest):
    return repository.set_stock(product_id, body.warehouse_id, body.quantity, body.reorder_threshold, current_request_id())


@app.post("/v1/inventory/{product_id}/restock", dependencies=[allow("POST", "/v1/inventory/{id}/restock")])
def restock(product_id: int, body: RestockRequest):
    return repository.restock(product_id, body.warehouse_id, body.quantity, body.reorder_threshold, current_request_id())


@app.post("/v1/inventory/reservations", dependencies=[allow("POST", "/v1/inventory/reservations")])
def reserve(body: ReservationRequest):
    items: dict[int, int] = {}
    for line in body.items:
        items[line.product_id] = items.get(line.product_id, 0) + line.quantity
    return {"order_id": body.order_id, "allocations": repository.reserve(body.order_id, items, current_request_id())}


@app.post("/v1/inventory/reservations/{order_id}/confirm", dependencies=[allow("POST", "/v1/inventory/reservations/{id}/confirm")])
def confirm(order_id: int):
    return {"order_id": order_id, "confirmed_lines": repository.close_reservation(order_id, "CONFIRMED", current_request_id())}


@app.post("/v1/inventory/reservations/{order_id}/release", dependencies=[allow("POST", "/v1/inventory/reservations/{id}/release")])
def release(order_id: int):
    return {"order_id": order_id, "released_lines": repository.close_reservation(order_id, "RELEASED", current_request_id())}


@app.get("/v1/warehouses", dependencies=[allow("GET", "/v1/warehouses")])
def list_warehouses():
    return {"items": repository.warehouses()}


@app.put("/v1/warehouses/{warehouse_id}", dependencies=[allow("PUT", "/v1/warehouses/{id}")])
def update_warehouse(warehouse_id: int, body: WarehouseRequest):
    repository.set_capacity(warehouse_id, body.capacity_units)
    return next(w for w in repository.warehouses() if w["id"] == warehouse_id)
