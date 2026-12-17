"""Santé des services, calculée à partir des métriques relevées par Prometheus."""
from __future__ import annotations

import asyncio
import math
import os

import httpx

PROMETHEUS = os.getenv("PROMETHEUS_URL", "http://prometheus:9090")
LATENCY_TARGET_MS, ERROR_TARGET_PCT = 500, 5
SERVICES = {
    "order-service": ("Commandes", "API REST"), "inventory-service": ("Stock", "API REST"),
    "catalog-service": ("Catalogue", "API GraphQL"), "payment-service": ("Paiement", "API REST"),
    "auth-service": ("Authentification", "API REST"), "dashboard-service": ("Dashboard", "API REST"),
    "gateway-authz": ("Contrôle d'accès", "Passerelle"), "spark-streaming": ("Spark Streaming", "Traitement temps réel"),
    "lakehouse": ("Data Lake", "Traitement batch"),
}
# Python et Spring exposent les mêmes mesures sous deux noms : on les additionne dans une seule requête.
RATE = ('sum by (job) (rate(http_server_requests_total[1m])) or sum by (job) '
        '(rate(http_server_requests_seconds_count{uri!~"/actuator.*"}[1m]))')
ERRORS = ('sum by (job) (rate(http_server_errors_total[1m])) or sum by (job) '
          '(rate(http_server_requests_seconds_count{uri!~"/actuator.*",status=~"5.."}[1m]))')
P95 = ('1000 * histogram_quantile(0.95, sum by (job, le) (rate(http_server_request_duration_seconds_bucket[1m])) or '
       'sum by (job, le) (rate(http_server_requests_seconds_bucket{uri!~"/actuator.*"}[1m])))')
QUERIES = {
    "up": "up", "rate": RATE, "errors": ERRORS, "p95": P95,
    "breakers": "circuit_breaker_state", "lag": "sum(remarket_stream_kafka_lag_messages)",
    "alerts": 'ALERTS{alertstate="firing"}', "denied": "sum by (status) (increase(authz_denied_total[1h]))",
    "outbox": "sum(outbox_pending_events)",
    "orders": "sum by (status) (increase(market_orders_total[1h]))",
    "business_alerts": "sum by (alert_type) (increase(remarket_stream_alerts_created_total[1h]))",
    "stock": "max by (state) (market_stock_products)",
}


def _number(value: str) -> float | None:
    number = float(value)
    return None if math.isnan(number) or math.isinf(number) else number


async def collect(client: httpx.AsyncClient, freshness: float | None) -> dict:
    async def query(expression: str) -> list[dict]:
        response = await client.get(f"{PROMETHEUS}/api/v1/query", params={"query": expression}, timeout=3)
        response.raise_for_status()
        return response.json()["data"]["result"]

    results = dict(zip(QUERIES, await asyncio.gather(*(query(q) for q in QUERIES.values()))))
    by_job = {name: {r["metric"].get("job"): _number(r["value"][1]) for r in results[name]} for name in ("up", "rate", "errors", "p95")}
    services = []
    for job, (label, kind) in SERVICES.items():
        up, rate, p95 = by_job["up"].get(job), by_job["rate"].get(job) or 0.0, by_job["p95"].get(job)
        error_pct = 100 * (by_job["errors"].get(job) or 0.0) / rate if rate else 0.0
        state = ("ARRÊTÉ" if up != 1 else
                 "DÉGRADÉ" if error_pct > ERROR_TARGET_PCT or (p95 or 0) > LATENCY_TARGET_MS else "OK")
        services.append({"job": job, "name": label, "kind": kind, "state": state, "requests_per_second": round(rate, 2),
                         "error_rate_pct": round(error_pct, 1), "p95_ms": round(p95) if p95 is not None else None})
    states = {0: "FERMÉ", 1: "SEMI-OUVERT", 2: "OUVERT"}
    lag = _number(results["lag"][0]["value"][1]) if results["lag"] else None
    return {
        "services": services,
        "circuit_breakers": [{"dependency": r["metric"]["dependency"], "state": states.get(int(float(r["value"][1])), "?")}
                             for r in results["breakers"]],
        "stream": {"lag_messages": lag, "freshness_seconds": freshness,
                   "outbox_pending": _number(results["outbox"][0]["value"][1]) if results["outbox"] else None},
        "firing_alerts": [{"name": r["metric"].get("alertname"), "target": r["metric"].get("job") or r["metric"].get("dependency", ""),
                           "severity": r["metric"].get("severity", "warning")} for r in results["alerts"]],
        "denied_last_hour": {r["metric"]["status"]: round(float(r["value"][1])) for r in results["denied"]},
        "business": {
            "orders_last_hour": {r["metric"]["status"]: round(float(r["value"][1])) for r in results["orders"]},
            "alerts_last_hour": {r["metric"]["alert_type"]: round(float(r["value"][1])) for r in results["business_alerts"]},
            "stock": {r["metric"]["state"]: round(float(r["value"][1])) for r in results["stock"]},
        },
        "targets": {"p95_ms": LATENCY_TARGET_MS, "error_rate_pct": ERROR_TARGET_PCT, "lag_messages": 1000},
    }
