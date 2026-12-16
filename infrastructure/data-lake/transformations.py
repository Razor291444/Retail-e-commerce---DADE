from __future__ import annotations

import re
import hashlib
import hmac
import os
import json
import uuid
from collections.abc import Iterable, Iterator
from datetime import date, datetime
from decimal import Decimal
from typing import Any

DATASET_PRIMARY_KEYS = {
    "orders.customers": ("id",),
    "orders.orders": ("id", "created_at"),
    "orders.order_items": ("id",),
    "payments.payments": ("id",),
    "inventory.warehouse": ("id",),
    "inventory.stock": ("product_id", "warehouse_id"),
    "inventory.reservations": ("id",),
    "catalog.products": ("product_id",),
    "orders.events": ("event_id",),
}


def json_default(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, bytes):
        return value.hex()
    raise TypeError(f"Unsupported JSON value: {type(value).__name__}")


def safe_dataset_path(dataset: str) -> str:
    return dataset.replace(".", "/")


def parquet_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            key: json.dumps(value, default=json_default, ensure_ascii=False)
            if isinstance(value, (dict, list))
            else str(value)
            if isinstance(value, uuid.UUID)
            else value
            for key, value in row.items()
        }
        for row in rows
    ]


def curate_rows(dataset: str, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    primary_key = DATASET_PRIMARY_KEYS[dataset]
    curated = []
    seen = set()
    for row in rows:
        key = tuple(row.get(field) for field in primary_key)
        if any(value is None for value in key):
            raise ValueError(f"{dataset}: clé primaire incomplète {primary_key}")
        if key in seen:
            raise ValueError(f"{dataset}: clé primaire dupliquée {key}")
        seen.add(key)
        clean = dict(row)
        if isinstance(clean.get("email"), str):
            clean["email"] = clean["email"].strip().lower()
        if isinstance(clean.get("currency"), str):
            clean["currency"] = clean["currency"].strip().upper()
        curated.append(clean)
    return curated


def consumption_rows(dataset: str, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if dataset == "orders.customers":
        return [{"id": row["id"], "created_at": row["created_at"]} for row in rows]
    return rows


def chunks(rows: Iterable[Any], size: int) -> Iterator[list[Any]]:
    chunk = []
    for row in rows:
        chunk.append(row)
        if len(chunk) == size:
            yield chunk
            chunk = []
    if chunk:
        yield chunk



PSEUDO_KEY = os.getenv("LAKE_PSEUDO_KEY", "dev-only-change-me").encode()


def pseudonymise(value: str) -> str:
    """Empreinte HMAC-SHA256 : même email -> même valeur, mais impossible de revenir à l'email."""
    return hmac.new(PSEUDO_KEY, value.strip().lower().encode(), hashlib.sha256).hexdigest()


def protect_personal_data(dataset: str, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Aucune donnée personnelle en clair dans le lac : nom supprimé, email pseudonymisé."""
    if dataset != "orders.customers":
        return rows
    protected = []
    for row in rows:
        clean = {key: value for key, value in row.items() if key not in ("name", "email")}
        if isinstance(row.get("email"), str):
            clean["email_hash"] = pseudonymise(row["email"])
        protected.append(clean)
    return protected


EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def quality_issue(dataset: str, row: dict[str, Any], seen: set) -> str | None:
    """Renvoie la raison du rejet, ou None si la ligne est valide."""
    key = tuple(row.get(field) for field in DATASET_PRIMARY_KEYS[dataset])
    if any(value is None for value in key):
        return "clé primaire manquante"
    if key in seen:
        return "clé primaire en double"
    seen.add(key)
    email = row.get("email")
    if email is not None and not EMAIL_PATTERN.match(str(email).strip()):
        return "email invalide"
    for field, value in row.items():
        if (field.endswith("_cents") or field == "quantity") and isinstance(value, (int, float, Decimal)) and value < 0:
            return f"{field} négatif"
    currency = row.get("currency")
    if currency is not None and len(str(currency).strip()) != 3:
        return "devise invalide"
    return None


def split_valid_rows(dataset: str, rows: list[dict[str, Any]]) -> tuple[list, list]:
    """Sépare les lignes valides des lignes à mettre en quarantaine (avec leur raison)."""
    valid, rejected, seen = [], [], set()
    for row in rows:
        reason = quality_issue(dataset, row, seen)
        if reason is None:
            valid.append(row)
        else:
            rejected.append({**row, "quality_issue": reason})
    return valid, rejected