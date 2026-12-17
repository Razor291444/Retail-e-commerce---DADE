import asyncio
import importlib
import sys
import unittest
from pathlib import Path
from types import ModuleType

psycopg_stub = ModuleType("psycopg")
psycopg_stub.connect = None
sys.modules["psycopg"] = psycopg_stub
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

app = importlib.import_module("app")


class FakeCatalogResponse:
    def raise_for_status(self):
        pass

    def json(self):
        return {
            "data": {
                "product": {
                    "productId": 42,
                    "name": "Product",
                    "priceCents": 499,
                    "status": "ACTIVE",
                }
            }
        }


class FakeCatalogClient:
    def __init__(self):
        self.payload = None

    async def post(self, url, *, headers, json):
        self.payload = json
        return FakeCatalogResponse()


class CatalogPriceContractTests(unittest.TestCase):
    def test_order_uses_active_catalog_price_in_cents(self):
        client = FakeCatalogClient()
        product = asyncio.run(
            app._catalog_item(client, "service-token", "request-id", 42)
        )

        self.assertIn("priceCents", client.payload["query"])
        self.assertNotIn(" price ", client.payload["query"])
        self.assertEqual(product["unit_price_cents"], 499)


if __name__ == "__main__":
    unittest.main()
