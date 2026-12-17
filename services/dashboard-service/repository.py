"""Lecture des schémas analytics (écrit par Spark) et lake (écrit par le batch)."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from common.database import pool
from common.messaging import enqueue

PARIS = ZoneInfo("Europe/Paris")
# Alertes sans événement de fin (paiement refusé, pic, panier) : elles quittent l'écran après 24 h.
VISIBLE_ALERTS = "resolved_at IS NULL AND (alert_type IN ('stock_nearout', 'warehouse_saturation') OR occurred_at > now() - interval '24 hours')"


def _totals(conn, start: datetime, end: datetime) -> dict[str, int]:
    created, confirmed, failed, revenue = conn.execute(
        "SELECT COALESCE(sum(orders_created), 0), COALESCE(sum(orders_confirmed), 0), COALESCE(sum(orders_failed), 0), "
        "COALESCE(sum(revenue_cents), 0) FROM analytics.sales_per_minute WHERE window_start >= %s AND window_start < %s",
        (start, end)).fetchone()
    return {"orders_created": int(created), "orders_confirmed": int(confirmed), "orders_failed": int(failed),
            "revenue_cents": int(revenue), "average_basket_cents": round(revenue / confirmed) if confirmed else 0}


def summary(now: datetime | None = None) -> dict[str, Any]:
    """Jour en cours (heure de Paris), comparé à hier à la même heure."""
    now = (now or datetime.now(timezone.utc)).astimezone(PARIS)
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    yesterday = midnight - timedelta(days=1)
    with pool.connection() as conn:
        today = _totals(conn, midnight, now + timedelta(minutes=1))
        before = _totals(conn, yesterday, now - timedelta(days=1))
        rows = conn.execute(
            "SELECT extract(hour FROM window_start AT TIME ZONE 'Europe/Paris')::int, sum(orders_confirmed), sum(revenue_cents) "
            "FROM analytics.sales_per_minute WHERE window_start >= %s GROUP BY 1", (midnight,)).fetchall()
        last, alerts = conn.execute(
            "SELECT (SELECT max(updated_at) FROM analytics.sales_per_minute), "
            f"(SELECT count(*) FROM analytics.alerts WHERE {VISIBLE_ALERTS})").fetchone()
    hours = {r[0]: (int(r[1]), int(r[2])) for r in rows}
    return {"day": midnight.date().isoformat(), "generated_at": now.isoformat(), "today": today, "yesterday_same_time": before,
            "by_hour": [{"hour": h, "orders": hours.get(h, (0, 0))[0], "revenue_cents": hours.get(h, (0, 0))[1]} for h in range(24)],
            "active_alerts": alerts, "last_stream_update": last.isoformat() if last else None, "source": "Spark Structured Streaming"}


def product_sales(product_ids: list[int], hours: int) -> list[dict[str, Any]]:
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT product_id, sum(units_sold), sum(revenue_cents) FROM analytics.product_sales_per_hour "
            "WHERE product_id = ANY(%s) AND window_start > now() - make_interval(hours => %s) GROUP BY product_id",
            (product_ids, hours)).fetchall()
    return [{"product_id": r[0], "units_sold": int(r[1]), "units_per_hour": round(int(r[1]) / hours, 2), "revenue_cents": int(r[2])} for r in rows]


STATUS_FILTERS = {"active": VISIBLE_ALERTS, "resolved": "resolved_at IS NOT NULL", "all": "true"}


def alerts(kind: str | None, status: str, user_id: str | None, limit: int, offset: int) -> dict[str, Any]:
    """user_id : un client ne reçoit que ses propres alertes (paiement refusé, panier abandonné)."""
    scope = f"{STATUS_FILTERS[status]} AND (%(user)s::text IS NULL OR details->>'user_id' = %(user)s)"
    values = {"kind": kind, "user": user_id, "limit": limit, "offset": offset}
    with pool.connection() as conn:
        by_type = dict(conn.execute(f"SELECT alert_type, count(*) FROM analytics.alerts WHERE {scope} GROUP BY 1", values).fetchall())
        rows = conn.execute(
            "SELECT id, alert_type, severity, title, message, source, occurred_at, details - 'user_id', created_at, resolved_at "
            f"FROM analytics.alerts WHERE {scope} AND (%(kind)s::text IS NULL OR alert_type = %(kind)s) "
            "ORDER BY occurred_at DESC, id LIMIT %(limit)s OFFSET %(offset)s", values).fetchall()
    return {"total": by_type.get(kind, 0) if kind else sum(by_type.values()), "by_type": by_type, "limit": limit, "offset": offset,
            "items": [{"id": str(r[0]), "type": r[1], "severity": r[2], "title": r[3], "message": r[4], "source": r[5],
                       "occurred_at": r[6].isoformat(), "details": r[7], "detected_at": r[8].isoformat(),
                       "resolved_at": r[9].isoformat() if r[9] else None} for r in rows]}


def alert_settings() -> list[dict[str, Any]]:
    with pool.connection() as conn:
        rows = conn.execute("SELECT key, value, updated_at FROM analytics.alert_settings ORDER BY key").fetchall()
    return [{"key": r[0], "value": r[1], "updated_at": r[2].isoformat()} for r in rows]


def change_alert_setting(key: str, value: int, user: str) -> None:
    with pool.connection() as conn:
        conn.execute("INSERT INTO analytics.alert_settings(key, value, updated_by) VALUES (%s, %s, %s) ON CONFLICT (key) DO UPDATE "
                     "SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()", (key, value, user))


def lake() -> dict[str, Any]:
    with pool.connection() as conn:
        datasets = conn.execute("SELECT name, zone, description, source, owner, sensitivity, path, columns, row_count, delta_version, updated_at "
                                "FROM lake.datasets ORDER BY array_position(ARRAY['raw','staging','curated','consumption','quarantine'], zone), name").fetchall()
        runs = conn.execute("SELECT run_id, trigger, started_at, finished_at, status, rows_read, rows_rejected, error "
                            "FROM lake.runs ORDER BY started_at DESC LIMIT 10").fetchall()
        quality = conn.execute(
            "SELECT dataset, rule, rows_checked, rows_failed, status FROM lake.quality_results WHERE run_id = "
            "(SELECT run_id FROM lake.runs WHERE status = 'SUCCEEDED' ORDER BY started_at DESC LIMIT 1) ORDER BY dataset, rule").fetchall()
        versions = conn.execute("SELECT dataset, version, committed_at, operation, row_count, revenue_cents FROM lake.versions "
                                "ORDER BY dataset, version DESC LIMIT 60").fetchall()
    return {
        "datasets": [{"name": r[0], "zone": r[1], "description": r[2], "source": r[3], "owner": r[4], "sensitivity": r[5], "path": r[6],
                      "columns": r[7], "row_count": r[8], "delta_version": r[9], "updated_at": r[10].isoformat()} for r in datasets],
        "runs": [{"run_id": str(r[0]), "trigger": r[1], "started_at": r[2].isoformat(), "finished_at": r[3].isoformat() if r[3] else None,
                  "status": r[4], "rows_read": r[5], "rows_rejected": r[6], "error": r[7]} for r in runs],
        "quality": [{"dataset": r[0], "rule": r[1], "rows_checked": r[2], "rows_failed": r[3], "status": r[4]} for r in quality],
        "versions": [{"dataset": r[0], "version": r[1], "committed_at": r[2].isoformat(), "operation": r[3], "row_count": r[4],
                      "revenue_cents": r[5]} for r in versions],
    }


def request_lake_run(user: str) -> bool:
    """Faux si une demande attend déjà."""
    with pool.connection() as conn:
        return conn.execute("INSERT INTO lake.run_requests(requested_by) SELECT %s WHERE NOT EXISTS "
                            "(SELECT 1 FROM lake.run_requests WHERE taken_at IS NULL)", (user,)).rowcount == 1


def stream_freshness() -> float | None:
    with pool.connection() as conn:
        value = conn.execute("SELECT extract(epoch FROM now() - max(updated_at)) FROM analytics.sales_per_minute").fetchone()[0]
    return float(value) if value is not None else None


def record_click(event_type: str, session_id: str, payload: dict[str, Any], occurred_at: datetime) -> str:
    with pool.connection() as conn:
        return str(enqueue(conn, "analytics.clickstream_outbox", "clickstream-events", session_id, event_type,
                           json.loads(json.dumps({**payload, "session_id": session_id})), session_id, occurred_at))
