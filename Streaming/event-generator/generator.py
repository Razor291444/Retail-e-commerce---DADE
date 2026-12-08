"""Générateur d'événements de commande conformes à contracts/events/README.md.

Modes (un par test attendu dans #13) :
  normal     : commandes valides, 80 % confirmées et 20 % en échec
  duplicates : chaque événement est envoyé 2 fois avec le même event_id
  late       : événements datés d'il y a 5 minutes (au-delà du watermark de 2 minutes)
  invalid    : événements non conformes, qui doivent finir en quarantaine
"""
import argparse
import json
import os
import random
import time
import uuid
from datetime import datetime, timedelta, timezone

from confluent_kafka import Producer

TOPIC = "orders-events"
SOURCE = "event-generator"
delivery_errors = 0


def iso_time(minutes_ago: int = 0) -> str:
    t = datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)
    return t.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def envelope(event_type: str, payload: dict, minutes_ago: int = 0) -> dict:
    return {
        "event_id": str(uuid.uuid4()),
        "event_type": event_type,
        "event_version": 1,
        "occurred_at": iso_time(minutes_ago),
        "source": SOURCE,
        "correlation_id": f"order-{payload['order_id']}",
        "payload": payload,
    }


def new_order(order_id: int, minutes_ago: int = 0):
    """Une commande = order_created puis order_confirmed ou order_failed."""
    items = []
    for _ in range(random.randint(1, 3)):
        items.append({
            "product_id": random.randint(1, 50),
            "quantity": random.randint(1, 4),
            "unit_price_cents": random.choice([199, 349, 499, 799, 1299]),
        })
    total = sum(i["quantity"] * i["unit_price_cents"] for i in items)
    created = envelope("order_created",
                       {"order_id": order_id, "total_cents": total, "currency": "EUR", "items": items},
                       minutes_ago)
    confirmed = random.random() < 0.8
    if confirmed:
        outcome = envelope("order_confirmed",
                           {"order_id": order_id, "total_cents": total, "currency": "EUR"}, minutes_ago)
    else:
        outcome = envelope("order_failed", {"order_id": order_id, "reason": "PAYMENT_FAILED"}, minutes_ago)
    return [created, outcome], total, confirmed


def invalid_event(order_id: int, i: int):
    """Quatre façons d'être non conforme, à tour de rôle."""
    good = envelope("order_created",
                    {"order_id": order_id, "total_cents": 999, "currency": "EUR", "items": []})
    kind = i % 4
    if kind == 0:
        return b"ceci n'est pas du JSON"
    if kind == 1:
        del good["event_id"]                       # champ obligatoire manquant
    elif kind == 2:
        good["payload"]["total_cents"] = "9,99"    # mauvais type
    else:
        good["occurred_at"] = "hier soir"          # date illisible
    return good


def on_delivery(err, msg):
    global delivery_errors
    if err is not None:
        delivery_errors += 1
        print(f"ERREUR d'envoi : {err}")


def send(producer: Producer, key: int, value) -> None:
    data = value if isinstance(value, bytes) else json.dumps(value).encode()
    producer.produce(TOPIC, key=str(key).encode(), value=data, on_delivery=on_delivery)
    producer.poll(0)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mode", choices=["normal", "duplicates", "late", "invalid"], default="normal")
    parser.add_argument("--count", type=int, default=20, help="nombre de commandes")
    parser.add_argument("--interval", type=float, default=0.5, help="secondes entre deux commandes")
    args = parser.parse_args()

    producer = Producer({
        "bootstrap.servers": os.environ.get("KAFKA_BOOTSTRAP_SERVERS", "localhost:29092"),
        "acks": "all",                 # confirmé seulement si copié sur 2 brokers minimum
        "enable.idempotence": True,    # pas de doublon créé par les tentatives de renvoi
    })

    expected = {"orders_created": 0, "orders_confirmed": 0, "orders_failed": 0,
                "revenue_cents": 0, "invalid_events": 0}
    base_id = int(time.time()) * 1000

    for i in range(args.count):
        order_id = base_id + i
        if args.mode == "invalid":
            send(producer, order_id, invalid_event(order_id, i))
            expected["invalid_events"] += 1
        else:
            minutes_ago = 5 if args.mode == "late" else 0
            events, total, confirmed = new_order(order_id, minutes_ago)
            copies = 2 if args.mode == "duplicates" else 1
            for event in events:
                for _ in range(copies):
                    send(producer, order_id, event)
            expected["orders_created"] += 1
            if confirmed:
                expected["orders_confirmed"] += 1
                expected["revenue_cents"] += total
            else:
                expected["orders_failed"] += 1
        time.sleep(args.interval)

    producer.flush(10)
    print(f"Mode {args.mode} terminé, erreurs d'envoi : {delivery_errors}")
    print("Ce que Spark doit compter (sans doublon) :", json.dumps(expected))


if __name__ == "__main__":
    main()