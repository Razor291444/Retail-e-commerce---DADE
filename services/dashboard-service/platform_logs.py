"""Journaux de tous les conteneurs, rassemblés dans Loki par le collecteur OpenTelemetry."""
from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from typing import Any

import httpx

LOKI = os.getenv("LOKI_URL", "http://loki:3100")
LEVELS = {"all": "", "warning": ' | level=~"(?i)warn.*|error|critical|fatal"', "error": ' | level=~"(?i)error|critical|fatal"'}
HIDDEN = {"message", "timestamp", "@timestamp", "level", "service", "logger", "logger_name", "thread_name", "@version", "level_value",
          "span_id", "spanId"}


def _entry(service: str, nanoseconds: str, line: str) -> dict[str, Any]:
    try:
        body = json.loads(line)
        if not isinstance(body, dict):
            raise ValueError
    except ValueError:                                  # Kafka, PostgreSQL... écrivent du texte simple
        body = {"message": line.strip()}
    if "RequestPath" in body:                           # la passerelle écrit trente champs par requête : on garde l'essentiel
        status = int(body.get("DownstreamStatus") or 0)
        body = {"message": f"{body.get('RequestMethod')} {body['RequestPath']} : {status}", "status_code": status,
                "level": "ERROR" if status >= 500 else body.get("level"), "trace_id": body.get("TraceId"),
                "duration_ms": round((body.get("Duration") or 0) / 1e6, 1)}
    return {"at": datetime.fromtimestamp(int(nanoseconds) / 1e9, timezone.utc).isoformat(), "service": service,
            "level": str(body.get("level") or "INFO").upper(), "message": str(body.get("message", ""))[:500],
            "details": {k: v for k, v in body.items() if k not in HIDDEN and v not in (None, "") and k != "exception"},
            "exception": str(body["exception"])[-1500:] if body.get("exception") else None}


async def collect(client: httpx.AsyncClient, service: str | None, level: str, search: str, minutes: int, limit: int) -> list[dict[str, Any]]:
    query = f'{{service_name=~"{service or ".+"}"}}'
    if search:
        query += " |= " + json.dumps(search, ensure_ascii=False)
    if LEVELS[level]:
        query += ' | json level="level"' + LEVELS[level]
    now = time.time_ns()
    response = await client.get(f"{LOKI}/loki/api/v1/query_range", timeout=8, params={
        "query": query, "limit": limit, "direction": "backward", "start": now - minutes * 60 * 10**9, "end": now})
    response.raise_for_status()
    lines = [_entry(stream["stream"].get("service_name", "?"), at, line)
             for stream in response.json()["data"]["result"] for at, line in stream["values"]]
    return sorted(lines, key=lambda entry: entry["at"], reverse=True)[:limit]
