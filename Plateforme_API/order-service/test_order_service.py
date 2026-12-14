import importlib
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

from fastapi import HTTPException, Response

psycopg_stub = ModuleType("psycopg")
psycopg_stub.connect = None
sys.modules["psycopg"] = psycopg_stub
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

app = importlib.import_module("app")
CreateOrderRequest = app.CreateOrderRequest
create_order = app.create_order


class FakeResult:
    def __init__(self, row=None):
        self.row = row

    def fetchone(self):
        return self.row


class FakeConnection:
    def __init__(self):
        self.idempotency = {}
        self.orders = {}
        self.outbox_events = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, query, params):
        query = query.lstrip()
        if query.startswith("INSERT INTO orders.idempotency_keys"):
            key, request_hash = params
            if key in self.idempotency:
                return FakeResult()
            self.idempotency[key] = [request_hash, None]
            return FakeResult((key,))

        if query.startswith("SELECT request_hash,order_id"):
            return FakeResult(tuple(self.idempotency[params[0]]))

        if query.startswith("SELECT 1 FROM orders.customers"):
            return FakeResult((1,))

        if query.startswith("INSERT INTO orders.orders"):
            customer_id, total = params
            order_id = len(self.orders) + 1
            row = (
                order_id,
                customer_id,
                "PENDING",
                total,
                datetime(2026, 1, 1, tzinfo=timezone.utc),
            )
            self.orders[order_id] = row
            return FakeResult(row)

        if query.startswith("INSERT INTO orders.order_items"):
            return FakeResult()

        if query.startswith("INSERT INTO orders.outbox"):
            self.outbox_events.append(params[1])
            return FakeResult()

        if query.startswith("INSERT INTO orders.kafka_outbox"):
            return FakeResult()

        if query.startswith("INSERT INTO orders.lake_outbox"):
            return FakeResult()

        if query.startswith("UPDATE orders.idempotency_keys"):
            order_id, key = params
            self.idempotency[key][1] = order_id
            return FakeResult()

        if query.startswith("SELECT id,customer_id,status,total_cents,created_at"):
            return FakeResult(self.orders.get(params[0]))

        raise AssertionError(f"Unexpected SQL: {query}")

    def commit(self):
        pass


class OrderCreationTests(unittest.TestCase):
    def setUp(self):
        self.connection = FakeConnection()
        self.body = CreateOrderRequest(
            customer_id=7,
            items=[
                {
                    "product_id": 42,
                    "quantity": 2,
                    "unit_price_cents": 499,
                }
            ],
        )

    def test_creation_is_idempotent_and_writes_saga_event(self):
        with patch("app.psycopg.connect", return_value=self.connection):
            first = create_order(self.body, Response(), "create-order-1")
            replay_response = Response()
            replay = create_order(self.body, replay_response, "create-order-1")

        self.assertEqual(first["id"], replay["id"])
        self.assertEqual(first["total_cents"], 998)
        self.assertEqual(len(self.connection.orders), 1)
        self.assertEqual(len(self.connection.outbox_events), 1)
        self.assertEqual(self.connection.outbox_events[0], "order.created")
        self.assertEqual(replay_response.headers["Idempotent-Replay"], "true")

    def test_reusing_key_with_different_payload_returns_conflict(self):
        with patch("app.psycopg.connect", return_value=self.connection):
            create_order(self.body, Response(), "create-order-1")
            changed_body = CreateOrderRequest(
                customer_id=7,
                items=[
                    {
                        "product_id": 42,
                        "quantity": 3,
                        "unit_price_cents": 499,
                    }
                ],
            )
            with self.assertRaises(HTTPException) as raised:
                create_order(changed_body, Response(), "create-order-1")

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(len(self.connection.orders), 1)


if __name__ == "__main__":
    unittest.main()
