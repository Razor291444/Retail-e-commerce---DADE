"""Kafka : publication par outbox (au moins une fois, dans l'ordre) et consommation."""
from __future__ import annotations

import json
import logging
import threading
import uuid
from collections.abc import Callable
from typing import Any

from prometheus_client import Gauge
from psycopg_pool import ConnectionPool

LOG = logging.getLogger("messaging")
OUTBOX_TABLES = {"orders.kafka_outbox", "inventory.kafka_outbox", "analytics.clickstream_outbox"}
OUTBOX_PENDING = Gauge("outbox_pending_events", "Événements en attente d'envoi à Kafka.", ("source",))
BATCH_SIZE = 500


def enqueue(conn, table: str, topic: str, key: Any, event_type: str, payload: dict[str, Any],
            correlation_id: str | None = None, occurred_at: Any = None) -> uuid.UUID:
    """Écrit l'événement dans la transaction en cours : il part si, et seulement si, elle est validée."""
    if table not in OUTBOX_TABLES:
        raise ValueError(f"Table outbox inconnue : {table}")
    return conn.execute(
        f"INSERT INTO {table}(topic, message_key, event_type, correlation_id, payload, occurred_at) "
        "VALUES (%s, %s, %s, %s, %s::jsonb, COALESCE(%s, clock_timestamp())) RETURNING event_id",
        (topic, str(key), event_type, correlation_id, json.dumps(payload, default=str), occurred_at),
    ).fetchone()[0]


class BackgroundLoop:
    """Boucle en arrière-plan qui survit aux erreurs et s'arrête proprement."""

    def __init__(self, name: str, step: Callable[[], bool | None], pause: float) -> None:
        self.name, self.step, self.pause = name, step, pause
        self.stopping = threading.Event()
        self.thread = threading.Thread(target=self._run, name=name, daemon=True)

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()
        if self.thread.is_alive():
            self.thread.join(timeout=10)

    def _run(self) -> None:
        while not self.stopping.is_set():
            try:
                if self.step():
                    continue              # il reste du travail : on enchaîne
            except Exception:
                LOG.exception("background_loop_failed: %s", self.name)
            self.stopping.wait(self.pause)


class KafkaOutbox(BackgroundLoop):
    def __init__(self, pool: ConnectionPool, bootstrap_servers: str, table: str, source: str) -> None:
        if table not in OUTBOX_TABLES:
            raise ValueError(f"Table outbox inconnue : {table}")
        self.pool, self.servers, self.table, self.source, self.producer = pool, bootstrap_servers, table, source, None
        super().__init__(f"{source}-outbox", self._publish, pause=0.5)

    def _connect(self):
        from confluent_kafka import Producer

        return Producer({
            "bootstrap.servers": self.servers, "acks": "all", "enable.idempotence": True,
            "message.timeout.ms": 10_000, "linger.ms": 5,
        })

    def _publish(self) -> bool:
        if self.producer is None:
            self.producer = self._connect()
        with self.pool.connection() as conn:
            # SKIP LOCKED : plusieurs répliques du service peuvent publier sans se gêner.
            events = conn.execute(
                f"SELECT event_id, topic, message_key, event_type, correlation_id, payload, occurred_at "
                f"FROM {self.table} WHERE published_at IS NULL ORDER BY occurred_at, event_id "
                f"LIMIT {BATCH_SIZE} FOR UPDATE SKIP LOCKED").fetchall()
            OUTBOX_PENDING.labels(self.source).set(len(events))
            if not events:
                return False
            delivered: list[uuid.UUID] = []
            for event_id, topic, key, event_type, correlation_id, payload, occurred_at in events:
                envelope = {
                    "event_id": str(event_id), "event_type": event_type, "event_version": 1,
                    "occurred_at": occurred_at.isoformat(), "source": self.source,
                    "correlation_id": correlation_id, "payload": payload,
                }

                def on_delivery(error: Any, _: Any, sent: uuid.UUID = event_id) -> None:
                    if error is None:
                        delivered.append(sent)

                self.producer.produce(topic, key=key.encode(), value=json.dumps(envelope).encode(), on_delivery=on_delivery)
            self.producer.flush(15)
            conn.execute(f"UPDATE {self.table} SET published_at = now() WHERE event_id = ANY(%s)", (delivered,))
        if len(delivered) < len(events):
            LOG.warning("outbox_partial_delivery", extra={"rows": len(events) - len(delivered)})
            return False
        return len(events) == BATCH_SIZE


class KafkaConsumerLoop(BackgroundLoop):
    """Lit un topic ; l'offset n'est validé qu'après traitement. Le traitement doit être idempotent."""

    def __init__(self, bootstrap_servers: str, group: str, topics: list[str], handler: Callable[[dict[str, Any]], None]) -> None:
        self.servers, self.group, self.topics, self.handler, self.consumer = bootstrap_servers, group, topics, handler, None
        super().__init__(f"{group}-consumer", self._consume, pause=2)

    def _consume(self) -> bool:
        from confluent_kafka import Consumer

        if self.consumer is None:
            self.consumer = Consumer({
                "bootstrap.servers": self.servers, "group.id": self.group,
                "auto.offset.reset": "earliest", "enable.auto.commit": False,
            })
            self.consumer.subscribe(self.topics)
        message = self.consumer.poll(1.0)
        if message is None:
            return True
        if message.error():
            LOG.warning("kafka_consumer_error: %s", message.error())
            return False
        try:
            event = json.loads(message.value())
            uuid.UUID(event["event_id"]), event["event_type"], event["payload"]
        except (ValueError, KeyError, TypeError):
            LOG.error("event_rejected: format invalide (%s/%s/%s)", message.topic(), message.partition(), message.offset())
        else:
            try:
                self.handler(event)
            except Exception:
                self.consumer.close()      # relu depuis le dernier offset validé
                self.consumer = None
                raise
        self.consumer.commit(message=message, asynchronous=False)
        return True

    def stop(self) -> None:
        super().stop()
        if self.consumer is not None:
            self.consumer.close()
