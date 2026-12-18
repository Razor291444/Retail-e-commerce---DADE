"""Service Commandes : seul service qui appelle les autres (Catalogue, Stock, Paiement)."""
from __future__ import annotations

import asyncio
import logging
import os
import uuid
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import FastAPI, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field, field_validator

import repository
from common.database import pool
from common.messaging import KafkaOutbox
from common.observability import configure_observability, current_request_id
from common.permissions import ADMIN, ANALYST, LOGISTICS, SERVICE
from common.security import allow, error, install_error_handlers
from saga import Dependencies, OrderSaga, SagaError, ServiceToken

RECOVERY_SECONDS = int(os.getenv("SAGA_RECOVERY_SECONDS", "20"))
UNFINISHED_AFTER_SECONDS = 45      # plus long que le pire enchaînement de timeouts et de retries
STAFF = {ADMIN, ANALYST, LOGISTICS, SERVICE}
LOG = logging.getLogger("orders")
NEXT_STATUS = {"PREPARING": "PAID", "DELIVERED": "PREPARING"}
dependencies = Dependencies.from_environment()
saga = OrderSaga(dependencies, ServiceToken(
    dependencies.auth, os.getenv("SERVICE_ACCOUNT_EMAIL", ""), os.getenv("SERVICE_ACCOUNT_PASSWORD", "")))


async def recovery_loop() -> None:
    while True:
        await asyncio.sleep(RECOVERY_SECONDS)
        try:
            for order_id in await asyncio.to_thread(repository.unfinished, UNFINISHED_AFTER_SECONDS):
                await saga.recover(order_id, str(uuid.uuid4()))
            for order_id in await asyncio.to_thread(repository.unpaid):
                try:
                    await saga.cancel(order_id, "PAYMENT_EXPIRED", str(uuid.uuid4()))
                except SagaError as exc:         # payée ou annulée entre-temps, ou Stock arrêté : on continue
                    LOG.info("expiry_postponed", extra={"order_id": order_id, "reason": exc.code})
        except Exception:
            LOG.exception("recovery_failed")


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool.open()
    await asyncio.to_thread(repository.ensure_partitions)
    outbox = KafkaOutbox(pool, os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092"), repository.OUTBOX, "order-service")
    outbox.start()
    recovery = asyncio.create_task(recovery_loop())
    yield
    recovery.cancel()
    await asyncio.to_thread(outbox.stop)
    for dependency in dependencies.all():
        await dependency.close()
    pool.close()


app = FastAPI(title="Zando - Commandes", version="1.0.0", lifespan=lifespan)
configure_observability(app, "order-service")
install_error_handlers(app)


class Line(BaseModel):
    product_id: int = Field(gt=0, le=2_147_483_647)
    quantity: int = Field(gt=0, le=1000)


class OrderRequest(BaseModel):
    items: list[Line] = Field(min_length=1, max_length=50)
    customer_id: int | None = Field(default=None, gt=0, description="Réservé à admin et service_account")

    @field_validator("items")
    @classmethod
    def merge_lines(cls, items: list[Line]) -> list[Line]:
        quantities: dict[int, int] = {}
        for item in items:
            quantities[item.product_id] = quantities.get(item.product_id, 0) + item.quantity
        return [Line(product_id=p, quantity=q) for p, q in sorted(quantities.items())]


class PaymentRequest(BaseModel):
    """Aucune donnée bancaire : le paiement est simulé avec une carte de test."""
    test_card: Literal["accepted", "refused"] = "accepted"


class SimulationRequest(OrderRequest):
    customer_id: int = Field(gt=0)
    outcome: Literal["accepted", "refused", "cancelled"] = "accepted"


class StatusRequest(BaseModel):
    status: Literal["PREPARING", "DELIVERED"]


def is_staff(claims: dict[str, Any]) -> bool:
    return bool(STAFF.intersection(claims["roles"]))


def visible(order: dict[str, Any], claims: dict[str, Any]) -> dict[str, Any]:
    """RGPD : l'analyste travaille sans donnée nominative."""
    order.pop("customer_subject", None)
    if not {ADMIN, LOGISTICS, SERVICE, "customer"}.intersection(claims["roles"]):
        order["customer_name"] = f"Client n° {order['customer_id']}"
    return order


@app.get("/health", include_in_schema=False)
def health() -> dict[str, str]:
    with pool.connection() as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "order-service"}


@app.exception_handler(SagaError)
async def saga_error(_, exc: SagaError):
    extra = {"order_id": exc.order_id, "reference": repository.reference(exc.order_id)} if exc.order_id else {}
    return error(exc.code, exc.message, exc.status, **extra)


@app.exception_handler(repository.IdempotencyConflict)
async def idempotency_conflict(_, __):
    return error("IDEMPOTENCY_CONFLICT", "Cette clé d'idempotence a déjà servi pour une autre commande.", 409)


@app.post("/v1/orders", status_code=201)
async def create_order(body: OrderRequest, response: Response, idempotency_key: uuid.UUID = Header(),
                       claims: dict = allow("POST", "/v1/orders")):
    if body.customer_id is not None and not {ADMIN, SERVICE}.intersection(claims["roles"]):
        raise HTTPException(403, {"code": "FORBIDDEN", "message": "Vous ne pouvez commander que pour vous-même."})
    request_id, items = current_request_id(), [item.model_dump() for item in body.items]
    body_hash = repository.request_hash(items, body.customer_id or claims["sub"])
    order_id = await asyncio.to_thread(repository.find_by_key, idempotency_key, body_hash)
    replay = order_id is not None
    if not replay:
        lines = await saga.price_lines(items, request_id)
        order_id, replay = await asyncio.to_thread(
            repository.create, uuid.UUID(claims["sub"]), body.customer_id, idempotency_key, body_hash, lines, request_id)
        if order_id is None:
            raise HTTPException(404, {"code": "CUSTOMER_NOT_FOUND", "message": "Client inconnu."})
    if replay:
        response.status_code = 200      # même clé : on rend la commande déjà créée
    else:
        await saga.reserve(order_id, request_id)
    return visible(await asyncio.to_thread(repository.get, order_id), claims)


@app.post("/v1/orders/simulation")
async def simulate_order(body: SimulationRequest, claims: dict = allow("POST", "/v1/orders/simulation")):
    """Joue un client du début à la fin, pour la démonstration : un administrateur ne paie jamais une vraie commande."""
    request_id, key = current_request_id(), uuid.uuid4()
    items = [item.model_dump() for item in body.items]
    lines = await saga.price_lines(items, request_id)
    order_id, _ = await asyncio.to_thread(repository.create, uuid.UUID(claims["sub"]), body.customer_id, key,
                                          repository.request_hash(items, body.customer_id), lines, request_id)
    if order_id is None:
        raise HTTPException(404, {"code": "CUSTOMER_NOT_FOUND", "message": "Client inconnu."})
    await saga.reserve(order_id, request_id)
    if body.outcome == "cancelled":
        await saga.cancel(order_id, "CUSTOMER_CANCELLED", request_id)
    else:
        await saga.pay(order_id, body.outcome, request_id)
    return visible(await asyncio.to_thread(repository.get, order_id), claims)


@app.get("/v1/orders")
def list_orders(status: Literal["PENDING", "AWAITING_PAYMENT", "PAID", "PREPARING", "DELIVERED", "PAYMENT_FAILED", "CANCELLED"] | None = None,
                search: str | None = Query(default=None, max_length=100), limit: int = Query(default=25, ge=1, le=100),
                offset: int = Query(default=0, ge=0, le=100_000), claims: dict = allow("GET", "/v1/orders")):
    subject = None if is_staff(claims) else uuid.UUID(claims["sub"])
    page = repository.search(subject, status, (search or "").strip() or None, limit, offset)
    page["items"] = [visible(order, claims) for order in page["items"]]
    return page


@app.get("/v1/orders/{order_id}")
def get_order(order_id: int, claims: dict = allow("GET", "/v1/orders/{id}")):
    return visible(owned(order_id, claims), claims)


def owned(order_id: int, claims: dict[str, Any]) -> dict[str, Any]:
    """La commande, si elle existe et si la personne a le droit de la voir."""
    order = repository.get(order_id, None if is_staff(claims) else uuid.UUID(claims["sub"]))
    if order is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Commande introuvable."})
    return order


@app.post("/v1/orders/{order_id}/payment")
async def pay_order(order_id: int, body: PaymentRequest, claims: dict = allow("POST", "/v1/orders/{id}/payment")):
    await asyncio.to_thread(owned, order_id, claims)
    await saga.pay(order_id, body.test_card, current_request_id())
    return visible(await asyncio.to_thread(repository.get, order_id), claims)


@app.post("/v1/orders/{order_id}/cancel")
async def cancel_order(order_id: int, claims: dict = allow("POST", "/v1/orders/{id}/cancel")):
    await asyncio.to_thread(owned, order_id, claims)
    await saga.cancel(order_id, "CUSTOMER_CANCELLED" if not is_staff(claims) else "STAFF_CANCELLED", current_request_id())
    return visible(await asyncio.to_thread(repository.get, order_id), claims)


@app.patch("/v1/orders/{order_id}/status")
def advance_order(order_id: int, body: StatusRequest, claims: dict = allow("PATCH", "/v1/orders/{id}/status")):
    if not repository.change_status(order_id, NEXT_STATUS[body.status], body.status, None, current_request_id()):
        raise HTTPException(409, {"code": "INVALID_TRANSITION",
                                  "message": "Ordre imposé : payée, puis en préparation, puis livrée."})
    return visible(repository.get(order_id), claims)


class CustomerProfile(BaseModel):
    name: str = Field(min_length=2, max_length=100)

    @field_validator("name")
    @classmethod
    def clean(cls, value: str) -> str:
        value = " ".join(value.split())
        if len(value) < 2:
            raise ValueError("Nom trop court")
        return value


@app.put("/v1/customers/me")
def save_profile(body: CustomerProfile, claims: dict = allow("PUT", "/v1/customers/me")):
    return repository.save_customer(uuid.UUID(claims["sub"]), body.name)


@app.get("/v1/customers")
def list_customers(search: str = Query(min_length=2, max_length=100), limit: int = Query(default=10, ge=1, le=50),
                   claims: dict = allow("GET", "/v1/customers")):
    return {"items": repository.customers(search.strip(), limit)}
