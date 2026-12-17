from __future__ import annotations

import json
import logging
import os
import re
import time
import uuid
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, Request, Response
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

try:
    from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
except ImportError:
    HTTPXClientInstrumentor = None
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import ParentBased, TraceIdRatioBased
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest

REQUESTS = Counter(
    "http_server_requests_total",
    "Completed HTTP requests.",
    ("service", "method", "route", "status_code"),
)
ERRORS = Counter(
    "http_server_errors_total",
    "HTTP requests that returned a server error or raised an exception.",
    ("service", "method", "route"),
)
REQUEST_DURATION = Histogram(
    "http_server_request_duration_seconds",
    "HTTP request duration in seconds.",
    ("service", "method", "route"),
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10),
)

_request_id: ContextVar[str] = ContextVar("request_id", default="")


class JsonLogFormatter(logging.Formatter):
    def __init__(self, service_name: str) -> None:
        super().__init__()
        self.service_name = service_name

    def format(self, record: logging.LogRecord) -> str:
        trace_context = trace.get_current_span().get_span_context()
        entry: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
            "level": record.levelname,
            "service": self.service_name,
            "logger": record.name,
            "message": record.getMessage(),
            "request_id": _request_id.get() or None,
            "trace_id": f"{trace_context.trace_id:032x}" if trace_context.is_valid else None,
            "span_id": f"{trace_context.span_id:016x}" if trace_context.is_valid else None,
        }
        for field in ("method", "route", "status_code", "duration_ms", "user", "roles", "reason",
                      "dependency", "order_id", "step", "rows", "status", "product_id", "warehouse_id", "quantity"):
            value = getattr(record, field, None)
            if value is not None:
                entry[field] = value
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False, default=str)


def _configure_json_logging(service_name: str) -> None:
    root = logging.getLogger()
    if not root.handlers:
        root.addHandler(logging.StreamHandler())
    formatter = JsonLogFormatter(service_name)
    for handler in root.handlers:
        handler.setFormatter(formatter)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = name != "uvicorn.access"
    logging.getLogger("httpx").setLevel(logging.WARNING)
    root.setLevel(os.getenv("LOG_LEVEL", "INFO").upper())


def current_request_id() -> str:
    return _request_id.get() or str(uuid.uuid4())


def configure_observability(app: FastAPI, service_name: str) -> None:
    """Métriques, journaux JSON et traces, identiques pour tous les services Python."""
    _configure_json_logging(service_name)
    endpoint = os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4317")
    sample_rate = float(os.getenv("OTEL_TRACES_SAMPLER_ARG", "0.1"))
    if not 0 <= sample_rate <= 1:
        raise ValueError("OTEL_TRACES_SAMPLER_ARG must be between 0 and 1")
    provider = TracerProvider(
        resource=Resource.create({"service.name": service_name}),
        sampler=ParentBased(TraceIdRatioBased(sample_rate)),
    )
    provider.add_span_processor(
        BatchSpanProcessor(OTLPSpanExporter(endpoint=endpoint, insecure=True))
    )
    trace.set_tracer_provider(provider)

    @app.get("/metrics", include_in_schema=False)
    async def metrics() -> Response:
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

    @app.middleware("http")
    async def observe_request(request: Request, call_next: Any) -> Response:
        candidate = request.headers.get("x-request-id", "")[:128]
        request_id = (
            candidate
            if re.fullmatch(r"[0-9a-fA-F-]{36}", candidate)
            else str(uuid.uuid4())
        )
        request.state.request_id = request_id
        token = _request_id.set(request_id)
        started = time.perf_counter()
        status_code = 500
        route = "unmatched"
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = request_id
            return response
        finally:
            route_object = request.scope.get("route")
            route = getattr(route_object, "path", route)
            duration = time.perf_counter() - started
            if route not in ("/metrics", "/health"):
                REQUESTS.labels(service_name, request.method, route, str(status_code)).inc()
                REQUEST_DURATION.labels(service_name, request.method, route).observe(duration)
                if status_code >= 500:
                    ERRORS.labels(service_name, request.method, route).inc()
                logging.getLogger("http.request").info(
                    "request_complete",
                    extra={
                        "method": request.method,
                        "route": route,
                        "status_code": status_code,
                        "duration_ms": round(duration * 1000, 3),
                    },
                )
            _request_id.reset(token)

    FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, excluded_urls="metrics,health")
    if HTTPXClientInstrumentor is not None:     # la trace suit l'appel jusqu'au service suivant
        HTTPXClientInstrumentor().instrument(tracer_provider=provider)
