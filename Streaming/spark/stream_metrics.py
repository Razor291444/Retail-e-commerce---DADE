from __future__ import annotations

import json
import logging
import os
from collections.abc import Callable
from datetime import datetime, timezone
from functools import wraps
from typing import Any

from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import ParentBased, TraceIdRatioBased
from prometheus_client import Counter, Gauge, Histogram, start_http_server

STREAM_EVENTS = Counter(
    "remarket_stream_events_processed_total",
    "Events processed by each streaming pipeline.",
    ("pipeline",),
)
STREAM_QUARANTINED = Counter(
    "remarket_stream_events_quarantined_total",
    "Invalid streaming events sent to quarantine.",
    ("pipeline",),
)
STREAM_ALERTS = Counter(
    "remarket_stream_alerts_created_total",
    "Business alerts persisted by alert type.",
    ("alert_type",),
)
for _kind in ("stock_nearout", "payment_failed", "order_spike", "cart_abandoned", "warehouse_saturation"):
    STREAM_ALERTS.labels(_kind)      # visible à 0, sinon la première alerte n'est pas comptée
STREAM_LAG = Gauge(
    "remarket_stream_kafka_lag_messages",
    "Maximum Kafka offsets behind the latest broker offset.",
    ("query",),
)
STREAM_BATCH_DURATION = Histogram(
    "remarket_stream_batch_duration_seconds",
    "Spark trigger execution duration.",
    ("query",),
    buckets=(0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60),
)
STREAM_WATERMARK_DROPPED = Counter(
    "remarket_stream_watermark_dropped_rows_total",
    "Rows discarded because they arrived behind the event-time watermark.",
    ("query",),
)
STREAM_LAST_BATCH = Gauge(
    "remarket_stream_last_batch_timestamp_seconds",
    "Unix timestamp of the last completed Spark batch.",
    ("query",),
)
STREAM_CHECKPOINT_RECOVERED = Gauge(
    "remarket_stream_checkpoint_recovered",
    "Whether the current Spark process resumed a query from a nonzero checkpoint batch.",
    ("query",),
)
STREAM_QUERY_FAILURES = Counter(
    "remarket_stream_query_failures_total",
    "Spark streaming queries that terminated with an exception.",
    ("query",),
)


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        span_context = trace.get_current_span().get_span_context()
        entry: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
            "level": record.levelname,
            "service": "spark-streaming",
            "logger": record.name,
            "message": record.getMessage(),
            "trace_id": f"{span_context.trace_id:032x}" if span_context.is_valid else None,
            "span_id": f"{span_context.span_id:016x}" if span_context.is_valid else None,
        }
        for field in ("query", "batch_id", "rows", "lag", "watermark", "error", "alert_type", "severity"):
            value = getattr(record, field, None)
            if value is not None:
                entry[field] = value
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False, default=str)


def configure_json_logging() -> None:
    root = logging.getLogger()
    if not root.handlers:
        root.addHandler(logging.StreamHandler())
    for handler in root.handlers:
        handler.setFormatter(JsonLogFormatter())
    root.setLevel(logging.INFO)
    logging.getLogger("py4j").setLevel(logging.WARNING)


def start_metrics_server(port: int = 9100) -> None:
    start_http_server(port, addr="0.0.0.0")


def configure_tracing() -> None:
    sample_rate = float(os.environ.get("OTEL_TRACES_SAMPLER_ARG", "0.1"))
    if not 0 <= sample_rate <= 1:
        raise ValueError("OTEL_TRACES_SAMPLER_ARG must be between 0 and 1")
    provider = TracerProvider(
        resource=Resource.create({"service.name": "spark-streaming"}),
        sampler=ParentBased(TraceIdRatioBased(sample_rate)),
    )
    provider.add_span_processor(
        BatchSpanProcessor(
            OTLPSpanExporter(
                endpoint=os.environ.get(
                    "OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4317"
                ),
                insecure=True,
            )
        )
    )
    trace.set_tracer_provider(provider)


def trace_batch(
    operation: str,
) -> Callable[[Callable[[Any, int], Any]], Callable[[Any, int], Any]]:
    def decorate(callback: Callable[[Any, int], Any]) -> Callable[[Any, int], Any]:
        @wraps(callback)
        def wrapped(batch: Any, batch_id: int) -> Any:
            with trace.get_tracer("remarket.spark_stream").start_as_current_span(
                operation
            ) as span:
                span.set_attribute("spark.batch.id", batch_id)
                return callback(batch, batch_id)

        return wrapped

    return decorate
