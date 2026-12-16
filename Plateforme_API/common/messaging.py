from __future__ import annotations

import json
import logging
import threading
import time
from typing import Any

import psycopg

LOG = logging.getLogger("remarket.messaging")
ALLOWED_KAFKA_OUTBOX_TABLES = {
    "orders.kafka_outbox",
    "inventory.kafka_outbox",
    "payments.kafka_outbox",
    "analytics.clickstream_outbox",
}


class KafkaOutboxRuntime:
    def __init__(
        self,
        database_url: str,
        bootstrap_servers: str,
        outbox_table: str,
        source: str,
    ) -> None:
        if outbox_table not in ALLOWED_KAFKA_OUTBOX_TABLES:
            raise ValueError(f"Unsupported Kafka outbox table: {outbox_table}")
        self.database_url = database_url
        self.bootstrap_servers = bootstrap_servers
        self.outbox_table = outbox_table
        self.source = source
        self.stop_event = threading.Event()
        self.publisher_thread: threading.Thread | None = None

    def start(self) -> None:
        if self.publisher_thread and self.publisher_thread.is_alive():
            return
        self.stop_event.clear()
        self.publisher_thread = threading.Thread(
            target=self._publish_loop,
            name=f"{self.source}-kafka-outbox",
            daemon=True,
        )
        self.publisher_thread.start()

    def stop(self) -> None:
        self.stop_event.set()
        if self.publisher_thread and self.publisher_thread.is_alive():
            self.publisher_thread.join(timeout=10)

    def _publish_loop(self) -> None:
        from confluent_kafka import Producer

        producer = Producer({
            "bootstrap.servers": self.bootstrap_servers,
            "acks": "all",
            "enable.idempotence": True,
            "message.timeout.ms": 10000,
        })
        while not self.stop_event.is_set():
            try:
                with psycopg.connect(self.database_url) as database:
                    events = database.execute(
                        f"""
                        SELECT event_id, topic, message_key, event_type, payload, occurred_at
                        FROM {self.outbox_table}
                        WHERE published_at IS NULL
                        ORDER BY occurred_at, event_id
                        LIMIT 100
                        """
                    ).fetchall()
                if not events:
                    self.stop_event.wait(1)
                    continue

                for event_id, topic, message_key, event_type, payload, occurred_at in events:
                    delivery_errors: list[str] = []

                    def on_delivery(error: Any, _message: Any) -> None:
                        if error is not None:
                            delivery_errors.append(str(error))

                    envelope = {
                        "event_id": str(event_id),
                        "event_type": event_type,
                        "event_version": 1,
                        "occurred_at": occurred_at.isoformat(),
                        "source": self.source,
                        "payload": payload,
                    }
                    producer.produce(
                        topic,
                        key=message_key.encode("utf-8"),
                        value=json.dumps(envelope, default=str).encode("utf-8"),
                        on_delivery=on_delivery,
                    )
                    pending = producer.flush(10)
                    if pending or delivery_errors:
                        raise RuntimeError(
                            f"Kafka delivery failed for event {event_id}: "
                            f"{delivery_errors or f'{pending} message(s) pending'}"
                        )
                    with psycopg.connect(self.database_url) as database:
                        database.execute(
                            f"""
                            UPDATE {self.outbox_table}
                            SET published_at=now()
                            WHERE event_id=%s AND published_at IS NULL
                            """,
                            (event_id,),
                        )
            except Exception:
                LOG.exception("Kafka outbox publisher failed for %s", self.outbox_table)
                self.stop_event.wait(2)
        producer.flush(10)
