"""Démonstration du temps réel : docker compose exec -T order-service python - < scripts/demo_streaming.py

Envoie dans Kafka un événement normal, son double, un événement trop vieux et un événement invalide.
Attendu : une seule commande comptée, une ligne en quarantaine, l'événement trop vieux ignoré.
"""
import json
import os
import uuid
from datetime import datetime, timedelta, timezone

from confluent_kafka import Producer

producer = Producer({"bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"], "acks": "all"})


def event(minutes_ago=0, **changes):
    payload = {"order_id": 999_999_999, "total_cents": 100, "currency": "EUR",
               "items": [{"product_id": 1, "quantity": 1, "unit_price_cents": 100}]}
    return {"event_id": str(uuid.uuid4()), "event_type": "order_created", "event_version": 1, "source": "demo",
            "occurred_at": (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat(), "payload": payload, **changes}


def send(label, message):
    producer.produce("orders-events", key="999999999", value=json.dumps(message))
    print(f"envoyé : {label}")


normal = event()
send("normal", normal)
send("doublon (même event_id)", normal)
send("vieux de 30 minutes", event(minutes_ago=30))
send("invalide (total négatif)", event(payload={"order_id": 999_999_999, "total_cents": -5, "currency": "EUR", "items": []}))
producer.flush(10)
