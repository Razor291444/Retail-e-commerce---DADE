from __future__ import annotations

import json
import logging
import os
import threading
import time
import uuid
from datetime import datetime, timezone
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
    warehouse_alert,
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
# Valeurs de départ (.env). Ensuite, la table analytics.alert_settings fait foi.
INITIAL_SETTINGS = {
    "order_spike_count": int(os.environ["ALERT_ORDER_SPIKE_COUNT"]),
    "cart_abandoned_minutes": int(os.environ["ALERT_CART_ABANDON_MINUTES"]),
    "warehouse_fill_pct": int(os.environ["ALERT_WAREHOUSE_FILL_PCT"]),
}
SWEEP_SECONDS = int(os.environ.get("ALERT_SWEEP_INTERVAL_SECONDS", "5"))
if SWEEP_SECONDS < 1:
    raise ValueError("ALERT_SWEEP_INTERVAL_SECONDS must be positive")

INSERT_EVENT = """
INSERT INTO analytics.alert_events (event_id, topic, event_type, occurred_at)
VALUES (%s, %s, %s, %s)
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
INSERT INTO analytics.quarantine_events (topic, kafka_partition, kafka_offset, reason, raw_value)
VALUES (%s, %s, %s, %s, %s)
ON CONFLICT (topic, kafka_partition, kafka_offset) DO NOTHING
"""


def _load_policy(conn: psycopg.Connection) -> AlertPolicy:
    """Relue à chaque lot : un seuil changé sur le site s'applique en quelques secondes, sans redémarrage."""
    stored = dict(conn.execute("SELECT key, value FROM analytics.alert_settings").fetchall())
    return AlertPolicy(**{key: stored.get(key, default) for key, default in INITIAL_SETTINGS.items()})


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

    source = raw.get("source") or row.topic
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
        LOG.warning("alert_created: %s", candidate["title"], extra={"alert_type": candidate["type"], "severity": candidate["severity"]})
        STREAM_ALERTS.labels(candidate["type"]).inc()
        return True
    return False


def _open_or_close(conn: psycopg.Connection, entity_key: str, occurred_at: Any, candidate: dict[str, Any] | None,
                   resolved_at: Any = None) -> None:
    """Alerte à état : ouverte une seule fois quand le seuil est franchi, fermée au retour à la normale."""
    conn.execute(
        "INSERT INTO analytics.alert_state (entity_key, updated_at) VALUES (%s, '-infinity') ON CONFLICT DO NOTHING",
        (entity_key,),
    )
    active, generation, updated_at = conn.execute(
        "SELECT active, generation, updated_at > %s FROM analytics.alert_state WHERE entity_key = %s FOR UPDATE",
        (occurred_at, entity_key),
    ).fetchone()
    if updated_at:          # événement plus ancien que l'état connu : ignoré
        return
    if candidate is not None and not active:
        generation += 1
        _record_alert(conn, candidate, f"{entity_key}:{generation}")
    elif candidate is not None:     # toujours en alerte : on met le message à jour
        conn.execute(
            "UPDATE analytics.alerts SET severity = %s, title = %s, message = %s, details = %s::jsonb WHERE dedupe_key = %s",
            (candidate["severity"], candidate["title"], candidate["message"], json.dumps(candidate["details"]), f"{entity_key}:{generation}"),
        )
    elif active:
        conn.execute(
            "UPDATE analytics.alerts SET resolved_at = %s WHERE dedupe_key = %s AND resolved_at IS NULL",
            (resolved_at or occurred_at, f"{entity_key}:{generation}"),
        )
    conn.execute(
        "UPDATE analytics.alert_state SET active = %s, generation = %s, updated_at = %s WHERE entity_key = %s",
        (candidate is not None, generation, occurred_at, entity_key),
    )


def _process_stock_event(conn: psycopg.Connection, event: dict[str, Any]) -> None:
    candidate, payload = stock_alert(event), event["payload"]
    _open_or_close(conn, f"stock_nearout:{payload['product_id']}:{payload['warehouse_id']}", event["occurred_at"], candidate)


def _process_warehouse_event(conn: psycopg.Connection, event: dict[str, Any], policy: AlertPolicy) -> None:
    candidate, key = warehouse_alert(event, policy.warehouse_fill_pct), f"warehouse_saturation:{event['payload']['warehouse_id']}"
    _open_or_close(conn, key, event["occurred_at"], candidate)
    # Dernier remplissage connu : il permet de recalculer l'alerte dès que le seuil change.
    conn.execute("UPDATE analytics.alert_state SET payload = %s::jsonb WHERE entity_key = %s AND updated_at = %s",
                 (json.dumps(event["payload"]), key, event["occurred_at"]))


def _process_payment_event(conn: psycopg.Connection, event: dict[str, Any]) -> None:
    """Un paiement refusé ouvre une alerte. Un paiement accepté ferme celles du même client : il a relancé son achat."""
    payload, occurred_at = event["payload"], event["occurred_at"]
    user_id, order_id = payload.get("user_id"), payload.get("order_id")
    last_success = f"payment_succeeded:{user_id}"
    if event["event_type"] == "payment_succeeded":
        conn.execute("UPDATE analytics.alerts SET resolved_at = %s WHERE alert_type = 'payment_failed' AND resolved_at IS NULL "
                     "AND occurred_at <= %s AND (details->>'user_id' = %s OR details->>'order_id' = %s)",
                     (occurred_at, occurred_at, user_id, order_id))
        if user_id:
            conn.execute("INSERT INTO analytics.alert_state (entity_key, updated_at) VALUES (%s, %s) ON CONFLICT (entity_key) "
                         "DO UPDATE SET updated_at = GREATEST(alert_state.updated_at, EXCLUDED.updated_at)", (last_success, occurred_at))
        return
    candidate = payment_alert(event)
    if candidate:
        key = f"payment_failed:{payload.get('payment_id') or order_id}"
        _record_alert(conn, candidate, key)
        # Les deux commandes sont dans des partitions différentes : le succès a pu être lu avant le refus.
        conn.execute("UPDATE analytics.alerts a SET resolved_at = s.updated_at FROM analytics.alert_state s "
                     "WHERE a.dedupe_key = %s AND a.resolved_at IS NULL AND s.entity_key = %s AND s.updated_at >= a.occurred_at",
                     (key, last_success))


def _process_order_event(conn: psycopg.Connection, event: dict[str, Any], policy: AlertPolicy) -> None:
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
    candidate = order_spike_alert(event["source"], count, policy.order_spike_count, minute)
    key = f"order_spike:{minute.isoformat()}"
    if candidate and not _record_alert(conn, candidate, key):     # même minute : une seule alerte, au total à jour
        conn.execute("UPDATE analytics.alerts SET message = %s, details = %s::jsonb WHERE dedupe_key = %s",
                     (candidate["message"], json.dumps(candidate["details"]), key))


def _process_cart_event(conn: psycopg.Connection, event: dict[str, Any]) -> None:
    event_type = event["event_type"]
    payload = event["payload"]
    session_id = payload.get("session_id") or event.get("correlation_id")
    if not session_id:
        raise ValueError(f"{event_type} requires payload.session_id or correlation_id")

    if event_type == "cart_item_added":
        # Le client est revenu sur son panier : l'ancienne alerte n'a plus lieu d'être.
        conn.execute("UPDATE analytics.alerts SET resolved_at = %s WHERE resolved_at IS NULL AND dedupe_key = "
                     "(SELECT alert_dedupe_key FROM analytics.alert_cart_sessions WHERE session_id = %s AND last_cart_at <= %s)",
                     (event["occurred_at"], str(session_id), event["occurred_at"]))
        conn.execute(
            """
            INSERT INTO analytics.alert_cart_sessions
                (session_id, last_cart_at, source, checkout_started_at,
                 abandonment_alerted, alert_dedupe_key, user_id)
            VALUES (%s, %s, %s, NULL, false, NULL, %s)
            ON CONFLICT (session_id) DO UPDATE SET
                last_cart_at=EXCLUDED.last_cart_at,
                source=EXCLUDED.source,
                user_id=COALESCE(EXCLUDED.user_id, analytics.alert_cart_sessions.user_id),
                checkout_started_at=NULL,
                abandonment_alerted=false,
                alert_dedupe_key=NULL
            WHERE EXCLUDED.last_cart_at >= analytics.alert_cart_sessions.last_cart_at
            """,
            (
                str(session_id),
                event["occurred_at"],
                event["source"],
                payload.get("user_id"),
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
        policy = _load_policy(conn)
        for row in rows:
            try:
                event = _event_from_row(row)
                inserted = conn.execute(
                    INSERT_EVENT,
                    (
                        event["event_id"],
                        event["topic"],
                        event["event_type"],
                        event["occurred_at"],
                    ),
                ).fetchone()
                if not inserted:
                    continue
                if event["topic"] == "inventory-events" and event["event_type"] == "stock_updated":
                    _process_stock_event(conn, event)
                elif event["event_type"] == "warehouse_capacity_updated":
                    _process_warehouse_event(conn, event, policy)
                elif event["topic"] == "payments-events":
                    _process_payment_event(conn, event)
                elif event["topic"] == "orders-events":
                    _process_order_event(conn, event, policy)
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
        minutes = _load_policy(conn).cart_abandoned_minutes
        sessions = conn.execute(
            """
            SELECT session_id, last_cart_at, source, user_id
            FROM analytics.alert_cart_sessions
            WHERE NOT abandonment_alerted
              AND (checkout_started_at IS NULL OR checkout_started_at < last_cart_at)
              AND last_cart_at <= now() - (%s * interval '1 minute')
            FOR UPDATE SKIP LOCKED
            """,
            (minutes,),
        ).fetchall()
        for session_id, last_cart_at, source, user_id in sessions:
            candidate = cart_abandonment_alert(session_id, source, last_cart_at, user_id, minutes)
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


def recheck_warehouses() -> None:
    """Compare le dernier remplissage connu au seuil actuel : changer le seuil suffit, sans attendre un mouvement de stock."""
    with psycopg.connect(DATABASE_URL) as conn:
        limit = _load_policy(conn).warehouse_fill_pct
        now = datetime.now(timezone.utc)
        for key, updated_at, payload in conn.execute(
            "SELECT entity_key, updated_at, payload FROM analytics.alert_state "
            "WHERE entity_key LIKE 'warehouse_saturation:%' AND payload IS NOT NULL ORDER BY entity_key FOR UPDATE"
        ).fetchall():
            event = {"payload": payload, "source": "inventory-service", "occurred_at": now}
            _open_or_close(conn, key, updated_at, warehouse_alert(event, limit), resolved_at=now)


def _sweep_loop() -> None:
    while True:
        for task in (expire_abandoned_carts, recheck_warehouses):
            try:
                task()
            except Exception:
                LOG.exception("Échec du balayage des alertes : %s", task.__name__)
        time.sleep(SWEEP_SECONDS)


def start_alert_stream(spark: SparkSession) -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        conn.cursor().executemany("INSERT INTO analytics.alert_settings(key, value) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                                  list(INITIAL_SETTINGS.items()))

    raw = (
        spark.readStream.format("kafka")
        .option("kafka.bootstrap.servers", KAFKA)
        .option("subscribe", TOPICS)
        .option("startingOffsets", "earliest")
        .option("failOnDataLoss", "false")
        .option("maxOffsetsPerTrigger", "2000")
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
        target=_sweep_loop,
        name="alert-sweeper",
        daemon=True,
    ).start()
