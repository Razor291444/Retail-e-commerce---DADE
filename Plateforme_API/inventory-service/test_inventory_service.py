import importlib
import unittest
import sys
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

from fastapi import HTTPException

psycopg_stub = ModuleType("psycopg")
psycopg_stub.connect = None
sys.modules["psycopg"] = psycopg_stub
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

app = importlib.import_module("app")
ReservationRequest = app.ReservationRequest
reserve = app.reserve
upsert_stock = app._upsert_stock
list_stock = app.list_stock
list_product_availability = app.list_product_availability


class FakeResult:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0] if self.rows else None


class FakeConnection:
    def __init__(self, stock_rows):
        self.queries = []
        self.stock_rows = [
            {
                "product_id": 7,
                "warehouse_id": warehouse_id,
                "quantity": quantity,
                "reserved_quantity": reserved,
                "reorder_threshold": 2,
            }
            for warehouse_id, quantity, reserved in stock_rows
        ]
        self.committed = False
        self.stock_insert_conflict = False

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, query, params):
        self.queries.append((query, params))
        if query.lstrip().startswith(
            "SELECT product_id, SUM(quantity-reserved_quantity)"
        ):
            selected = set(params[0])
            totals = {}
            for row in self.stock_rows:
                if row["product_id"] in selected:
                    totals[row["product_id"]] = totals.get(row["product_id"], 0) + (
                        row["quantity"] - row["reserved_quantity"]
                    )
            return FakeResult(list(totals.items()))

        if query.lstrip().startswith("SELECT COUNT(*) FROM inventory.stock"):
            return FakeResult([(len(self.stock_rows),)])

        if query.lstrip().startswith(
            "SELECT product_id,warehouse_id,quantity,reserved_quantity,reorder_threshold,updated_at"
        ):
            return FakeResult([
                (
                    row["product_id"],
                    row["warehouse_id"],
                    row["quantity"],
                    row["reserved_quantity"],
                    row["reorder_threshold"],
                    None,
                )
                for row in self.stock_rows
            ])

        if "pg_advisory_xact_lock" in query:
            return FakeResult([])

        if query.lstrip().startswith("SELECT 1 FROM inventory.warehouse"):
            return FakeResult([(1,)])

        if query.lstrip().startswith("SELECT reserved_quantity FROM inventory.stock"):
            return FakeResult([])

        if query.lstrip().startswith("SELECT quantity,reserved_quantity,reorder_threshold"):
            product_id, warehouse_id = params
            row = next(
                (
                    stock for stock in self.stock_rows
                    if stock["product_id"] == product_id
                    and stock["warehouse_id"] == warehouse_id
                ),
                None,
            )
            return FakeResult(
                [(
                    row["quantity"],
                    row["reserved_quantity"],
                    row["reorder_threshold"],
                )] if row else []
            )

        if query.lstrip().startswith("INSERT INTO inventory.kafka_outbox"):
            return FakeResult([])

        if query.lstrip().startswith("INSERT INTO inventory.stock"):
            return FakeResult([] if self.stock_insert_conflict else [(7, 1, 5, 0, 10, None)])

        if query.lstrip().startswith("SELECT product_id,warehouse_id,quantity,status"):
            return FakeResult([])

        if query.lstrip().startswith("SELECT warehouse_id,quantity,reserved_quantity"):
            product_id = params[0]
            warehouse_id = params[1] if len(params) == 2 else None
            rows = [
                (row["warehouse_id"], row["quantity"], row["reserved_quantity"])
                for row in self.stock_rows
                if product_id == row["product_id"]
                and (warehouse_id is None or row["warehouse_id"] == warehouse_id)
            ]
            return FakeResult(rows)

        if query.lstrip().startswith("UPDATE inventory.stock"):
            allocated, product_id, warehouse_id = params
            self.assert_product(product_id)
            for row in self.stock_rows:
                if row["warehouse_id"] == warehouse_id:
                    row["reserved_quantity"] += allocated
                    return FakeResult([])
            raise AssertionError(f"Unknown warehouse {warehouse_id}")

        if query.lstrip().startswith("INSERT INTO inventory.reservations"):
            return FakeResult([])

        if query.lstrip().startswith("INSERT INTO inventory.outbox"):
            return FakeResult([])

        raise AssertionError(f"Unexpected SQL: {query}")

    def assert_product(self, product_id):
        if product_id != 7:
            raise AssertionError(f"Unexpected product {product_id}")

    def commit(self):
        self.committed = True


class InventoryReservationTests(unittest.TestCase):
    def test_list_stock_supports_an_unfiltered_page(self):
        connection = FakeConnection([(1, 5, 3), (2, 10, 7)])

        with patch("app.psycopg.connect", return_value=connection):
            result = list_stock(product_id=None, limit=50, offset=0)

        self.assertEqual(result["total"], 2)
        self.assertEqual(len(result["items"]), 2)
        self.assertTrue(
            all("%s::integer IS NULL" in query for query, _ in connection.queries[:2])
        )

    def test_product_availability_aggregates_live_stock_across_warehouses(self):
        connection = FakeConnection([(1, 5, 3), (2, 10, 7)])

        with patch("app.psycopg.connect", return_value=connection):
            result = list_product_availability(product_ids=[7])

        self.assertEqual(result["items"], [{"product_id": 7, "available_quantity": 5}])
        self.assertEqual(connection.queries[0][1], ([7],))

    def test_product_availability_rejects_non_positive_ids(self):
        with self.assertRaises(HTTPException) as raised:
            list_product_availability(product_ids=[0])

        self.assertEqual(raised.exception.status_code, 422)

    def test_reservation_allocates_only_available_units_across_warehouses(self):
        connection = FakeConnection([(1, 5, 3), (2, 10, 7)])

        with patch("app.psycopg.connect", return_value=connection):
            result = reserve(ReservationRequest(order_id=15, product_id=7, quantity=4))

        self.assertEqual(
            result["allocations"],
            [
                {"product_id": 7, "warehouse_id": 1, "quantity": 2},
                {"product_id": 7, "warehouse_id": 2, "quantity": 2},
            ],
        )
        self.assertEqual([row["reserved_quantity"] for row in connection.stock_rows], [5, 9])
        self.assertTrue(connection.committed)

    def test_insufficient_available_stock_does_not_update_any_warehouse(self):
        connection = FakeConnection([(1, 5, 3), (2, 10, 7)])

        with patch("app.psycopg.connect", return_value=connection):
            with self.assertRaises(HTTPException) as raised:
                reserve(ReservationRequest(order_id=15, product_id=7, quantity=6))

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual([row["reserved_quantity"] for row in connection.stock_rows], [3, 7])
        self.assertFalse(connection.committed)

    def test_explicit_warehouse_limits_the_allocation(self):
        connection = FakeConnection([(1, 5, 3), (2, 10, 7)])

        with patch("app.psycopg.connect", return_value=connection):
            result = reserve(ReservationRequest(order_id=15, product_id=7, quantity=2, warehouse_id=2))

        self.assertEqual(
            result["allocations"],
            [{"product_id": 7, "warehouse_id": 2, "quantity": 2}],
        )
        self.assertEqual([row["reserved_quantity"] for row in connection.stock_rows], [3, 9])

    def test_create_returns_conflict_if_insert_loses_a_concurrent_race(self):
        connection = FakeConnection([])
        connection.stock_insert_conflict = True

        with patch("app.psycopg.connect", return_value=connection):
            with self.assertRaises(HTTPException) as raised:
                upsert_stock(7, 1, 5, 10, create_only=True)

        self.assertEqual(raised.exception.status_code, 409)
        self.assertFalse(connection.committed)


if __name__ == "__main__":
    unittest.main()
