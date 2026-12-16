import importlib
import unittest
from datetime import datetime, timezone
import sys
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

from fastapi import HTTPException
from fastapi import Response

psycopg_stub = ModuleType("psycopg")
psycopg_stub.connect = None
sys.modules["psycopg"] = psycopg_stub
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

app = importlib.import_module("app")
PaymentRequest = app.PaymentRequest
pay = app.pay


class FakeResult:
    def __init__(self, row=None):
        self.row = row

    def fetchone(self):
        return self.row


class FakeConnection:
    def __init__(self):
        self.payments = []
        self.kafka_events = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, query, params):
        if "pg_advisory_xact_lock" in query:
            return FakeResult()

        if "WHERE idempotency_key=%s" in query:
            payment = next((p for p in self.payments if p[5] == params[0]), None)
            return FakeResult(payment[:5] if payment else None)

        if "WHERE order_id=%s" in query:
            payment = next((p for p in self.payments if p[1] == params[0]), None)
            return FakeResult((1,) if payment else None)

        if query.lstrip().startswith("INSERT INTO payments.payments"):
            order_id, amount_cents, idempotency_key = params
            payment = next((p for p in self.payments if p[5] == idempotency_key), None)
            if payment is None:
                payment = (
                    len(self.payments) + 1,
                    order_id,
                    amount_cents,
                    "SUCCEEDED",
                    datetime(2026, 1, 1, tzinfo=timezone.utc),
                    idempotency_key,
                )
                self.payments.append(payment)
            return FakeResult(payment[:5])

        if query.lstrip().startswith("INSERT INTO payments.kafka_outbox"):
            self.kafka_events.append(params)
            return FakeResult()

        raise AssertionError(f"Unexpected SQL: {query}")

    def commit(self):
        pass


class PaymentRequestTests(unittest.TestCase):
    def test_same_key_replays_the_existing_payment(self):
        connection = FakeConnection()
        body = PaymentRequest(order_id=7, amount_cents=1200)
        first_response = Response()
        replay_response = Response()

        with patch("app.psycopg.connect", return_value=connection):
            first = pay(body, first_response, "order-7")
            replay = pay(body, replay_response, "order-7")

        self.assertEqual(first, replay)
        self.assertEqual(len(connection.payments), 1)
        self.assertEqual(len(connection.kafka_events), 1)
        self.assertEqual(connection.kafka_events[0][1], "payment_succeeded")
        self.assertEqual(first_response.status_code, 201)
        self.assertEqual(replay_response.status_code, 200)

    def test_reusing_key_for_different_payment_returns_conflict(self):
        connection = FakeConnection()

        with patch("app.psycopg.connect", return_value=connection):
            pay(PaymentRequest(order_id=7, amount_cents=1200), Response(), "order-7")
            with self.assertRaises(HTTPException) as raised:
                pay(PaymentRequest(order_id=8, amount_cents=1200), Response(), "order-7")

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(len(connection.payments), 1)


if __name__ == "__main__":
    unittest.main()
