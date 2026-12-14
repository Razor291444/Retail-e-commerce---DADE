from __future__ import annotations

import json
import logging
import os
import threading
import time
import uuid
from typing import Any

import psycopg
from pyspark.sql import DataFrame, SparkSession
from pyspark.sql import functions as F

from alert_rules import (
    AlertPolicy,
    cart_abandonment_alert,
    order_spike_alert,
    parse_occurred_at,
    payment_alert,
    stock_alert,
)
from stream_metrics import (
    STREAM_ALERTS,
    STREAM_EVENTS,
    STREAM_QUARANTINED,
    trace_batch,
)

LOG = logging.getLogger("remarket.alerts")
DATABASE_URL = os.environ["ANALYTICS_DATABASE_URL"]
KAFKA = os.environ.get("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092")
TOPICS = "orders-events,inventory-events,payments-events,clickstream-events"
CHECKPOINTS = os.environ.get("CHECKPOINT_DIR", "/checkpoints")
WATERMARK = os.environ.get("ALERT_WATERMARK_DELAY", "2 minutes")
POLICY = AlertPolicy(
    order_spike_count=int(os.environ["ALERT_ORDER_SPIKE_COUNT"]),
    cart_abandoned_minutes=int(os.environ["ALERT_CART_ABANDON_MINUTES"]),
)
SWEEP_SECONDS = int(os.environ.get("ALERT_SWEEP_INTERVAL_SECONDS", "10"))
if SWEEP_SECONDS < 1:
    raise ValueError("ALERT_SWEEP_INTERVAL_SECONDS must be positive")

INSERT_EVENT = """
INSERT INTO analytics.alert_events
    (event_id, topic, event_type, source, occurred_at, payload, kafka_partition, kafka_offset)
VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s, %s)
ON CONFLICT (event_id) DO NOTHING
RETURNING event_id
"""
INSERT_ALERT = """
INSERT INTO analytics.alerts
    (dedupe_key, alert_type, severity, title, message, source, occurred_at, details)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
ON CONFLICT (dedupe_key) DO NOTHING
RETURNING id
"""
INSERT_QUARANTINE = """
INSERT INTO analytics.alert_quarantine (topic, kafka_partition, kafka_offset, reason, raw_value)
VALUES (%s, %s, %s, %s, %s)
ON CONFLICT (topic, kafka_partition, kafka_offset) DO NOTHING
"""


def _event_from_row(row: Any) -> dict[str, Any]:
    raw = json.loads(row.raw_json)
    if not isinstance(raw, dict):
        raise ValueError("event envelope must be a JSON object")
    event_id = raw.get("event_id")
    event_type = raw.get("event_type")
    payload = raw.get("payload")
    version = raw.get("event_version", 1)
    occurred_at = raw.get("occurred_at")
    if not event_id or not event_type or not isinstance(payload, dict) or not occurred_at:
        raise ValueError("event_id, event_type, occurred_at and object payload are required")
    if version != 1 and version != "1":
        raise ValueError(f"unsupported event_version: {version}")
    try:
        event_id = str(uuid.UUID(str(event_id)))
    except ValueError as error:
        raise ValueError("event_id must be a UUID") from error

    source = raw.get("source") or {
        "payments-events": "java-payment-service",
    }.get(row.topic, row.topic)
    return {
        "event_id": event_id,
        "event_type": str(event_type),
        "event_version": 1,
        "occurred_at": parse_occurred_at(occurred_at),
        "source": str(source),
        "correlation_id": raw.get("correlation_id"),
        "payload": payload,
        "topic": row.topic,
        "partition": row.partition,
        "offset": row.offset,
        "raw_json": row.raw_json,
    }


def _record_alert(conn: psycopg.Connection, candidate: dict[str, Any], dedupe_key: str) -> bool:
    inserted = conn.execute(
        INSERT_ALERT,
        (
            dedupe_key,
            candidate["type"],
            candidate["severity"],
            candidate["title"],
            candidate["message"],
            candidate["source"],
            candidate["occurred_at"],
            json.dumps(candidate["details"], default=str),
        ),
    ).fetchone()
    if inserted:
        STREAM_ALERTS.labels(candidate["type"]).inc()
        return True
    return False


def _process_stock_event(conn: psycopg.Connection, event: dict[str, Any]) -> None:
    candidate = stock_alert(event)
    payload = event["payload"]
    key = f"{payload['product_id']}:{payload['warehouse_id']}"
    state = conn.execute(
        """
        SELECT active, generation, dedupe_key, updated_at
        FROM analytics.alert_stock_state
        WHERE product_id=%s AND warehouse_id=%s
        FOR UPDATE
        """,
        (payload["product_id"], payload["warehouse_id"]),
    ).fetchone()
    if state is None:
        active, generation, current_key = False, 0, None
        conn.execute(
            """
            INSERT INTO analytics.alert_stock_state
                (product_id, warehouse_id, active, generation)
            VALUES (%s, %s, false, 0)
            ON CONFLICT DO NOTHING
            """,
            (payload["product_id"], payload["warehouse_id"]),
        )
    else:
        active, generation, current_key, updated_at = state
        if event["occurred_at"] < updated_at:
            return

    if candidate is not None and not active:
        generation += 1
        dedupe_key = f"stock_nearout:{key}:{generation}"
        _record_alert(conn, candidate, dedupe_key)
        active, current_key = True, dedupe_key
    elif candidate is None and active:
        conn.execute(
            "UPDATE analytics.alerts SET resolved_at=%s WHERE dedupe_key=%s AND resolved_at IS NULL",
            (event["occurred_at"], current_key),
        )
        active, current_key = False, None

    conn.execute(
        """
        UPDATE analytics.alert_stock_state
        SET active=%s, generation=%s, dedupe_key=%s, updated_at=%s
        WHERE product_id=%s AND warehouse_id=%s
        """,
        (
            active,
            generation,
            current_key,
            event["occurred_at"],
            payload["product_id"],
            payload["warehouse_id"],
        ),
    )


def _process_order_event(conn: psycopg.Connection, event: dict[str, Any]) -> None:
    if event["event_type"] != "order_created":
        return
    occurred_at = event["occurred_at"]
    minute = occurred_at.replace(second=0, microsecond=0)
    count = conn.execute(
        """
        SELECT count(*)
        FROM analytics.alert_events
        WHERE topic='orders-events' AND event_type='order_created'
          AND occurred_at >= %s AND occurred_at < %s + interval '1 minute'
        """,
        (minute, minute),
    ).fetchone()[0]
    candidate = order_spike_alert(event["source"], count, POLICY.order_spike_count, minute)
    if candidate:
        _record_alert(conn, candidate, f"order_spike:{minute.isoformat()}")


def _process_cart_event(conn: psycopg.Connection, event: dict[str, Any]) -> None:
    event_type = event["event_type"]
    payload = event["payload"]
    session_id = payload.get("session_id") or event.get("correlation_id")
    if not session_id:
        raise ValueError(f"{event_type} requires payload.session_id or correlation_id")

    if event_type == "cart_item_added":
        conn.execute(
            """
            INSERT INTO analytics.alert_cart_sessions
                (session_id, last_cart_at, source, details, checkout_started_at,
                 abandonment_alerted, alert_dedupe_key)
            VALUES (%s, %s, %s, %s::jsonb, NULL, false, NULL)
            ON CONFLICT (session_id) DO UPDATE SET
                last_cart_at=EXCLUDED.last_cart_at,
                source=EXCLUDED.source,
                details=EXCLUDED.details,
                checkout_started_at=NULL,
                abandonment_alerted=false,
                alert_dedupe_key=NULL
            WHERE EXCLUDED.last_cart_at >= analytics.alert_cart_sessions.last_cart_at
            """,
            (
                str(session_id),
                event["occurred_at"],
                event["source"],
                json.dumps(payload),
            ),
        )
    elif event_type == "checkout_started":
        session = conn.execute(
            """
            UPDATE analytics.alert_cart_sessions
            SET checkout_started_at=%s
            WHERE session_id=%s AND last_cart_at <= %s
            RETURNING alert_dedupe_key
            """,
            (event["occurred_at"], str(session_id), event["occurred_at"]),
        ).fetchone()
        if session and session[0]:
            conn.execute(
                "UPDATE analytics.alerts SET resolved_at=%s WHERE dedupe_key=%s AND resolved_at IS NULL",
                (event["occurred_at"], session[0]),
            )


@trace_batch("alerts.process_batch")
def process_alert_batch(batch: DataFrame, batch_id: int) -> None:
    rows = batch.collect()
    if not rows:
        return
    processed = 0
    quarantined = 0
    with psycopg.connect(DATABASE_URL) as conn:
        for row in rows:
            try:
                event = _event_from_row(row)
                inserted = conn.execute(
                    INSERT_EVENT,
                    (
                        event["event_id"],
                        event["topic"],
                        event["event_type"],
                        event["source"],
                        event["occurred_at"],
                        json.dumps(event["payload"]),
                        event["partition"],
                        event["offset"],
                    ),
                ).fetchone()
                if not inserted:
                    continue
                if event["topic"] == "inventory-events" and event["event_type"] == "stock_updated":
                    _process_stock_event(conn, event)
                elif event["topic"] == "payments-events" and event["event_type"] == "payment_failed":
                    candidate = payment_alert(event)
                    if candidate:
                        payment_id = event["payload"].get("payment_id") or event["payload"].get("order_id")
                        _record_alert(conn, candidate, f"payment_failed:{payment_id}")
                elif event["topic"] == "orders-events":
                    _process_order_event(conn, event)
                elif event["topic"] == "clickstream-events" and event["event_type"] in {
                    "cart_item_added",
                    "checkout_started",
                }:
                    _process_cart_event(conn, event)
                processed += 1
            except (json.JSONDecodeError, TypeError, ValueError, KeyError) as error:
                conn.execute(
                    INSERT_QUARANTINE,
                    (row.topic, row.partition, row.offset, str(error), row.raw_json),
                )
                quarantined += 1
    LOG.info(
        "Lot alertes %s : %s événement(s) traités, %s en quarantaine",
        batch_id,
        processed,
        quarantined,
    )
    STREAM_EVENTS.labels("alert_events").inc(processed)
    if quarantined:
        STREAM_QUARANTINED.labels("alerts").inc(quarantined)


@trace_batch("alerts.quarantine_batch")
def process_invalid_batch(batch: DataFrame, batch_id: int) -> None:
    rows = batch.collect()
    if not rows:
        return
    with psycopg.connect(DATABASE_URL) as conn:
        for row in rows:
            conn.execute(
                INSERT_QUARANTINE,
                (row.topic, row.partition, row.offset, row.reason, row.raw_json),
            )
    STREAM_QUARANTINED.labels("alerts_invalid").inc(len(rows))
    LOG.warning("Lot %s : %s événement(s) Kafka invalide(s) mis en quarantaine", batch_id, len(rows))


def expire_abandoned_carts() -> int:
    created = 0
    with psycopg.connect(DATABASE_URL) as conn:
        sessions = conn.execute(
            """
            SELECT session_id, last_cart_at, source
            FROM analytics.alert_cart_sessions
            WHERE NOT abandonment_alerted
              AND (checkout_started_at IS NULL OR checkout_started_at < last_cart_at)
              AND last_cart_at <= now() - (%s * interval '1 minute')
            FOR UPDATE SKIP LOCKED
            """,
            (POLICY.cart_abandoned_minutes,),
        ).fetchall()
        for session_id, last_cart_at, source in sessions:
            candidate = cart_abandonment_alert(session_id, source, last_cart_at)
            if _record_alert(conn, candidate, candidate["dedupe_key"]):
                created += 1
            conn.execute(
                """
                UPDATE analytics.alert_cart_sessions
                SET abandonment_alerted=true, alert_dedupe_key=%s
                WHERE session_id=%s
                """,
                (candidate["dedupe_key"], session_id),
            )
    if created:
        LOG.info("Alertes panier abandonné créées : %s", created)
    return created


def _cart_sweep_loop() -> None:
    while True:
        try:
            expire_abandoned_carts()
        except Exception:
            LOG.exception("Échec du balayage des paniers abandonnés")
        time.sleep(SWEEP_SECONDS)


def start_alert_stream(spark: SparkSession) -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute("SELECT 1 FROM analytics.alerts LIMIT 0")

    raw = (
        spark.readStream.format("kafka")
        .option("kafka.bootstrap.servers", KAFKA)
        .option("subscribe", TOPICS)
        .option("startingOffsets", "earliest")
        .option("failOnDataLoss", "false")
        .option("maxOffsetsPerTrigger", "200")
        .load()
        .select(
            "topic",
            "partition",
            "offset",
            F.col("value").cast("string").alias("raw_json"),
        )
        .withColumn("event_id", F.get_json_object("raw_json", "$.event_id"))
        .withColumn(
            "occurred_at",
            F.to_timestamp(F.get_json_object("raw_json", "$.occurred_at")),
        )
    )
    valid = raw.filter(F.col("event_id").isNotNull() & F.col("occurred_at").isNotNull())
    late_safe = valid.withWatermark("occurred_at", WATERMARK).dropDuplicates(
        ["event_id", "occurred_at"]
    )
    late_safe.writeStream.queryName("alertes_metier").outputMode("append").foreachBatch(
        process_alert_batch
    ).option("checkpointLocation", f"{CHECKPOINTS}/alerts/events").trigger(
        processingTime="5 seconds"
    ).start()

    invalid = raw.filter(F.col("event_id").isNull() | F.col("occurred_at").isNull()).select(
        "topic",
        "partition",
        "offset",
        "raw_json",
        F.when(F.col("event_id").isNull(), "event_id manquant ou JSON invalide")
        .otherwise("occurred_at invalide")
        .alias("reason"),
    )
    invalid.writeStream.queryName("alertes_invalides").outputMode("append").foreachBatch(
        process_invalid_batch
    ).option("checkpointLocation", f"{CHECKPOINTS}/alerts/quarantine").trigger(
        processingTime="5 seconds"
    ).start()

    threading.Thread(
        target=_cart_sweep_loop,
        name="cart-abandonment-sweeper",
        daemon=True,
    ).start()