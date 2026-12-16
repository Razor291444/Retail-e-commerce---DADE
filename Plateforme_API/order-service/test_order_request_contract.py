import importlib
import sys
import unittest
import uuid
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

psycopg_stub = ModuleType("psycopg")
psycopg_stub.connect = None
sys.modules["psycopg"] = psycopg_stub
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

app = importlib.import_module("app")


class OrderRequestContractTests(unittest.TestCase):
    def request(self, outcome):
        return app.OrderRequest(
            items=[app.Item(product_id=7, quantity=2)],
            payment_outcome=outcome,
        )

    def test_idempotency_hash_includes_the_payment_simulation_outcome(self):
        accepted = self.request("accepted")
        refused = self.request("refused")

        self.assertEqual(
            app._order_request_hash(accepted),
            app._order_request_hash(self.request("accepted")),
        )
        self.assertNotEqual(
            app._order_request_hash(accepted),
            app._order_request_hash(refused),
        )

    def test_service_account_failure_is_explicit_when_credentials_are_absent(self):
        import asyncio
        from fastapi import HTTPException
        from unittest.mock import patch

        with (
            patch.object(app, "SERVICE_ACCOUNT_EMAIL", ""),
            patch.object(app, "SERVICE_ACCOUNT_PASSWORD", ""),
        ):
            with self.assertRaises(HTTPException) as raised:
                asyncio.run(app.get_service_account_token(None, "request-id"))

        self.assertEqual(raised.exception.status_code, 503)

    def test_order_listing_applies_search_status_limit_and_offset(self):
        class FakeResult:
            def fetchall(self):
                return []

        class FakeConnection:
            params = None

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

            def execute(self, query, params):
                self.params = params
                return FakeResult()

        connection = FakeConnection()
        request = type(
            "Request",
            (),
            {
                "state": type(
                    "State",
                    (),
                    {"claims": {"roles": ["admin"], "sub": str(uuid.uuid4())}},
                )(),
            },
        )()

        with patch("app.psycopg.connect", return_value=connection):
            app.list_orders(
                request,
                limit=10,
                offset=20,
                search="42",
                status_filter="PAID",
            )

        self.assertEqual(connection.params[0:2], ("PAID", "PAID"))
        self.assertEqual(connection.params[2:5], ("42", "%42%", "%42%"))
        self.assertEqual(connection.params[5:], (10, 20))


if __name__ == "__main__":
    unittest.main()
