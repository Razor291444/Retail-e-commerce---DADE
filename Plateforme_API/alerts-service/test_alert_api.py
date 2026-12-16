import unittest
from datetime import datetime, timezone
import sys
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app


class FakeResult:
    def __init__(self, row):
        self.row = row

    def fetchone(self):
        return self.row

    def fetchall(self):
        return self.row


class FakeConnection:
    def __init__(self):
        self.queries = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, query, params=()):
        self.queries.append((query, params))
        if "RETURNING event_id" in query:
            return FakeResult((uuid4(),))
        if "SELECT count(*)" in query:
            return FakeResult((1,))
        if "SELECT id, alert_type" in query:
            return FakeResult(
                [
                    (
                        uuid4(),
                        "payment_failed",
                        "critical",
                        "Échec de paiement",
                        "Paiement refusé",
                        "payment-service",
                        datetime(2026, 12, 12, tzinfo=timezone.utc),
                        {"order_id": "order-1"},
                        datetime(2026, 12, 12, tzinfo=timezone.utc),
                        None,
                    )
                ]
            )
        return FakeResult(None)


class AlertApiTests(unittest.TestCase):
    def test_list_alerts_returns_source_timestamp_and_details(self):
        connection = FakeConnection()

        with patch("app.psycopg.connect", return_value=connection):
            result = app.list_alerts()

        self.assertTrue(
            all("%s::text IS NULL" in query for query, _ in connection.queries[:2])
        )
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["source"], "payment-service")
        self.assertEqual(result["items"][0]["type"], "payment_failed")
        self.assertEqual(result["items"][0]["details"]["order_id"], "order-1")

    def test_cart_clickstream_event_is_persisted_for_kafka_outbox(self):
        connection = FakeConnection()
        event = app.ClickstreamRequest(
            event="CART_ADD",
            timestamp=datetime(2026, 12, 12, tzinfo=timezone.utc),
            data={"session_id": "session-1", "productId": 42},
        )

        with patch("app.psycopg.connect", return_value=connection):
            result = app.publish_clickstream_event(event)

        self.assertEqual(result["status"], "accepted")
        self.assertIn("clickstream-events", connection.queries[0][0])
        self.assertEqual(connection.queries[0][1][1], "cart_item_added")

    def test_cart_event_without_session_id_is_rejected(self):
        event = app.ClickstreamRequest(
            event="CART_ADD",
            timestamp=datetime(2026, 12, 12, tzinfo=timezone.utc),
            data={"productId": 42},
        )

        with self.assertRaises(HTTPException) as raised:
            app.publish_clickstream_event(event)

        self.assertEqual(raised.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()