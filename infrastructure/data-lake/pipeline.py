from __future__ import annotations

import json
import logging
import os
import time
import uuid
from datetime import date, datetime, timezone
from typing import Any

import boto3
import psycopg
import pyarrow as pa
import pyarrow.parquet as pq
from botocore.config import Config
from botocore.exceptions import ClientError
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
)

LOG = logging.getLogger("remarket.data_lake")
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://remarket:remarket@postgres:5432/remarket")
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
            "classification": "personal_data" if name == "orders.customers" else "internal",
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
        self,
        zone: str,
        dataset: str,
        rows: list[dict[str, Any]],
        key_suffix: str,
        partition_date: date | None = None,
    ) -> str | None:
        if not rows:
            return None
        partition = (partition_date or datetime.now(timezone.utc).date()).isoformat()
        base = f"{zone}/{safe_dataset_path(dataset)}/ingest_date={partition}/{key_suffix}"

        table = pa.Table.from_pylist(parquet_rows(rows))
        parquet_buffer = pa.BufferOutputStream()
        pq.write_table(table, parquet_buffer, compression="zstd")
        parquet_key = f"{base}.parquet"
        self.client.put_object(Bucket=S3_BUCKET, Key=parquet_key, Body=parquet_buffer.getvalue().to_pybytes())

        if zone == "raw":
            jsonl = "\n".join(json.dumps(row, default=json_default, ensure_ascii=False) for row in rows) + "\n"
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
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS lake_catalog.datasets (
                dataset_name TEXT PRIMARY KEY,
                description TEXT NOT NULL,
                source TEXT NOT NULL,
                ingestion_mode TEXT NOT NULL,
                primary_key TEXT NOT NULL,
                classification TEXT NOT NULL,
                registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
        conn.execute(
            """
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
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS lake_catalog.checkpoints (
                checkpoint_name TEXT PRIMARY KEY,
                checkpoint_value BIGINT NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS lake_catalog.event_batches (
                batch_id UUID PRIMARY KEY,
                event_keys BIGINT[] NOT NULL,
                ingest_date DATE NOT NULL,
                source_ref TEXT NOT NULL,
                started_at TIMESTAMPTZ NOT NULL,
                target_keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
                status TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'SUCCEEDED'))
            )
            """
        )
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_event_batches_one_pending
            ON lake_catalog.event_batches (status)
            WHERE status = 'PENDING'
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS orders.lake_outbox (
                event_key BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                event_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
                event_type TEXT NOT NULL,
                payload JSONB NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                processed_at TIMESTAMPTZ
            )
            """
        )
        conn.execute(
            "ALTER TABLE orders.lake_outbox ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ"
        )
        conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_lake_outbox_unprocessed
            ON orders.lake_outbox (event_key) WHERE processed_at IS NULL
            """
        )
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
) -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(
            """
            INSERT INTO lake_catalog.ingestion_runs
                (run_id, dataset_name, ingestion_mode, source_ref, target_key, row_count,
                 status, started_at, completed_at, error_message)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, now(), %s)
            ON CONFLICT (run_id) DO UPDATE SET
                target_key = EXCLUDED.target_key,
                row_count = EXCLUDED.row_count,
                status = EXCLUDED.status,
                completed_at = EXCLUDED.completed_at,
                error_message = EXCLUDED.error_message
            """,
            (run_id or uuid.uuid4(), dataset, mode, source_ref, target_key, row_count, status, started_at, error_message),
        )


def load_postgres_batch(writer: LakeWriter) -> None:
    for dataset, query in POSTGRES_TABLES.items():
        run_id = uuid.uuid4()
        started = datetime.now(timezone.utc)
        row_count = 0
        target_keys = []
        target_prefix = f"curated/{safe_dataset_path(dataset)}/ingest_date={started:%Y-%m-%d}/snapshot-{run_id}"
        try:
            with psycopg.connect(DATABASE_URL) as conn:
                cursor = conn.cursor(name=f"lake_{uuid.uuid4().hex}", row_factory=dict_row)
                cursor.execute(query)
                for part, rows in enumerate(iter(lambda: cursor.fetchmany(BATCH_CHUNK_SIZE), [])):
                    suffix = f"snapshot-{run_id}-part-{part:05d}"
                    partition_date = started.date()
                    for zone in ("raw", "staging"):
                        key = writer.write_records(zone, dataset, rows, suffix, partition_date)
                        if key:
                            target_keys.append(key)
                    curated = curate_rows(dataset, rows)
                    for zone, zone_rows in (
                        ("curated", curated),
                        ("consumption", consumption_rows(dataset, curated)),
                    ):
                        key = writer.write_records(zone, dataset, zone_rows, suffix, partition_date)
                        if key:
                            target_keys.append(key)
                    row_count += len(rows)
        except Exception as error:
            LOG.exception("Échec du batch %s après %d lignes", dataset, row_count)
            record_run(
                dataset, "batch", dataset, "; ".join(target_keys) or target_prefix, row_count, started,
                status="FAILED", error_message=str(error), run_id=run_id,
            )
            continue
        recorded_target = "; ".join(target_keys) or target_prefix
        record_run(dataset, "batch", dataset, recorded_target, row_count, started, run_id=run_id)
        LOG.info("Batch %s: %d lignes -> %s", dataset, row_count, recorded_target)

    run_id = uuid.uuid4()
    started = datetime.now(timezone.utc)
    row_count = 0
    target_keys = []
    target_prefix = f"curated/catalog/products/ingest_date={started:%Y-%m-%d}/snapshot-{run_id}"
    error_message = None
    mongo = None
    try:
        mongo = MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000)
        collection = mongo[MONGO_DATABASE]["catalog"]
        cursor = collection.find({}, {"_id": 0}).sort("product_id", 1).batch_size(BATCH_CHUNK_SIZE)
        for part, rows in enumerate(chunks(cursor, BATCH_CHUNK_SIZE)):
            suffix = f"snapshot-{run_id}-part-{part:05d}"
            partition_date = started.date()
            key = writer.write_records("raw", "catalog.products", rows, suffix, partition_date)
            if key:
                target_keys.append(key)
            staging_rows = [
                {**row, "attributes_json": json.dumps(row.get("attributes", {}), default=json_default, ensure_ascii=False)}
                for row in rows
            ]
            for row in staging_rows:
                row.pop("attributes", None)
            key = writer.write_records("staging", "catalog.products", staging_rows, suffix, partition_date)
            if key:
                target_keys.append(key)
            curated_rows = [
                {
                    key: row.get(key)
                    for key in (
                        "product_id", "barcode", "name", "brand", "category", "subcategory",
                        "price_cents", "currency", "status", "created_at", "updated_at", "attributes_json",
                    )
                }
                for row in staging_rows
            ]
            curated_rows = curate_rows("catalog.products", curated_rows)
            key = writer.write_records("curated", "catalog.products", curated_rows, suffix, partition_date)
            if key:
                target_keys.append(key)
            key = writer.write_records(
                "consumption", "catalog.products", consumption_rows("catalog.products", curated_rows),
                suffix, partition_date,
            )
            if key:
                target_keys.append(key)
            row_count += len(rows)
    except Exception as error:
        error_message = str(error)
        LOG.exception("Échec du batch catalog.products après %d lignes", row_count)
    finally:
        if mongo is not None:
            mongo.close()
    record_run(
        "catalog.products",
        "batch",
        "MongoDB catalog.catalog",
        "; ".join(target_keys) or target_prefix,
        row_count,
        started,
        status="FAILED" if error_message else "SUCCEEDED",
        error_message=error_message,
        run_id=run_id,
    )
    if error_message:
        LOG.error(
            "Batch catalog.products FAILED: %d lignes; cible=%s",
            row_count,
            "; ".join(target_keys) or target_prefix,
        )
    else:
        LOG.info(
            "Batch catalog.products: %d lignes -> %s",
            row_count,
            "; ".join(target_keys) or target_prefix,
        )


def stream_order_events(writer: LakeWriter) -> int:
    checkpoint_name = "orders.lake_outbox"
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(
            "INSERT INTO lake_catalog.checkpoints (checkpoint_name) VALUES (%s) ON CONFLICT DO NOTHING",
            (checkpoint_name,),
        )
        batch = conn.execute(
            """
            SELECT batch_id, event_keys, ingest_date, source_ref, started_at, target_keys
            FROM lake_catalog.event_batches
            WHERE status = 'PENDING'
            ORDER BY started_at
            LIMIT 1
            FOR UPDATE
            """
        ).fetchone()
        if batch:
            batch_id, event_keys, ingest_date, source_ref, started, target_keys = batch
        else:
            events = conn.cursor(row_factory=dict_row).execute(
                """
                SELECT event_key, event_id, event_type, payload, created_at
                FROM orders.lake_outbox
                WHERE processed_at IS NULL
                ORDER BY event_key
                LIMIT %s
                """,
                (STREAM_BATCH_SIZE,),
            ).fetchall()
            if not events:
                return 0
            batch_id = uuid.uuid4()
            event_keys = [event["event_key"] for event in events]
            started = datetime.now(timezone.utc)
            ingest_date = started.date()
            source_ref = f"orders.lake_outbox:{event_keys[0]}-{event_keys[-1]}"
            target_keys = []
            conn.execute(
                """
                INSERT INTO lake_catalog.event_batches
                    (batch_id, event_keys, ingest_date, source_ref, started_at)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (batch_id, event_keys, ingest_date, source_ref, started),
            )
        events = conn.cursor(row_factory=dict_row).execute(
            """
            SELECT event_key, event_id, event_type, payload, created_at
            FROM orders.lake_outbox
            WHERE event_key = ANY(%s)
            ORDER BY event_key
            """,
            (event_keys,),
        ).fetchall()

    suffix = f"events-{batch_id}"
    paths = list(dict.fromkeys(target_keys))
    target_key = "; ".join(paths) if paths else f"ingest_date={ingest_date}/{suffix}"
    try:
        if not events:
            raise RuntimeError(f"Le lot {batch_id} ne référence aucun événement d'outbox")
        if len(events) != len(event_keys):
            raise RuntimeError(f"Le lot {batch_id} ne contient pas tous ses événements d'outbox")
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
        for zone, zone_rows in (
            ("raw", rows),
            ("staging", rows),
            ("curated", curated_rows),
            ("consumption", consumption_rows("orders.events", curated_rows)),
        ):
            key = writer.write_records(zone, "orders.events", zone_rows, suffix, ingest_date)
            if key and key not in paths:
                paths.append(key)
                target_key = "; ".join(paths)
                with psycopg.connect(DATABASE_URL) as conn:
                    conn.execute(
                        "UPDATE lake_catalog.event_batches SET target_keys=%s WHERE batch_id=%s",
                        (paths, batch_id),
                    )

        record_run(
            "orders.events",
            "streaming",
            source_ref,
            target_key,
            len(events),
            started,
            run_id=batch_id,
        )
        with psycopg.connect(DATABASE_URL) as conn:
            conn.execute(
                """
                UPDATE orders.lake_outbox
                SET processed_at = now()
                WHERE event_key = ANY(%s) AND processed_at IS NULL
                """,
                (event_keys,),
            )
            conn.execute(
                """
                UPDATE lake_catalog.checkpoints
                SET checkpoint_value = GREATEST(checkpoint_value, %s), updated_at = now()
                WHERE checkpoint_name = %s
                """,
                (event_keys[-1], checkpoint_name),
            )
            conn.execute(
                "UPDATE lake_catalog.event_batches SET status='SUCCEEDED' WHERE batch_id=%s",
                (batch_id,),
            )
    except Exception as error:
        record_run(
            "orders.events",
            "streaming",
            source_ref,
            target_key,
            len(events),
            started,
            status="FAILED",
            error_message=str(error),
            run_id=batch_id,
        )
        LOG.exception("Échec du lot streaming %s; reprise du même lot au prochain cycle", batch_id)
        return 0
    LOG.info("Streaming orders.events: %d événements -> %s", len(rows), target_key)
    return len(rows)


def run() -> None:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    initialize_catalog()
    writer = LakeWriter()
    LOG.info("Datalake prêt: bucket=%s endpoint=%s", S3_BUCKET, S3_ENDPOINT)
    next_batch_at = 0.0
    while True:
        now = time.monotonic()
        if now >= next_batch_at:
            try:
                load_postgres_batch(writer)
            except Exception:
                LOG.exception("Échec du cycle batch; le polling de l'outbox continue")
            next_batch_at = time.monotonic() + BATCH_INTERVAL_SECONDS
        try:
            stream_order_events(writer)
        except Exception:
            LOG.exception("Échec du polling de l'outbox; nouvelle tentative au prochain cycle")
        time.sleep(STREAM_POLL_SECONDS)


if __name__ == "__main__":
    run()
