from __future__ import annotations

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
