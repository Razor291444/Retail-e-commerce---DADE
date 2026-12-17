from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any


@dataclass(frozen=True)
class AlertPolicy:
    order_spike_count: int
    cart_abandoned_minutes: int
    warehouse_fill_pct: int = 90

    def __post_init__(self) -> None:
        if self.order_spike_count < 1:
            raise ValueError("order_spike_count must be positive")
        if self.cart_abandoned_minutes < 1:
            raise ValueError("cart_abandoned_minutes must be positive")
        if not 1 <= self.warehouse_fill_pct <= 100:
            raise ValueError("warehouse_fill_pct must be between 1 and 100")


_REASONS = {
    "AMOUNT_LIMIT_EXCEEDED_200_EUR": "montant au-dessus de 200 €",
    "SIMULATION_REFUSED": "carte refusée",
}


def _euros(cents: Any) -> str:
    return f" de {cents / 100:.2f} €".replace(".", ",") if isinstance(cents, int) else ""


def parse_occurred_at(value: str | datetime) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    else:
        # Java écrit des nanosecondes, Python lit des microsecondes : on garde 6 chiffres.
        text = re.sub(r"\.(\d+)", lambda m: "." + m.group(1)[:6].ljust(6, "0"), value.replace("Z", "+00:00"))
        parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        raise ValueError("occurred_at must include a timezone")
    return parsed.astimezone(timezone.utc)


def is_late_event(occurred_at: datetime, watermark: datetime) -> bool:
    return parse_occurred_at(occurred_at) < parse_occurred_at(watermark)


def stock_alert(event: dict[str, Any]) -> dict[str, Any] | None:
    if event["event_type"] != "stock_updated":
        return None

    payload = event["payload"]
    product_id = payload.get("product_id")
    warehouse_id = payload.get("warehouse_id")
    threshold = payload.get("reorder_threshold")
    available = payload.get("available_quantity")
    if available is None and payload.get("quantity") is not None:
        available = payload["quantity"] - payload.get("reserved_quantity", 0)
    if any(value is None for value in (product_id, warehouse_id, threshold, available)):
        raise ValueError("stock_updated requires product, warehouse, available quantity and threshold")
    if not all(isinstance(value, int) for value in (product_id, warehouse_id, threshold, available)):
        raise ValueError("stock_updated numeric fields must be integers")
    if threshold < 0 or available < 0:
        raise ValueError("stock threshold and available quantity cannot be negative")
    if available > threshold:
        return None

    return {
        "type": "stock_nearout",
        "severity": "critical" if available == 0 else "warning",
        "title": "Rupture de stock" if available == 0 else "Stock bas",
        "message": f"Produit {product_id}, entrepôt {warehouse_id} : "
        + ("plus aucune unité disponible" if available == 0 else f"{available} unité(s) disponible(s)")
        + f", seuil de réapprovisionnement {threshold}.",
        "source": event["source"],
        "occurred_at": event["occurred_at"],
        "details": {
            "product_id": product_id,
            "warehouse_id": warehouse_id,
            "available_quantity": available,
            "reorder_threshold": threshold,
        },
        "entity_key": f"{product_id}:{warehouse_id}",
    }


def warehouse_alert(event: dict[str, Any], limit_pct: float) -> dict[str, Any] | None:
    payload = event["payload"]
    rate, warehouse_id = payload.get("fill_rate_pct"), payload.get("warehouse_id")
    if not isinstance(rate, (int, float)) or not isinstance(warehouse_id, int):
        raise ValueError("warehouse_capacity_updated requires warehouse_id and fill_rate_pct")
    if rate <= limit_pct:
        return None
    name = payload.get("name") or f"Entrepôt {warehouse_id}"
    return {
        "type": "warehouse_saturation",
        "severity": "critical" if rate >= (limit_pct + 100) / 2 else "warning",
        "title": "Entrepôt presque plein",
        "message": f"{name} est rempli à {rate:g} % (limite : {limit_pct:g} %).",
        "source": event["source"],
        "occurred_at": event["occurred_at"],
        "details": {"warehouse_id": warehouse_id, "fill_rate_pct": rate, "threshold": limit_pct},
    }


def payment_alert(event: dict[str, Any]) -> dict[str, Any] | None:
    if event["event_type"] != "payment_failed":
        return None

    payload = event["payload"]
    payment_id = payload.get("payment_id")
    order_id = payload.get("order_id")
    if payment_id is None and order_id is None:
        raise ValueError("payment_failed requires a payment_id or order_id")
    failure_reason = payload.get("failure_reason") or payload.get("reason") or "non précisée"
    return {
        "type": "payment_failed",
        "severity": "critical",
        "title": "Échec de paiement",
        "message": f"Paiement refusé{_euros(payload.get('amount_cents'))} : {_REASONS.get(failure_reason, failure_reason)}.",
        "source": event["source"],
        "occurred_at": event["occurred_at"],
        "details": {
            "payment_id": payment_id,
            "order_id": order_id,
            "failure_reason": failure_reason,
            "amount_cents": payload.get("amount_cents"),
            **({"user_id": payload["user_id"]} if payload.get("user_id") else {}),
        },
    }


def order_spike_alert(
    source: str,
    count: int,
    threshold: int,
    window_start: datetime,
) -> dict[str, Any] | None:
    if threshold < 1:
        raise ValueError("threshold must be positive")
    if count < threshold:
        return None
    start = parse_occurred_at(window_start)
    return {
        "type": "order_spike",
        "severity": "warning",
        "title": "Pic de commandes",
        "message": f"{count} commandes en une minute (seuil : {threshold}).",
        "source": source,
        "occurred_at": start,
        "details": {
            "orders_created": count,
            "threshold": threshold,
            "window_start": start.isoformat(),
            "window_end": (start + timedelta(minutes=1)).isoformat(),
        },
    }


def cart_is_abandoned(
    last_cart_at: datetime,
    checkout_started_at: datetime | None,
    now: datetime,
    abandonment_minutes: int,
) -> bool:
    if abandonment_minutes < 1:
        raise ValueError("abandonment_minutes must be positive")
    last_cart = parse_occurred_at(last_cart_at)
    current_time = parse_occurred_at(now)
    if checkout_started_at is not None and parse_occurred_at(checkout_started_at) >= last_cart:
        return False
    return last_cart <= current_time - timedelta(minutes=abandonment_minutes)


def cart_abandonment_alert(
    session_id: str,
    source: str,
    last_cart_at: datetime,
    user_id: str | None = None,
    threshold_minutes: int | None = None,
) -> dict[str, Any]:
    if not session_id:
        raise ValueError("session_id is required")
    occurred_at = parse_occurred_at(last_cart_at)
    return {
        "type": "cart_abandoned",
        "severity": "info",
        "title": "Panier abandonné",
        "message": "Un client a rempli son panier sans passer commande.",
        "source": source,
        "occurred_at": occurred_at,
        "details": {"session_id": session_id, "last_cart_at": occurred_at.isoformat(), "threshold_minutes": threshold_minutes,
                    **({"user_id": user_id} if user_id else {})},
        "dedupe_key": f"cart_abandoned:{session_id}:{occurred_at.isoformat()}",
    }
