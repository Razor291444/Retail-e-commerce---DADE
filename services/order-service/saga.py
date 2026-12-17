"""Saga de commande (orchestration). Chaque étape a son annulation :

    1. commander : réserver le stock            -> AWAITING_PAYMENT
    2. payer     : encaisser, confirmer le stock -> PAID
       refus     : rendre le stock               -> PAYMENT_FAILED
       annulation par le client, ou délai de paiement dépassé : rendre le stock -> CANCELLED

Pendant qu'une étape est en cours, la commande est PENDING : payer et annuler en même temps est impossible.

Deux cas d'échec, traités différemment :
- réponse claire (stock insuffisant, paiement refusé, service injoignable) : on annule tout de suite ;
- résultat inconnu (délai dépassé) : on ne devine pas. La commande reste PENDING et la reprise
  automatique la termine, en redemandant l'état réel à chaque service.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from dataclasses import dataclass
from typing import Any

import httpx

import repository
from common.resilience import Dependency, DependencyUnavailable

LOG = logging.getLogger("saga")


class SagaError(Exception):
    def __init__(self, status: int, code: str, message: str, order_id: int | None = None) -> None:
        super().__init__(message)
        self.status, self.code, self.message, self.order_id = status, code, message, order_id


@dataclass
class Dependencies:
    auth: Dependency
    catalog: Dependency
    inventory: Dependency
    payment: Dependency

    @classmethod
    def from_environment(cls) -> "Dependencies":
        return cls(
            auth=Dependency("auth", os.getenv("AUTH_URL", "http://auth-service:8005"), timeout=5),
            catalog=Dependency("catalog", os.getenv("CATALOG_URL", "http://catalog-service:8000")),
            inventory=Dependency("inventory", os.getenv("INVENTORY_URL", "http://inventory-service:8000")),
            payment=Dependency("payment", os.getenv("PAYMENT_URL", "http://payment-service:8006"), timeout=4),
        )

    def all(self) -> list[Dependency]:
        return [self.auth, self.catalog, self.inventory, self.payment]


class ServiceToken:
    """Jeton du compte technique service_account, renouvelé 60 s avant son expiration."""

    def __init__(self, auth: Dependency, email: str, password: str) -> None:
        self.auth, self.email, self.password = auth, email, password
        self.value, self.expires_at, self.lock = "", 0.0, asyncio.Lock()

    async def get(self) -> str:
        async with self.lock:
            if not self.value or time.time() > self.expires_at - 60:
                response = await self.auth.call("POST", "/v1/auth/login", json={"email": self.email, "password": self.password})
                if response.status_code != 200:
                    raise SagaError(503, "SERVICE_ACCOUNT_REFUSED", "Le compte technique n'a pas pu se connecter.")
                body = response.json()
                self.value, self.expires_at = body["access_token"], time.time() + body["expires_in"]
            return self.value


PRODUCTS_QUERY = """query OrderProducts($ids: [Int!]!, $limit: Int!) {
  products(filter: { productIds: $ids }, limit: $limit) { items { productId name priceCents status } }
}"""


class OrderSaga:
    def __init__(self, dependencies: Dependencies, token: ServiceToken) -> None:
        self.deps, self.token = dependencies, token

    async def _headers(self, request_id: str, **extra: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {await self.token.get()}", "X-Request-ID": request_id, **extra}

    async def price_lines(self, items: list[dict[str, int]], request_id: str) -> list[dict[str, Any]]:
        """Le prix vient toujours du Catalogue, jamais de l'application cliente."""
        ids = [item["product_id"] for item in items]
        try:
            response = await self.deps.catalog.call(
                "POST", "/v1/graphql", headers=await self._headers(request_id),
                json={"query": PRODUCTS_QUERY, "variables": {"ids": ids, "limit": len(ids)}})
            products = {p["productId"]: p for p in response.json()["data"]["products"]["items"]}
        except DependencyUnavailable as exc:
            raise SagaError(503, "SERVICE_UNAVAILABLE", f"Service {exc.dependency} indisponible, réessayez dans un instant.") from exc
        except (KeyError, TypeError, ValueError) as exc:
            raise SagaError(502, "CATALOG_ERROR", "Le catalogue a renvoyé une réponse inattendue.") from exc
        missing = [str(i) for i in ids if i not in products]
        if missing:
            raise SagaError(409, "PRODUCT_UNAVAILABLE", f"Produit non disponible à la vente : {', '.join(missing)}.")
        return [{"product_id": i["product_id"], "quantity": i["quantity"], "name": products[i["product_id"]]["name"],
                 "unit_price_cents": products[i["product_id"]]["priceCents"]} for i in items]

    async def reserve(self, order_id: int, request_id: str) -> None:
        """Étape 1 : le stock est mis de côté, rien n'est débité."""
        order = await asyncio.to_thread(repository.get, order_id, None, False)
        try:
            response = await self.deps.inventory.call(
                "POST", "/v1/inventory/reservations", headers=await self._headers(request_id),
                json={"order_id": order_id, "items": [{"product_id": i["product_id"], "quantity": i["quantity"]} for i in order["items"]]})
        except DependencyUnavailable as exc:
            if exc.maybe_applied:
                await self._pending(order_id, "Stock réservé", exc)
            await self._fail(order_id, "Stock réservé", "CANCELLED", "STOCK_UNAVAILABLE", str(exc), request_id)
            raise SagaError(503, "STOCK_UNAVAILABLE", "Le service Stock ne répond pas. La commande est annulée, rien n'a été débité.", order_id) from exc
        if response.status_code != 200:
            reason = response.json().get("code", "STOCK_REFUSED")
            await self._fail(order_id, "Stock réservé", "CANCELLED", reason, response.json().get("message"), request_id)
            raise SagaError(409, reason, "Stock insuffisant pour cette commande.", order_id)
        await self._step(order_id, "Stock réservé", "OK")
        await asyncio.to_thread(repository.change_status, order_id, "PENDING", "AWAITING_PAYMENT", None, request_id)

    async def _claim(self, order_id: int, request_id: str) -> dict[str, Any]:
        """Prend la commande pour une seule action. Faux deuxième clic, annulation simultanée : refusés."""
        if not await asyncio.to_thread(repository.change_status, order_id, "AWAITING_PAYMENT", "PENDING", None, request_id):
            raise SagaError(409, "ORDER_NOT_PAYABLE", "Cette commande n'attend plus de paiement.", order_id)
        return await asyncio.to_thread(repository.get, order_id, None, False)

    async def cancel(self, order_id: int, reason: str, request_id: str) -> None:
        await self._claim(order_id, request_id)
        try:
            await self._release(order_id, request_id)
        except DependencyUnavailable as exc:
            await self._pending(order_id, "Stock rendu", exc)
        await self._step(order_id, "Commande annulée", "COMPENSATED", reason)
        await asyncio.to_thread(repository.change_status, order_id, "PENDING", "CANCELLED", reason, request_id)

    async def pay(self, order_id: int, outcome: str, request_id: str) -> None:
        """Étape 2. La référence de paiement sert de clé d'idempotence : jamais deux débits."""
        order = await self._claim(order_id, request_id)
        try:
            response = await self.deps.payment.call(
                "POST", "/v1/payments",
                headers=await self._headers(request_id, **{"Idempotency-Key": order["payment_reference"]}),
                json={"order_id": order["payment_reference"], "amount_cents": order["total_cents"],
                      "user_id": order["customer_subject"], "simulation_outcome": outcome if outcome == "refused" else None})
        except DependencyUnavailable as exc:
            if exc.maybe_applied:
                await self._pending(order_id, "Paiement", exc)
            await self._refuse(order_id, "CANCELLED", "PAYMENT_UNAVAILABLE", str(exc), request_id)
            raise SagaError(503, "PAYMENT_UNAVAILABLE", "Le paiement ne répond pas. La commande est annulée, le stock est rendu.", order_id) from exc
        if response.status_code not in (200, 201):
            reason = _failure_reason(response)
            await self._refuse(order_id, "PAYMENT_FAILED", reason, None, request_id)
            raise SagaError(422, "PAYMENT_REFUSED", "Paiement refusé. Le stock réservé a été rendu.", order_id)
        await self._step(order_id, "Paiement", "OK", "Paiement accepté")

        # Confirmer. L'argent est encaissé : on ne revient plus en arrière, on réessaie jusqu'au succès.
        await self._confirm(order_id, request_id)

    async def _confirm(self, order_id: int, request_id: str) -> None:
        try:
            response = await self.deps.inventory.call(
                "POST", f"/v1/inventory/reservations/{order_id}/confirm", headers=await self._headers(request_id))
        except DependencyUnavailable as exc:
            await self._pending(order_id, "Stock confirmé", exc)
        if response.status_code != 200:
            LOG.error("confirm_rejected", extra={"order_id": order_id, "status_code": response.status_code})
            raise SagaError(503, "CONFIRMATION_PENDING", "Paiement accepté, confirmation du stock en cours.", order_id)
        await self._step(order_id, "Stock confirmé", "OK")
        await asyncio.to_thread(repository.change_status, order_id, "PENDING", "PAID", None, request_id)

    async def _release(self, order_id: int, request_id: str) -> None:
        response = await self.deps.inventory.call(
            "POST", f"/v1/inventory/reservations/{order_id}/release", headers=await self._headers(request_id))
        if response.status_code != 200:
            raise DependencyUnavailable("inventory", f"HTTP {response.status_code}", True)

    async def _refuse(self, order_id: int, status: str, reason: str, detail: str | None, request_id: str) -> None:
        """Compensation : on rend le stock AVANT de fermer la commande, pour pouvoir reprendre si cela échoue."""
        await self._step(order_id, "Paiement", "FAILED", detail or reason)
        try:
            await self._release(order_id, request_id)
        except DependencyUnavailable as exc:
            await self._pending(order_id, "Stock rendu", exc)
        await self._step(order_id, "Stock rendu", "COMPENSATED")
        await asyncio.to_thread(repository.change_status, order_id, "PENDING", status, reason, request_id)

    async def _fail(self, order_id: int, step: str, status: str, reason: str, detail: str | None, request_id: str) -> None:
        await self._step(order_id, step, "FAILED", detail or reason)
        await asyncio.to_thread(repository.change_status, order_id, "PENDING", status, reason, request_id)

    async def _pending(self, order_id: int, step: str, exc: DependencyUnavailable) -> None:
        await self._step(order_id, step, "FAILED", f"{exc} : reprise automatique")
        raise SagaError(503, "ORDER_PENDING", "Un service tarde à répondre. Votre commande sera terminée automatiquement.", order_id) from exc

    @staticmethod
    async def _step(order_id: int, step: str, outcome: str, detail: str | None = None) -> None:
        LOG.info("saga_step", extra={"order_id": order_id, "step": step, "reason": outcome})
        await asyncio.to_thread(repository.log_step, order_id, step, outcome, detail)

    async def recover(self, order_id: int, request_id: str) -> None:
        """Termine une commande restée PENDING : payée -> on confirme ; sinon -> on rend le stock et on annule."""
        order = await asyncio.to_thread(repository.get, order_id, None, False)
        try:
            response = await self.deps.payment.call(
                "GET", f"/v1/payments/order/{order['payment_reference']}", headers=await self._headers(request_id))
            if response.status_code != 200:
                return
            payments = response.json()
            if any(p["status"] == "paid" for p in payments):
                await self._confirm(order_id, request_id)
                return
            await self._release(order_id, request_id)
        except (DependencyUnavailable, SagaError) as exc:
            LOG.info("recovery_postponed", extra={"order_id": order_id, "reason": str(exc)})
            return
        status, reason = ("PAYMENT_FAILED", "PAYMENT_REFUSED") if payments else ("CANCELLED", "RECOVERED")
        await self._step(order_id, "Reprise automatique", "COMPENSATED", "Stock rendu, commande fermée")
        await asyncio.to_thread(repository.change_status, order_id, "PENDING", status, reason, request_id)


def _failure_reason(response: httpx.Response) -> str:
    try:
        return response.json().get("failure_reason") or "PAYMENT_REFUSED"
    except ValueError:
        return "PAYMENT_REFUSED"
