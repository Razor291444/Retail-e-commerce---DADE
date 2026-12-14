from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Callable
from typing import Any

import pika
import psycopg

LOG = logging.getLogger("remarket.messaging")
EVENT_EXCHANGE = "remarket.events"
DEAD_LETTER_EXCHANGE = "remarket.dead"
ALLOWED_OUTBOX_TABLES = {"orders.outbox", "inventory.outbox", "payments.outbox"}
ALLOWED_KAFKA_OUTBOX_TABLES = {
    "orders.kafka_outbox",
    "inventory.kafka_outbox",
    "analytics.clickstream_outbox",
}
MAX_PROCESSING_ATTEMPTS = 5


class EventRuntime:
    def __init__(
        self,
        database_url: str,
        rabbitmq_url: str,
        outbox_table: str,
        queue_name: str,
        routing_keys: tuple[str, ...],
        handler: Callable[[dict[str, Any]], None],
    ) -> None:
        if outbox_table not in ALLOWED_OUTBOX_TABLES:
            raise ValueError(f"Unsupported outbox table: {outbox_table}")
        self.database_url = database_url
        self.rabbitmq_url = rabbitmq_url
        self.outbox_table = outbox_table
        self.queue_name = queue_name
        self.routing_keys = routing_keys
        self.handler = handler
        self.stop_event = threading.Event()
        self.publisher_thread: threading.Thread | None = None
        self.consumer_thread: threading.Thread | None = None
        self.consumer_connection: pika.BlockingConnection | None = None
        self.consumer_channel: pika.adapters.blocking_connection.BlockingChannel | None = None

    def start(self) -> None:
        if self.publisher_thread and self.publisher_thread.is_alive():
            return
        self.stop_event.clear()
        self.publisher_thread = threading.Thread(
            target=self._publish_loop,
            name=f"{self.queue_name}-outbox",
            daemon=True,
        )
        self.consumer_thread = threading.Thread(
            target=self._consume_loop,
            name=f"{self.queue_name}-consumer",
            daemon=True,
        )
        self.publisher_thread.start()
        self.consumer_thread.start()

    def stop(self) -> None:
        self.stop_event.set()
        connection = self.consumer_connection
        channel = self.consumer_channel
        if connection and connection.is_open and channel and channel.is_open:
            connection.add_callback_threadsafe(channel.stop_consuming)
        for thread in (self.publisher_thread, self.consumer_thread):
            if thread and thread.is_alive():
                thread.join(timeout=5)

    def _connect(self) -> pika.BlockingConnection:
        parameters = pika.URLParameters(self.rabbitmq_url)
        parameters.heartbeat = 30
        parameters.blocked_connection_timeout = 30
        return pika.BlockingConnection(parameters)

    @staticmethod
    def _declare_exchange(channel: pika.adapters.blocking_connection.BlockingChannel) -> None:
        channel.exchange_declare(exchange=EVENT_EXCHANGE, exchange_type="topic", durable=True)
        channel.exchange_declare(exchange=DEAD_LETTER_EXCHANGE, exchange_type="direct", durable=True)

    def _publish_loop(self) -> None:
        while not self.stop_event.is_set():
            connection = None
            try:
                connection = self._connect()
                channel = connection.channel()
                self._declare_exchange(channel)
                channel.confirm_delivery()
                while not self.stop_event.is_set():
                    with psycopg.connect(self.database_url) as database:
                        events = database.execute(
                            f"""
                            SELECT id, event_type, payload, created_at
                            FROM {self.outbox_table}
                            WHERE published_at IS NULL
                            ORDER BY created_at, id
                            LIMIT 100
                            """
                        ).fetchall()
                    if not events:
                        self.stop_event.wait(1)
                        continue

                    for event_id, event_type, payload, created_at in events:
                        body = {
                            "event_id": str(event_id),
                            "event_type": event_type,
                            "occurred_at": created_at.isoformat(),
                            "payload": payload,
                        }
                        confirmed = channel.basic_publish(
                            exchange=EVENT_EXCHANGE,
                            routing_key=event_type,
                            body=json.dumps(body, default=str).encode("utf-8"),
                            properties=pika.BasicProperties(
                                content_type="application/json",
                                delivery_mode=2,
                                message_id=str(event_id),
                            ),
                            mandatory=True,
                        )
                        if confirmed is False:
                            raise RuntimeError(f"RabbitMQ rejected event {event_id}")
                        with psycopg.connect(self.database_url) as database:
                            database.execute(
                                f"UPDATE {self.outbox_table} SET published_at=now() WHERE id=%s",
                                (event_id,),
                            )
            except Exception:
                LOG.exception("Outbox publisher failed for %s", self.outbox_table)
                self.stop_event.wait(2)
            finally:
                if connection and connection.is_open:
                    connection.close()

    def _consume_loop(self) -> None:
        while not self.stop_event.is_set():
            connection = None
            try:
                connection = self._connect()
                channel = connection.channel()
                self._declare_exchange(channel)
                channel.queue_declare(
                    queue=self.queue_name,
                    durable=True,
                    arguments={
                        "x-dead-letter-exchange": DEAD_LETTER_EXCHANGE,
                        "x-dead-letter-routing-key": self.queue_name,
                    },
                )
                dead_queue = f"{self.queue_name}.dead"
                channel.queue_declare(queue=dead_queue, durable=True)
                channel.queue_bind(exchange=DEAD_LETTER_EXCHANGE, queue=dead_queue, routing_key=self.queue_name)
                for routing_key in self.routing_keys:
                    channel.queue_bind(exchange=EVENT_EXCHANGE, queue=self.queue_name, routing_key=routing_key)
                channel.basic_qos(prefetch_count=1)
                channel.confirm_delivery()

                def on_message(
                    consumer_channel: pika.adapters.blocking_connection.BlockingChannel,
                    method: pika.spec.Basic.Deliver,
                    properties: pika.BasicProperties,
                    body: bytes,
                ) -> None:
                    try:
                        event = json.loads(body)
                        if not isinstance(event, dict) or not {
                            "event_id", "event_type", "payload"
                        }.issubset(event):
                            raise ValueError("Invalid event envelope")
                    except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
                        LOG.exception("Invalid message sent to %s; moving it to the dead-letter queue", self.queue_name)
                        consumer_channel.basic_nack(delivery_tag=method.delivery_tag, requeue=False)
                        return

                    try:
                        self.handler(event)
                    except Exception:
                        headers = dict(properties.headers or {})
                        try:
                            attempt = int(headers.get("remarket-retry-count", 0))
                        except (TypeError, ValueError):
                            LOG.exception("Invalid retry count in %s; dead-lettering", self.queue_name)
                            consumer_channel.basic_nack(delivery_tag=method.delivery_tag, requeue=False)
                            return
                        if attempt >= MAX_PROCESSING_ATTEMPTS - 1:
                            LOG.exception("Event processing exhausted retries in %s; dead-lettering", self.queue_name)
                            consumer_channel.basic_nack(delivery_tag=method.delivery_tag, requeue=False)
                            return
                        LOG.exception("Event processing failed in %s; scheduling retry %s", self.queue_name, attempt + 1)
                        time.sleep(min(2**attempt, 8))
                        headers["remarket-retry-count"] = attempt + 1
                        try:
                            confirmed = consumer_channel.basic_publish(
                                exchange="",
                                routing_key=self.queue_name,
                                body=body,
                                properties=pika.BasicProperties(
                                    content_type="application/json",
                                    delivery_mode=2,
                                    message_id=properties.message_id or event["event_id"],
                                    headers=headers,
                                ),
                                mandatory=True,
                            )
                            if confirmed is False:
                                raise RuntimeError("RabbitMQ rejected a scheduled retry")
                        except Exception:
                            LOG.exception("Could not schedule retry in %s; requeueing original event", self.queue_name)
                            consumer_channel.basic_nack(delivery_tag=method.delivery_tag, requeue=True)
                        else:
                            consumer_channel.basic_ack(delivery_tag=method.delivery_tag)
                    else:
                        consumer_channel.basic_ack(delivery_tag=method.delivery_tag)

                channel.basic_consume(queue=self.queue_name, on_message_callback=on_message)
                self.consumer_connection = connection
                self.consumer_channel = channel
                while not self.stop_event.is_set() and connection.is_open:
                    connection.process_data_events(time_limit=1)
            except Exception:
                if not self.stop_event.is_set():
                    LOG.exception("RabbitMQ consumer failed for %s", self.queue_name)
                    self.stop_event.wait(2)
            finally:
                self.consumer_connection = None
                self.consumer_channel = None
                if connection and connection.is_open:
                    connection.close()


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
