from __future__ import annotations

import json
import logging
import os
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import boto3
import psycopg
import pyarrow as pa
import pyarrow.parquet as pq
from botocore.config import Config
from botocore.exceptions import ClientError
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import ParentBased, TraceIdRatioBased
from prometheus_client import Counter, Gauge, Histogram, start_http_server
from psycopg.rows import dict_row
from pymongo import MongoClient
from transformations import (
    DATASET_PRIMARY_KEYS,
    chunks,
    consumption_rows,
    curate_rows,
    json_default,
    parquet_rows,
    safe_dataset_path,
    protect_personal_data,
    split_valid_rows,
)

LOG = logging.getLogger("remarket.data_lake")
TRACER = trace.get_tracer("remarket.data_lake")
INGESTION_RUNS = Counter(
    "remarket_datalake_ingestion_runs_total",
    "Completed Data Lake ingestion runs.",
    ("dataset", "mode", "status"),
)
INGESTION_ROWS = Counter(
    "remarket_datalake_rows_written_total",
    "Rows successfully written to the Data Lake.",
    ("dataset", "mode"),
)
INGESTION_DURATION = Histogram(
    "remarket_datalake_ingestion_duration_seconds",
    "Data Lake ingestion run duration.",
    ("dataset", "mode"),
)
OUTBOX_PENDING = Gauge(
    "remarket_datalake_outbox_pending_events",
    "Order events waiting to be ingested into the Data Lake.",
)
PIPELINE_FAILURES = Counter(
    "remarket_datalake_pipeline_failures_total",
    "Data Lake worker cycles that failed.",
)
LAST_SUCCESS = Gauge(
    "remarket_datalake_last_success_timestamp_seconds",
    "Unix timestamp of the last successful ingestion run.",
    ("dataset",),
)


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        span_context = trace.get_current_span().get_span_context()
        entry = {
            "timestamp": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
            "level": record.levelname,
            "service": "data-lake",
            "logger": record.name,
            "message": record.getMessage(),
            "trace_id": f"{span_context.trace_id:032x}" if span_context.is_valid else None,
            "span_id": f"{span_context.span_id:016x}" if span_context.is_valid else None,
        }
        for field in ("dataset", "mode", "rows", "bucket", "metrics_port"):
            value = getattr(record, field, None)
            if value is not None:
                entry[field] = value
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False, default=str)
DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://remarket:remarket@postgres:5432/remarket"
)
MONGO_URI = os.getenv("MONGO_URI", "mongodb://mongodb:27017")
MONGO_DATABASE = os.getenv("MONGO_DATABASE", "remarket")
S3_ENDPOINT = os.getenv("S3_ENDPOINT", "http://rustfs:9000")
S3_BUCKET = os.getenv("S3_BUCKET", "remarket-lake")
S3_ACCESS_KEY = os.getenv("S3_ACCESS_KEY", "remarket")
S3_SECRET_KEY = os.getenv("S3_SECRET_KEY", "remarket-change-me")
BATCH_INTERVAL_SECONDS = int(os.getenv("BATCH_INTERVAL_SECONDS", "900"))
STREAM_POLL_SECONDS = int(os.getenv("STREAM_POLL_SECONDS", "2"))
STREAM_BATCH_SIZE = int(os.getenv("STREAM_BATCH_SIZE", "500"))
BATCH_CHUNK_SIZE = int(os.getenv("BATCH_CHUNK_SIZE", "5000"))
for setting_name, setting_value in (
    ("BATCH_INTERVAL_SECONDS", BATCH_INTERVAL_SECONDS),
    ("STREAM_POLL_SECONDS", STREAM_POLL_SECONDS),
    ("STREAM_BATCH_SIZE", STREAM_BATCH_SIZE),
    ("BATCH_CHUNK_SIZE", BATCH_CHUNK_SIZE),
):
    if setting_value <= 0:
        raise ValueError(f"{setting_name} must be a positive integer")

POSTGRES_TABLES = {
    "orders.customers": "SELECT * FROM orders.customers ORDER BY id",
    "orders.orders": "SELECT * FROM orders.orders ORDER BY created_at, id",
    "orders.order_items": "SELECT * FROM orders.order_items ORDER BY id",
    "payments.payments": "SELECT * FROM payments.payments ORDER BY id",
    "inventory.warehouse": "SELECT * FROM inventory.warehouse ORDER BY id",
    "inventory.stock": "SELECT * FROM inventory.stock ORDER BY product_id, warehouse_id",
    "inventory.reservations": "SELECT * FROM inventory.reservations ORDER BY id",
}

DATASETS = {
    **{
        name: {
            "description": f"Snapshot batch de la table opérationnelle {name}.",
            "source": "PostgreSQL",
            "mode": "batch",
            "primary_key": ",".join(DATASET_PRIMARY_KEYS[name]),
            "classification": (
                "pseudonymised" if name == "orders.customers" else "internal"
            ),
        }
        for name in POSTGRES_TABLES
    },
    "catalog.products": {
        "description": "Snapshot des produits publiés dans le catalogue.",
        "source": "MongoDB catalog.catalog",
        "mode": "batch",
        "primary_key": "product_id",
        "classification": "internal",
    },
    "orders.events": {
        "description": "Événements order.created capturés depuis l’outbox transactionnelle.",
        "source": "PostgreSQL orders.lake_outbox",
        "mode": "streaming",
        "primary_key": "event_id",
        "classification": "internal",
    },
}


class LakeWriter:
    def __init__(self) -> None:
        self.client = boto3.client(
            "s3",
            endpoint_url=S3_ENDPOINT,
            aws_access_key_id=S3_ACCESS_KEY,
            aws_secret_access_key=S3_SECRET_KEY,
            region_name="us-east-1",
            config=Config(s3={"addressing_style": "path"}),
        )
        self._ensure_bucket()

    def _ensure_bucket(self) -> None:
        try:
            self.client.head_bucket(Bucket=S3_BUCKET)
        except ClientError as error:
            status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
            code = error.response.get("Error", {}).get("Code")
            if status != 404 and code not in {"404", "NoSuchBucket"}:
                raise
            self.client.create_bucket(Bucket=S3_BUCKET)

    def write_records(
        self, zone: str, dataset: str, rows: list[dict[str, Any]], key_suffix: str
    ) -> str | None:
        if not rows:
            return None
        now = datetime.now(timezone.utc)
        partition = now.strftime("%Y-%m-%d")
        base = (
            f"{zone}/{safe_dataset_path(dataset)}/ingest_date={partition}/{key_suffix}"
        )

        table = pa.Table.from_pylist(parquet_rows(rows))
        parquet_buffer = pa.BufferOutputStream()
        pq.write_table(table, parquet_buffer, compression="zstd")
        parquet_key = f"{base}.parquet"
        self.client.put_object(
            Bucket=S3_BUCKET,
            Key=parquet_key,
            Body=parquet_buffer.getvalue().to_pybytes(),
        )

        if zone == "raw":
            jsonl = (
                "\n".join(
                    json.dumps(row, default=json_default, ensure_ascii=False)
                    for row in rows
                )
                + "\n"
            )
            self.client.put_object(
                Bucket=S3_BUCKET,
                Key=f"{base}.jsonl",
                Body=jsonl.encode("utf-8"),
                ContentType="application/x-ndjson",
            )
        return parquet_key


def initialize_catalog() -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("CREATE SCHEMA IF NOT EXISTS lake_catalog")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS lake_catalog.datasets (
                dataset_name TEXT PRIMARY KEY,
                description TEXT NOT NULL,
                source TEXT NOT NULL,
                ingestion_mode TEXT NOT NULL,
                primary_key TEXT NOT NULL,
                classification TEXT NOT NULL,
                registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """)
        
        conn.execute("""
            CREATE TABLE IF NOT EXISTS lake_catalog.ingestion_runs (
                run_id UUID PRIMARY KEY,
                dataset_name TEXT NOT NULL REFERENCES lake_catalog.datasets(dataset_name),
                ingestion_mode TEXT NOT NULL,
                source_ref TEXT NOT NULL,
                target_key TEXT,
                row_count INTEGER NOT NULL,
                status TEXT NOT NULL CHECK (status IN ('SUCCEEDED', 'FAILED')),
                started_at TIMESTAMPTZ NOT NULL,
                completed_at TIMESTAMPTZ NOT NULL,
                error_message TEXT
            )
            """)

        conn.execute(
            "ALTER TABLE lake_catalog.ingestion_runs ADD COLUMN IF NOT EXISTS rejected_count INTEGER NOT NULL DEFAULT 0"
        )

            
        conn.execute("""
            CREATE TABLE IF NOT EXISTS lake_catalog.checkpoints (
                checkpoint_name TEXT PRIMARY KEY,
                checkpoint_value BIGINT NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS orders.lake_outbox (
                event_key BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                event_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
                event_type TEXT NOT NULL,
                payload JSONB NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                processed_at TIMESTAMPTZ
            )
            """)
        conn.execute(
            "ALTER TABLE orders.lake_outbox ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ"
        )
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_lake_outbox_unprocessed
            ON orders.lake_outbox (event_key) WHERE processed_at IS NULL
            """)
        for name, metadata in DATASETS.items():
            conn.execute(
                """
                INSERT INTO lake_catalog.datasets
                    (dataset_name, description, source, ingestion_mode, primary_key, classification)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (dataset_name) DO UPDATE SET
                    description = EXCLUDED.description,
                    source = EXCLUDED.source,
                    ingestion_mode = EXCLUDED.ingestion_mode,
                    primary_key = EXCLUDED.primary_key,
                    classification = EXCLUDED.classification
                """,
                (
                    name,
                    metadata["description"],
                    metadata["source"],
                    metadata["mode"],
                    metadata["primary_key"],
                    metadata["classification"],
                ),
            )
        conn.commit()


def record_run(
    dataset: str,
    mode: str,
    source_ref: str,
    target_key: str | None,
    row_count: int,
    started_at: datetime,
    status: str = "SUCCEEDED",
    error_message: str | None = None,
    run_id: uuid.UUID | None = None,
    rejected_count: int = 0,
) -> None:
    completed_at = datetime.now(timezone.utc)
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(
            """
            INSERT INTO lake_catalog.ingestion_runs
                (run_id, dataset_name, ingestion_mode, source_ref, target_key, row_count,
                 status, started_at, completed_at, error_message, rejected_count)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, now(), %s, %s)
            """,
            (
                run_id or uuid.uuid4(),
                dataset,
                mode,
                source_ref,
                target_key,
                row_count,
                status,
                started_at,
                error_message,
                rejected_count,
            ),
        )
    INGESTION_RUNS.labels(dataset, mode, status.lower()).inc()
    if status == "SUCCEEDED":
        INGESTION_ROWS.labels(dataset, mode).inc(row_count)
        LAST_SUCCESS.labels(dataset).set(completed_at.timestamp())
    INGESTION_DURATION.labels(dataset, mode).observe(
        max(0, (completed_at - started_at).total_seconds())
    )


def load_postgres_batch(writer: LakeWriter) -> None:
    for dataset, query in POSTGRES_TABLES.items():
        run_id = uuid.uuid4()
        started = datetime.now(timezone.utc)
        row_count = 0
        rejected_count = 0
        target_prefix = f"curated/{safe_dataset_path(dataset)}/ingest_date={started:%Y-%m-%d}/snapshot-{run_id}"
        with psycopg.connect(DATABASE_URL) as conn:
            cursor = conn.cursor(name=f"lake_{uuid.uuid4().hex}", row_factory=dict_row)
            cursor.execute(query)
            for part, rows in enumerate(
                iter(lambda: cursor.fetchmany(BATCH_CHUNK_SIZE), [])
            ):
                suffix = f"snapshot-{run_id}-part-{part:05d}"
                valid, rejected = split_valid_rows(dataset, rows)
                rows = protect_personal_data(dataset, rows)
                valid = protect_personal_data(dataset, valid)
                rejected = protect_personal_data(dataset, rejected)
                writer.write_records("raw", dataset, rows, suffix)
                writer.write_records("staging", dataset, rows, suffix)
                writer.write_records("quarantine", dataset, rejected, suffix)
                curated = curate_rows(dataset, valid)
                writer.write_records("curated", dataset, curated, suffix)
                writer.write_records(
                    "consumption", dataset, consumption_rows(dataset, curated), suffix
                )
                row_count += len(rows)
                rejected_count += len(rejected)
        record_run(
            dataset, "batch", dataset, target_prefix, row_count, started, run_id=run_id, rejected_count=rejected_count
        )
        LOG.info("Batch %s: %d lignes -> %s", dataset, row_count, target_prefix)

    run_id = uuid.uuid4()
    started = datetime.now(timezone.utc)
    mongo = MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000)
    row_count = 0
    target_prefix = (
        f"curated/catalog/products/ingest_date={started:%Y-%m-%d}/snapshot-{run_id}"
    )
    try:
        collection = mongo[MONGO_DATABASE]["catalog"]
        cursor = (
            collection.find({}, {"_id": 0})
            .sort("product_id", 1)
            .batch_size(BATCH_CHUNK_SIZE)
        )
        for part, rows in enumerate(chunks(cursor, BATCH_CHUNK_SIZE)):
            suffix = f"snapshot-{run_id}-part-{part:05d}"
            writer.write_records("raw", "catalog.products", rows, suffix)
            staging_rows = [
                {
                    **row,
                    "attributes_json": json.dumps(
                        row.get("attributes", {}),
                        default=json_default,
                        ensure_ascii=False,
                    ),
                }
                for row in rows
            ]
            for row in staging_rows:
                row.pop("attributes", None)
            writer.write_records("staging", "catalog.products", staging_rows, suffix)
            curated_rows = [
                {
                    key: row.get(key)
                    for key in (
                        "product_id",
                        "barcode",
                        "name",
                        "brand",
                        "category",
                        "subcategory",
                        "price_cents",
                        "currency",
                        "status",
                        "created_at",
                        "updated_at",
                        "attributes_json",
                    )
                }
                for row in staging_rows
            ]
            curated_rows = curate_rows("catalog.products", curated_rows)
            writer.write_records("curated", "catalog.products", curated_rows, suffix)
            writer.write_records(
                "consumption",
                "catalog.products",
                consumption_rows("catalog.products", curated_rows),
                suffix,
            )
            row_count += len(rows)
    finally:
        mongo.close()
    record_run(
        "catalog.products",
        "batch",
        "MongoDB catalog.catalog",
        target_prefix,
        row_count,
        started,
        run_id=run_id,
    )
    LOG.info(
        "Batch catalog.products: %d lignes -> %s",
        row_count,
        target_prefix,
    )


def stream_order_events(writer: LakeWriter) -> int:
    checkpoint_name = "orders.lake_outbox"
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(
            "INSERT INTO lake_catalog.checkpoints (checkpoint_name) VALUES (%s) ON CONFLICT DO NOTHING",
            (checkpoint_name,),
        )
        events = (
            conn.cursor(row_factory=dict_row)
            .execute(
                """
            SELECT event_key, event_id, event_type, payload, created_at
            FROM orders.lake_outbox
            WHERE processed_at IS NULL
            ORDER BY event_key
            LIMIT %s
            """,
                (STREAM_BATCH_SIZE,),
            )
            .fetchall()
        )
        pending_count = conn.execute(
            "SELECT count(*) FROM orders.lake_outbox WHERE processed_at IS NULL"
        ).fetchone()[0]
        OUTBOX_PENDING.set(pending_count)

    if not events:
        return 0

    started = datetime.now(timezone.utc)
    suffix = f"events-{events[0]['event_key']}-{events[-1]['event_key']}"
    rows = [
        {
            "event_key": event["event_key"],
            "event_id": str(event["event_id"]),
            "event_type": event["event_type"],
            "payload": event["payload"],
            "created_at": event["created_at"],
        }
        for event in events
    ]
    curated_rows = curate_rows("orders.events", rows)
    raw_key = writer.write_records("raw", "orders.events", rows, suffix)
    staging_key = writer.write_records("staging", "orders.events", rows, suffix)
    curated_key = writer.write_records("curated", "orders.events", curated_rows, suffix)
    writer.write_records(
        "consumption",
        "orders.events",
        consumption_rows("orders.events", curated_rows),
        suffix,
    )

    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(
            """
            UPDATE orders.lake_outbox
            SET processed_at = now()
            WHERE event_key = ANY(%s) AND processed_at IS NULL
            """,
            ([event["event_key"] for event in events],),
        )
        conn.execute(
            """
            UPDATE lake_catalog.checkpoints
            SET checkpoint_value = GREATEST(checkpoint_value, %s), updated_at = now()
            WHERE checkpoint_name = %s
            """,
            (events[-1]["event_key"], checkpoint_name),
        )
    record_run(
        "orders.events",
        "streaming",
        f"orders.lake_outbox:{events[0]['event_key']}-{events[-1]['event_key']}",
        curated_key or staging_key or raw_key,
        len(rows),
        started,
    )
    LOG.info("Streaming orders.events: %d événements -> %s", len(rows), curated_key)
    return len(rows)


def run() -> None:
    root = logging.getLogger()
    if not root.handlers:
        root.addHandler(logging.StreamHandler())
    for handler in root.handlers:
        handler.setFormatter(JsonLogFormatter())
    root.setLevel(os.getenv("LOG_LEVEL", "INFO").upper())
    sample_rate = float(os.getenv("OTEL_TRACES_SAMPLER_ARG", "0.1"))
    if not 0 <= sample_rate <= 1:
        raise ValueError("OTEL_TRACES_SAMPLER_ARG must be between 0 and 1")
    provider = TracerProvider(
        resource=Resource.create({"service.name": "data-lake"}),
        sampler=ParentBased(TraceIdRatioBased(sample_rate)),
    )
    provider.add_span_processor(
        BatchSpanProcessor(
            OTLPSpanExporter(
                endpoint=os.getenv(
                    "OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4317"
                ),
                insecure=True,
            )
        )
    )
    trace.set_tracer_provider(provider)
    metrics_port = int(os.getenv("PROMETHEUS_PORT", "9101"))
    start_http_server(metrics_port, addr="0.0.0.0")
    initialize_catalog()
    writer = LakeWriter()
    LOG.info(
        "Data Lake worker ready",
        extra={"bucket": S3_BUCKET, "endpoint": S3_ENDPOINT, "metrics_port": metrics_port},
    )
    next_batch_at = 0.0
    while True:
        now = time.monotonic()
        with TRACER.start_as_current_span("datalake.worker_cycle"):
            try:
                if now >= next_batch_at:
                    with TRACER.start_as_current_span("datalake.batch_ingestion"):
                        load_postgres_batch(writer)
                    next_batch_at = time.monotonic() + BATCH_INTERVAL_SECONDS
                with TRACER.start_as_current_span(
                    "datalake.streaming_ingestion"
                ) as stream_span:
                    processed = stream_order_events(writer)
                    stream_span.set_attribute("datalake.events.count", processed)
            except Exception:
                PIPELINE_FAILURES.inc()
                LOG.exception("Data Lake worker cycle failed")
                raise
        time.sleep(STREAM_POLL_SECONDS)


if __name__ == "__main__":
    run()
