"""Outils communs aux démonstrations : appels à la passerelle avec les comptes de démonstration."""
import json
import os
import time
import urllib.error
import urllib.request
import uuid
from functools import cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
BASE = os.environ.get("MARKET_URL", "http://127.0.0.1")      # pas « localhost » : en IPv6, Docker Desktop met parfois une minute à répondre
ENV = dict(line.split("=", 1) for line in (ROOT / ".env").read_text().splitlines() if "=" in line and not line.startswith("#"))


def call(method, path, body=None, token=None, **headers):
    request = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None)
    request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    for name, value in headers.items():
        request.add_header(name.replace("_", "-"), value)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            raw, status = response.read(), response.status
    except urllib.error.HTTPError as exc:
        raw, status = exc.read(), exc.code
    try:
        return status, json.loads(raw) if raw else {}
    except ValueError:
        return status, {"message": raw.decode(errors="replace")[:200]}


@cache
def login(account="admin"):
    password = ENV["SERVICE_ACCOUNT_PASSWORD" if account == "service" else "DEMO_PASSWORD"]
    status, body = call("POST", "/v1/auth/login", {"email": f"{account}@market.example", "password": password})
    if status != 200:
        raise SystemExit(f"Connexion impossible ({status}). Zando est-il lancé ? ./start.sh")
    return body["access_token"]


def products(token, limit=40):
    body = call("POST", "/v1/graphql", {"query": f"{{products(limit:{limit}){{items{{productId name priceCents}}}}}}"}, token)[1]
    ids = [p["productId"] for p in body["data"]["products"]["items"]]
    stock = {s["product_id"]: s["available_quantity"] for s in call(
        "GET", "/v1/inventory/availability?" + "&".join(f"product_ids={i}" for i in ids), token=token)[1]["items"]}
    return [{**p, "stock": stock.get(p["productId"], 0)} for p in body["data"]["products"]["items"] if stock.get(p["productId"], 0) > 25]


def order(token, product, quantity=1, customer=9, card="accepted"):
    """Commande puis paie avec une carte de test. card=None : la commande reste en attente de paiement.
    Un administrateur ne peut pas payer : le compte technique joue le client."""
    started = time.time()
    status, body = call("POST", "/v1/orders", {"customer_id": customer, "items": [{"product_id": product["productId"], "quantity": quantity}]},
                        token, Idempotency_Key=str(uuid.uuid4()))
    if status == 201 and card:
        status, body = call("POST", f"/v1/orders/{body['id']}/payment", {"test_card": card}, token if customer is None else login("service"))
    return status, body, time.time() - started
