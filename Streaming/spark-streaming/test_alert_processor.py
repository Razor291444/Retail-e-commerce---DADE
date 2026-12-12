import importlib
import json
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

os.environ["ANALYTICS_DATABASE_URL"] = "postgresql://test"
os.environ["ALERT_ORDER_SPIKE_COUNT"] = "2"
os.environ["ALERT_CART_ABANDON_MINUTES"] = "30"
sys.path.insert(0, str(Path(__file__).resolve().parent))

psycopg_stub = ModuleType("psycopg")
psycopg_stub.connect = None
sys.modules["psycopg"] = psycopg_stub

pyspark_stub = ModuleType("pyspark")
pyspark_sql_stub = ModuleType("pyspark.sql")
pyspark_sql_stub.DataFrame = type("DataFrame", (), {})
pyspark_sql_stub.SparkSession = type("SparkSession", (), {})
pyspark_sql_stub.functions = ModuleType("pyspark.sql.functions")
pyspark_types_stub = ModuleType("pyspark.sql.types")
pyspark_types_stub.StringType = type("StringType", (), {})
pyspark_types_stub.StructField = lambda *args: args
pyspark_types_stub.StructType = lambda fields: fields
sys.modules["pyspark"] = pyspark_stub
sys.modules["pyspark.sql"] = pyspark_sql_stub
sys.modules["pyspark.sql.functions"] = pyspark_sql_stub.functions
sys.modules["pyspark.sql.types"] = pyspark_types_stub

processor = importlib.import_module("alert_processor")


class FakeResult:
    def __init__(self, row=None):
        self.row = row

    def fetchone(self):
        return self.row


class FakeConnection:
    def __init__(self):
        self.events = {}
        self.alerts = {}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, query, params):
        if query == processor.INSERT_EVENT:
            event_id, topic, event_type = params[:3]
            occurred_at = params[4]
            if event_id in self.events:
                return FakeResult()
            self.events[event_id] = {
                "topic": topic,
                "event_type": event_type,
                "occurred_at": occurred_at,
            }
            return FakeResult((event_id,))

        if "SELECT count(*)" in query:
            start = params[0]
            count = sum(
                event["topic"] == "orders-events"
                and event["event_type"] == "order_created"
                and start <= event["occurred_at"] < start + timedelta(minutes=1)
                for event in self.events.values()
            )
            return FakeResult((count,))

        if query == processor.INSERT_ALERT:
            dedupe_key, *alert = params
            self.alerts.setdefault(dedupe_key, alert)
            return FakeResult()

        raise AssertionError(f"Unexpected SQL: {query}")


class FakeBatch:
    def __init__(self, rows):
        self.rows = rows

    def collect(self):
        return self.rows


class AlertProcessorTests(unittest.TestCase):
    def setUp(self):
        self.connection = FakeConnection()
        self.when = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)

    def order_row(self):
        raw = {
            "event_id": str(uuid4()),
            "event_type": "order_created",
            "event_version": 1,
            "occurred_at": self.when.isoformat(),
            "source": "controlled-test",
            "payload": {"order_id": 1, "total_cents": 1200},
        }
        return SimpleNamespace(
            topic="orders-events",
            partition=0,
            offset=len(self.connection.events),
            raw_json=json.dumps(raw),
        )

    def process(self, rows):
        with patch("alert_processor.psycopg.connect", return_value=self.connection):
            processor.process_alert_batch(FakeBatch(rows), 1)

    def test_controlled_order_events_alert_at_threshold_once_even_when_replayed(self):
        first = self.order_row()
        second = self.order_row()

        self.process([first])
        self.assertEqual(self.connection.alerts, {})

        self.process([second])
        self.assertEqual(len(self.connection.alerts), 1)
        alert = next(iter(self.connection.alerts.values()))
        self.assertEqual(alert[0], "order_spike")

        self.process([first, second])
        self.assertEqual(len(self.connection.alerts), 1)


if __name__ == "__main__":
    unittest.main()
