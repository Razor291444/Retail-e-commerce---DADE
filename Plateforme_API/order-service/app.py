import asyncio
import hashlib
import json
import os
import time
import uuid
from typing import Literal

import httpx
import psycopg
from fastapi import FastAPI, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field

from common.security import authorize, configure_json_logging, install_security

configure_json_logging()
app = FastAPI(title="ReMarket Orders")
DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://remarket:remarket@localhost:5432/remarket"
)
AUTH_URL = os.getenv("AUTH_URL", "http://java-auth-service:8005")
CATALOG_URL = os.getenv("CATALOG_URL", "http://catalog-service:8000")
INVENTORY_URL = os.getenv("INVENTORY_URL", "http://inventory-service:8000")
PAYMENT_URL = os.getenv("PAYMENT_URL", "http://java-payment-service:8006")
PAYMENT_SIMULATION_ENABLED = os.getenv("PAYMENT_SIMULATION_ENABLED", "false").lower() == "true"
SERVICE_ACCOUNT_EMAIL = os.getenv("SERVICE_ACCOUNT_EMAIL", "")
SERVICE_ACCOUNT_PASSWORD = os.getenv("SERVICE_ACCOUNT_PASSWORD", "")
SERVICE_ACCOUNT_ACCESS_TOKEN = ""
SERVICE_ACCOUNT_REFRESH_TOKEN = ""
SERVICE_ACCOUNT_TOKEN_EXPIRY = 0.0
SERVICE_ACCOUNT_TOKEN_LOCK = asyncio.Lock()
install_security(app)

ORDER_READ_ROLES = {"admin", "analyst", "logistics", "customer"}
ORDER_CREATE_ROLES = {"admin", "customer"}
ORDER_UPDATE_ROLES = {"admin", "logistics"}
SERVICE_ACCOUNT_ROLES = {"admin", "service_account"}
ORDER_STATUSES = {
    "PENDING",
    "PAID",
    "PREPARING",
    "DELIVERED",
    "PAYMENT_FAILED",
    "CANCELLED",
}


class Item(BaseModel):
    product_id: int
    quantity: int = Field(gt=0)
    unit_price_cents: int | None = Field(default=None, ge=0)
    product_name: str | None = None


class OrderRequest(BaseModel):
    items: list[Item] = Field(min_length=1)
    payment_outcome: Literal["accepted", "refused"] | None = None


class OrderStatusRequest(BaseModel):
    status: str


@app.get("/health")
def health():
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1")
    return {"status": "ok", "service": "orders"}


async def _auth_token_response(
    client: httpx.AsyncClient, request_id: str, *, refresh: bool
) -> dict:
    headers = {"X-Request-ID": request_id}
    if refresh and SERVICE_ACCOUNT_REFRESH_TOKEN:
        response = await client.post(
            f"{AUTH_URL}/v1/auth/refresh",
            headers=headers,
            json={"refresh_token": SERVICE_ACCOUNT_REFRESH_TOKEN},
        )
        if response.status_code != 401:
            response.raise_for_status()
            return response.json()
    if not SERVICE_ACCOUNT_EMAIL or not SERVICE_ACCOUNT_PASSWORD:
        raise HTTPException(503, "Service account credentials are not configured")
    response = await client.post(
        f"{AUTH_URL}/v1/auth/login",
        headers=headers,
        json={
            "email": SERVICE_ACCOUNT_EMAIL,
            "password": SERVICE_ACCOUNT_PASSWORD,
        },
    )
    response.raise_for_status()
    return response.json()


async def get_service_account_token(
    client: httpx.AsyncClient, request_id: str
) -> str:
    global SERVICE_ACCOUNT_ACCESS_TOKEN
    global SERVICE_ACCOUNT_REFRESH_TOKEN
    global SERVICE_ACCOUNT_TOKEN_EXPIRY

    if SERVICE_ACCOUNT_ACCESS_TOKEN and SERVICE_ACCOUNT_TOKEN_EXPIRY > time.time() + 30:
        return SERVICE_ACCOUNT_ACCESS_TOKEN
    async with SERVICE_ACCOUNT_TOKEN_LOCK:
        if (
            SERVICE_ACCOUNT_ACCESS_TOKEN
            and SERVICE_ACCOUNT_TOKEN_EXPIRY > time.time() + 30
        ):
            return SERVICE_ACCOUNT_ACCESS_TOKEN
        try:
            token_response = await _auth_token_response(
                client,
                request_id,
                refresh=bool(SERVICE_ACCOUNT_REFRESH_TOKEN),
            )
        except httpx.HTTPStatusError as exc:
            raise HTTPException(503, "Service account authentication failed") from exc
        except httpx.HTTPError as exc:
            raise HTTPException(503, "Authentication service unavailable") from exc
        roles = token_response.get("roles", [])
        if "service_account" not in roles:
            raise HTTPException(503, "Configured account is not a service account")
        access_token = token_response.get("access_token")
        refresh_token = token_response.get("refresh_token")
        expires_in = token_response.get("expires_in")
        if not isinstance(access_token, str) or not isinstance(refresh_token, str):
            raise HTTPException(503, "Authentication service returned an invalid token pair")
        if not isinstance(expires_in, int) or expires_in <= 0:
            raise HTTPException(503, "Authentication service returned an invalid token lifetime")
        SERVICE_ACCOUNT_ACCESS_TOKEN = access_token
        SERVICE_ACCOUNT_REFRESH_TOKEN = refresh_token
        SERVICE_ACCOUNT_TOKEN_EXPIRY = time.time() + expires_in
        return access_token


def _request_headers(token: str, request_id: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "X-Request-ID": request_id,
    }


async def _catalog_item(
    client: httpx.AsyncClient, token: str, request_id: str, product_id: int
) -> dict:
    response = await client.post(
        f"{CATALOG_URL}/graphql",
        headers=_request_headers(token, request_id),
        json={
            "query": (
                "query OrderProduct($productId: Int!) { "
                "product(productId: $productId) { productId name priceCents status } }"
            ),
            "variables": {"productId": product_id},
        },
    )
    response.raise_for_status()
    payload = response.json()
    if payload.get("errors"):
        raise HTTPException(502, "Catalogue lookup failed")
    product = (payload.get("data") or {}).get("product")
    if not product or str(product.get("status", "ACTIVE")).upper() != "ACTIVE":
        raise HTTPException(409, f"Product {product_id} is unavailable")
    price_cents = product.get("priceCents")
    if not isinstance(price_cents, int) or price_cents < 0:
        raise HTTPException(502, "Catalogue returned an invalid price")
    return {
        "product_id": product_id,
        "quantity": 0,
        "product_name": product.get("name") or f"Product {product_id}",
        "unit_price_cents": price_cents,
    }


def _order_response(order_id: int, customer_subject: uuid.UUID | None):
    with psycopg.connect(DATABASE_URL) as conn:
        if customer_subject:
            row = conn.execute(
                "SELECT o.id,o.customer_id,o.status,o.total_cents,o.created_at,"
                "o.payment_reference,c.auth_subject "
                "FROM orders.orders o JOIN orders.customers c ON c.id=o.customer_id "
                "WHERE o.id=%s AND c.auth_subject=%s",
                (order_id, customer_subject),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT o.id,o.customer_id,o.status,o.total_cents,o.created_at,"
                "o.payment_reference,c.auth_subject "
                "FROM orders.orders o JOIN orders.customers c ON c.id=o.customer_id "
                "WHERE o.id=%s",
                (order_id,),
            ).fetchone()
        if not row:
            raise HTTPException(404, "Order not found")
        items = conn.execute(
            "SELECT product_id,product_name,quantity,unit_price_cents "
            "FROM orders.order_items WHERE order_id=%s AND order_created_at=%s",
            (row[0], row[4]),
        ).fetchall()
    return {
        "id": row[0],
        "customer_id": row[1],
        "status": row[2],
        "total_cents": row[3],
        "created_at": row[4].isoformat(),
        "payment_reference": str(row[5]),
        "items": [
            {
                "product_id": item[0],
                "product_name": item[1],
                "quantity": item[2],
                "unit_price_cents": item[3],
            }
            for item in items
        ],
    }


def _create_order_record(
    body: OrderRequest,
    customer_subject: uuid.UUID,
    products: list[dict],
    idempotency_key: str,
) -> tuple[int, uuid.UUID, bool]:
    request_hash = _order_request_hash(body)
    payment_reference = uuid.uuid4()
    total = sum(
        product["quantity"] * product["unit_price_cents"] for product in products
    )
    if total <= 0:
        raise HTTPException(422, "Order total must be positive")

    with psycopg.connect(DATABASE_URL) as conn:
        existing = conn.execute(
            "INSERT INTO orders.idempotency_keys(key,request_hash) VALUES (%s,%s) "
            "ON CONFLICT(key) DO UPDATE SET key=EXCLUDED.key "
            "RETURNING request_hash,order_id",
            (idempotency_key, request_hash),
        ).fetchone()
        if existing[0] != request_hash:
            raise HTTPException(409, "Idempotency key was reused with another order")
        if existing[1] is not None:
            row = conn.execute(
                "SELECT payment_reference FROM orders.orders WHERE id=%s",
                (existing[1],),
            ).fetchone()
            if not row:
                raise HTTPException(409, "Idempotent order record is unavailable")
            return existing[1], row[0], True
        customer = conn.execute(
            "INSERT INTO orders.customers(name,auth_subject) VALUES ('Customer',%s) "
            "ON CONFLICT(auth_subject) DO UPDATE SET auth_subject=EXCLUDED.auth_subject "
            "RETURNING id",
            (customer_subject,),
        ).fetchone()
        order = conn.execute(
            "INSERT INTO orders.orders(customer_id,status,total_cents,payment_reference) "
            "VALUES (%s,'PENDING',%s,%s) "
            "RETURNING id,customer_id,status,total_cents,created_at,payment_reference",
            (customer[0], total, payment_reference),
        ).fetchone()
        for product in products:
            conn.execute(
                "INSERT INTO orders.order_items "
                "(order_id,order_created_at,product_id,product_name,quantity,unit_price_cents) "
                "VALUES (%s,%s,%s,%s,%s,%s)",
                (
                    order[0],
                    order[4],
                    product["product_id"],
                    product["product_name"],
                    product["quantity"],
                    product["unit_price_cents"],
                ),
            )
        event = {
            "order_id": order[0],
            "customer_id": order[1],
            "status": order[2],
            "total_cents": order[3],
            "created_at": order[4].isoformat(),
            "items": products,
        }
        conn.execute(
            "INSERT INTO orders.lake_outbox(event_type,payload) VALUES (%s,%s::jsonb)",
            ("order.created", json.dumps(event)),
        )
        conn.execute(
            "UPDATE orders.idempotency_keys SET order_id=%s,response_status=201 WHERE key=%s",
            (order[0], idempotency_key),
        )
    return order[0], order[5], False


def _order_request_hash(body: OrderRequest) -> str:
    payload = {
        "items": [
            {"product_id": item.product_id, "quantity": item.quantity}
            for item in body.items
        ],
        "payment_outcome": body.payment_outcome,
    }
    return hashlib.sha256(
        json.dumps(payload, separators=(",", ":")).encode()
    ).hexdigest()


async def _compensate_reservations(
    client: httpx.AsyncClient,
    token: str,
    request_id: str,
    order_id: int,
    reserved: list[dict],
) -> None:
    for product in reversed(reserved):
        response = await client.post(
            f"{INVENTORY_URL}/api/inventory/release",
            headers=_request_headers(token, request_id),
            json={
                "order_id": order_id,
                "product_id": product["product_id"],
                "quantity": product["quantity"],
            },
        )
        response.raise_for_status()


def _set_order_status(order_id: int, status: str) -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(
            "UPDATE orders.orders SET status=%s,updated_at=now() WHERE id=%s",
            (status, order_id),
        )


@app.post("/api/orders", status_code=201)
async def create_order(
    body: OrderRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    authorize(request, ORDER_CREATE_ROLES)
    claims = request.state.claims
    aggregated: dict[int, int] = {}
    for item in body.items:
        aggregated[item.product_id] = aggregated.get(item.product_id, 0) + item.quantity
    body = OrderRequest(
        items=[
            Item(product_id=product_id, quantity=quantity)
            for product_id, quantity in sorted(aggregated.items())
        ],
        payment_outcome=body.payment_outcome,
    )
    try:
        customer_subject = uuid.UUID(claims["sub"])
    except (ValueError, TypeError) as exc:
        raise HTTPException(401, "Invalid authenticated subject") from exc
    if "customer" not in claims["roles"] and "admin" not in claims["roles"]:
        raise HTTPException(403, detail={"code": "FORBIDDEN", "message": "Insufficient role"})
    try:
        key = str(uuid.UUID(idempotency_key)) if idempotency_key else ""
    except ValueError as exc:
        raise HTTPException(400, "Idempotency-Key must be a UUID") from exc
    if not key:
        raise HTTPException(400, "Idempotency-Key is required")
    if body.payment_outcome is not None and not PAYMENT_SIMULATION_ENABLED:
        raise HTTPException(403, "Payment simulation is disabled")

    try:
        async with httpx.AsyncClient(timeout=10) as client:
            request_id = request.state.request_id
            token = await get_service_account_token(client, request_id)
            products = []
            for item in body.items:
                product = await _catalog_item(
                    client, token, request_id, item.product_id
                )
                product["quantity"] = item.quantity
                products.append(product)
            order_id, payment_reference, replay = _create_order_record(
                body, customer_subject, products, key
            )
            if replay:
                previous = _order_response(
                    order_id,
                    customer_subject
                    if not set(claims["roles"]).intersection(
                        {"admin", "analyst", "logistics"}
                    )
                    else None,
                )
                if previous["status"] != "PENDING":
                    return previous

            reserved: list[dict] = []
            try:
                for product in products:
                    response = await client.post(
                        f"{INVENTORY_URL}/api/inventory/reserve",
                        headers=_request_headers(token, request_id),
                        json={
                            "order_id": order_id,
                            "product_id": product["product_id"],
                            "quantity": product["quantity"],
                        },
                    )
                    if response.status_code == 409:
                        raise HTTPException(409, "Insufficient stock")
                    response.raise_for_status()
                    reserved.append(product)
            except HTTPException:
                if reserved:
                    await _compensate_reservations(
                        client, token, request_id, order_id, reserved
                    )
                _set_order_status(order_id, "CANCELLED")
                raise
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code >= 500:
                    raise HTTPException(
                        503,
                        "Inventory outcome is uncertain; retry with the same Idempotency-Key",
                    ) from exc
                if reserved:
                    await _compensate_reservations(
                        client, token, request_id, order_id, reserved
                    )
                _set_order_status(order_id, "CANCELLED")
                raise HTTPException(502, "Inventory service rejected the request") from exc
            except httpx.HTTPError as exc:
                raise HTTPException(
                    503,
                    "Inventory outcome is uncertain; retry with the same Idempotency-Key",
                ) from exc

            try:
                payment_response = await client.post(
                    f"{PAYMENT_URL}/v1/payments",
                    headers={
                        **_request_headers(token, request_id),
                        "Idempotency-Key": str(payment_reference),
                    },
                    json={
                        "order_id": str(payment_reference),
                        "amount_cents": sum(
                            product["quantity"] * product["unit_price_cents"]
                            for product in products
                        ),
                        **(
                            {"simulation_outcome": body.payment_outcome}
                            if body.payment_outcome is not None
                            else {}
                        ),
                    },
                )
            except httpx.HTTPError as exc:
                raise HTTPException(
                    503, "Payment outcome is uncertain; retry with the same Idempotency-Key"
                ) from exc
            if payment_response.status_code == 422:
                if reserved:
                    await _compensate_reservations(
                        client, token, request_id, order_id, reserved
                    )
                _set_order_status(order_id, "PAYMENT_FAILED")
                raise HTTPException(422, "Payment was refused")
            if payment_response.status_code >= 500:
                raise HTTPException(
                    503, "Payment outcome is uncertain; retry with the same Idempotency-Key"
                )
            if payment_response.status_code >= 400:
                if reserved:
                    await _compensate_reservations(
                        client, token, request_id, order_id, reserved
                    )
                _set_order_status(order_id, "CANCELLED")
                raise HTTPException(502, "Payment service rejected the request")

            try:
                for product in products:
                    response = await client.post(
                        f"{INVENTORY_URL}/api/inventory/confirm",
                        headers=_request_headers(token, request_id),
                        json={
                            "order_id": order_id,
                            "product_id": product["product_id"],
                            "quantity": product["quantity"],
                        },
                    )
                    response.raise_for_status()
            except httpx.HTTPError as exc:
                raise HTTPException(
                    503, "Payment succeeded; inventory confirmation is pending"
                ) from exc
            _set_order_status(order_id, "PAID")
            return _order_response(
                order_id,
                customer_subject
                if not set(claims["roles"]).intersection(
                    {"admin", "analyst", "logistics"}
                )
                else None,
            )
    except httpx.HTTPStatusError as exc:
        raise HTTPException(502, "Dependent service request failed") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, "Dependent service unavailable") from exc


@app.get("/api/orders")
def list_orders(
    request: Request,
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    search: str | None = Query(default=None, max_length=100),
    status_filter: str | None = Query(default=None, alias="status"),
):
    claims = authorize(request, ORDER_READ_ROLES)
    if status_filter is not None and status_filter not in ORDER_STATUSES:
        raise HTTPException(422, "Unsupported order status filter")
    normalized_search = search.strip() if search and search.strip() else None
    search_pattern = f"%{normalized_search}%" if normalized_search else None
    with psycopg.connect(DATABASE_URL) as conn:
        if not set(claims["roles"]).intersection({"admin", "analyst", "logistics"}):
            try:
                subject = uuid.UUID(claims["sub"])
            except (ValueError, TypeError) as exc:
                raise HTTPException(401, "Invalid authenticated subject") from exc
            rows = conn.execute(
                "SELECT o.id,o.customer_id,o.status,o.total_cents,o.created_at "
                "FROM orders.orders o JOIN orders.customers c ON c.id=o.customer_id "
                "WHERE c.auth_subject=%s AND (%s::text IS NULL OR o.status=%s) AND "
                "(%s::text IS NULL OR CAST(o.id AS text) ILIKE %s OR o.status ILIKE %s) "
                "ORDER BY o.created_at DESC LIMIT %s OFFSET %s",
                (
                    subject,
                    status_filter,
                    status_filter,
                    normalized_search,
                    search_pattern,
                    search_pattern,
                    limit,
                    offset,
                ),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id,customer_id,status,total_cents,created_at "
                "FROM orders.orders WHERE (%s::text IS NULL OR status=%s) AND "
                "(%s::text IS NULL OR CAST(id AS text) ILIKE %s OR status ILIKE %s) "
                "ORDER BY created_at DESC LIMIT %s OFFSET %s",
                (
                    status_filter,
                    status_filter,
                    normalized_search,
                    search_pattern,
                    search_pattern,
                    limit,
                    offset,
                ),
            ).fetchall()
    return [
        {
            "id": row[0],
            "customer_id": row[1],
            "status": row[2],
            "total_cents": row[3],
            "created_at": row[4].isoformat(),
        }
        for row in rows
    ]


@app.get("/api/orders/{order_id}")
def get_order(order_id: int, request: Request):
    claims = authorize(request, ORDER_READ_ROLES)
    subject = None
    if not set(claims["roles"]).intersection({"admin", "analyst", "logistics"}):
        try:
            subject = uuid.UUID(claims["sub"])
        except (ValueError, TypeError) as exc:
            raise HTTPException(401, "Invalid authenticated subject") from exc
    return _order_response(order_id, subject)


@app.patch("/api/orders/{order_id}/status")
def update_order_status(
    order_id: int, body: OrderStatusRequest, request: Request
):
    authorize(request, ORDER_UPDATE_ROLES)
    if body.status not in {"PREPARING", "DELIVERED"}:
        raise HTTPException(422, "Only PREPARING and DELIVERED are supported")
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute(
            "SELECT status FROM orders.orders WHERE id=%s FOR UPDATE",
            (order_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Order not found")
        allowed_transitions = {
            ("PAID", "PREPARING"),
            ("PREPARING", "DELIVERED"),
        }
        if (row[0], body.status) not in allowed_transitions:
            raise HTTPException(409, "Invalid order status transition")
        updated = conn.execute(
            "UPDATE orders.orders SET status=%s,updated_at=now() WHERE id=%s "
            "RETURNING id,status",
            (body.status, order_id),
        ).fetchone()
        conn.commit()
    return {"id": updated[0], "status": updated[1]}