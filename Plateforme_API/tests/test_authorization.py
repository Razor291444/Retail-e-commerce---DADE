import importlib.util
import sys
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
security_module = importlib.import_module("common.security")
InvalidAccessToken = security_module.InvalidAccessToken
verify_access_token = security_module.verify_access_token


def load_app(module_name: str, path: Path):
    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


gateway_app = load_app(
    "gateway_authz_app", ROOT / "gateway-authz" / "app.py"
)
catalog_app = load_app(
    "catalog_service_app", ROOT / "catalog-service" / "app.py"
)
inventory_app = load_app(
    "inventory_service_app", ROOT / "inventory-service" / "app.py"
)
payment_app = load_app(
    "payment_service_app", ROOT / "payment-service" / "app.py"
)
order_app = load_app("order_service_app", ROOT / "order-service" / "app.py")


def verified_claims(*roles: str):
    return {
        "sub": str(uuid.uuid4()),
        "roles": list(roles),
        "iat": 1,
        "exp": 4_102_444_800,
    }


class AuthorizationTests(unittest.TestCase):
    def test_gateway_requires_a_token_and_returns_401(self):
        response = TestClient(gateway_app.app).post(
            "/authorize",
            headers={
                "X-Forwarded-Uri": "/v1/orders",
                "X-Forwarded-Method": "GET",
            },
        )
        self.assertEqual(response.status_code, 401)

    def test_gateway_enforces_rest_role_matrix(self):
        client = TestClient(gateway_app.app)
        with patch.object(
            gateway_app, "verify_access_token", return_value=verified_claims("analyst")
        ):
            denied = client.post(
                "/authorize",
                headers={
                    "Authorization": "Bearer valid",
                    "X-Forwarded-Uri": "/v1/inventory/4",
                    "X-Forwarded-Method": "PUT",
                },
            )
        self.assertEqual(denied.status_code, 403)

        with patch.object(
            gateway_app, "verify_access_token", return_value=verified_claims("logistics")
        ):
            allowed = client.post(
                "/authorize",
                headers={
                    "Authorization": "Bearer valid",
                    "X-Forwarded-Uri": "/v1/inventory/4",
                    "X-Forwarded-Method": "PUT",
                },
            )
        self.assertEqual(allowed.status_code, 204)

        with patch.object(
            gateway_app,
            "verify_access_token",
            return_value=verified_claims("service_account"),
        ):
            admin_denied = client.post(
                "/authorize",
                headers={
                    "Authorization": "Bearer valid",
                    "X-Forwarded-Uri": "/v1/admin/users",
                    "X-Forwarded-Method": "GET",
                },
            )
        self.assertEqual(admin_denied.status_code, 403)

    def test_gateway_correlation_middleware_replaces_invalid_ids(self):
        response = TestClient(gateway_app.app).get(
            "/correlation", headers={"X-Request-ID": "not-a-uuid"}
        )
        self.assertEqual(response.status_code, 204)
        self.assertEqual(uuid.UUID(response.headers["X-Request-ID"]).version, 4)

    def test_rs256_verification_rejects_expired_or_extra_claims(self):
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        another_private_key = rsa.generate_private_key(
            public_exponent=65537, key_size=2048
        )
        client = SimpleNamespace(
            get_signing_key_from_jwt=lambda _token: SimpleNamespace(
                key=private_key.public_key()
            )
        )
        valid_payload = verified_claims("customer")
        valid = jwt.encode(
            valid_payload,
            private_key,
            algorithm="RS256",
            headers={"kid": "test-key"},
        )
        expired = jwt.encode(
            {**valid_payload, "exp": 1},
            private_key,
            algorithm="RS256",
            headers={"kid": "test-key"},
        )
        extra_claim = jwt.encode(
            {**valid_payload, "email": "private@example.test"},
            private_key,
            algorithm="RS256",
            headers={"kid": "test-key"},
        )
        falsified = jwt.encode(
            valid_payload,
            another_private_key,
            algorithm="RS256",
            headers={"kid": "test-key"},
        )
        with patch("common.security._jwks_client", return_value=client):
            self.assertEqual(verify_access_token(valid), valid_payload)
            with self.assertRaises(InvalidAccessToken):
                verify_access_token(expired)
            with self.assertRaises(InvalidAccessToken):
                verify_access_token(extra_claim)
            with self.assertRaises(InvalidAccessToken):
                verify_access_token(falsified)

    def test_services_enforce_roles_without_database_access(self):
        with patch(
            "common.security.verify_access_token",
            return_value=verified_claims("analyst"),
        ):
            inventory_response = TestClient(inventory_app.app).put(
                "/api/inventory/4",
                headers={"Authorization": "Bearer valid"},
                json={"product_id": 4, "quantity": 10},
            )
            payment_response = TestClient(payment_app.app).post(
                "/api/payments",
                headers={"Authorization": "Bearer valid"},
                json={"order_id": 4, "amount_cents": 100},
            )
            order_response = TestClient(order_app.app).post(
                "/api/orders",
                headers={
                    "Authorization": "Bearer valid",
                    "Idempotency-Key": str(uuid.uuid4()),
                },
                json={"items": [{"product_id": 4, "quantity": 1}]},
            )
        self.assertEqual(inventory_response.status_code, 403)
        self.assertEqual(payment_response.status_code, 403)
        self.assertEqual(order_response.status_code, 403)

    def test_catalog_mutations_return_forbidden_extension_for_analysts(self):
        with patch(
            "common.security.verify_access_token",
            return_value=verified_claims("analyst"),
        ):
            response = TestClient(catalog_app.app).post(
                "/graphql",
                headers={"Authorization": "Bearer valid"},
                json={
                    "query": (
                        'mutation { createProduct(product: {barcode: "123", '
                        'name: "Product", priceCents: 100}) { productId } }'
                    )
                },
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json()["errors"][0]["extensions"]["code"], "FORBIDDEN"
        )

    def test_catalog_manager_can_create_a_product(self):
        class FakeCollection:
            def find_one(self, *_args, **_kwargs):
                return None

            def insert_one(self, document):
                self.document = document

        collection = FakeCollection()
        with (
            patch(
                "common.security.verify_access_token",
                return_value=verified_claims("catalog_manager"),
            ),
            patch.object(catalog_app, "products", collection),
        ):
            response = TestClient(catalog_app.app).post(
                "/graphql",
                headers={"Authorization": "Bearer valid"},
                json={
                    "query": (
                        'mutation { createProduct(product: {barcode: "123", '
                        'name: "Product", priceCents: 100}) { productId price status } }'
                    )
                },
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["createProduct"]["price"], 1.0)
        self.assertEqual(collection.document["status"], "active")

    def test_customer_order_lookup_is_scoped_to_jwt_subject(self):
        claims = verified_claims("customer")
        subject = uuid.UUID(claims["sub"])
        created_at = datetime.now(timezone.utc)
        row = (42, 3, "PAID", 990, created_at, uuid.uuid4(), subject)

        class FakeCursor:
            def __init__(self, value):
                self.value = value

            def fetchone(self):
                return self.value

            def fetchall(self):
                return [(7, "Apples", 1, 990)]

        class FakeConnection:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def execute(self, query, parameters):
                if "c.auth_subject=%s" in query:
                    self.parameters = parameters
                    return FakeCursor(row)
                return FakeCursor(None)

        connection = FakeConnection()
        with (
            patch(
                "common.security.verify_access_token", return_value=claims
            ),
            patch.object(order_app.psycopg, "connect", return_value=connection),
        ):
            response = TestClient(order_app.app).get(
                "/api/orders/42", headers={"Authorization": "Bearer valid"}
            )
        self.assertEqual(connection.parameters, (42, subject))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["items"][0]["product_name"], "Apples")

    def test_only_order_service_defines_business_service_clients(self):
        order_source = (ROOT / "order-service" / "app.py").read_text(
            encoding="utf-8"
        )
        self.assertIn("CATALOG_URL", order_source)
        self.assertIn("INVENTORY_URL", order_source)
        self.assertIn("PAYMENT_URL", order_source)
        for service_path in (
            ROOT / "catalog-service" / "app.py",
            ROOT / "inventory-service" / "app.py",
            ROOT / "payment-service" / "app.py",
        ):
            source = service_path.read_text(encoding="utf-8")
            self.assertNotIn("httpx.AsyncClient", source)
            self.assertNotIn("INVENTORY_URL", source)
            self.assertNotIn("PAYMENT_URL", source)
            self.assertNotIn("CATALOG_URL", source)
        auth_source = (
            ROOT.parent
            / "services"
            / "auth-service"
            / "src"
            / "main"
            / "java"
        )
        for source_path in auth_source.rglob("*.java"):
            source = source_path.read_text(encoding="utf-8")
            for service_name in (
                "order-service",
                "inventory-service",
                "payment-service",
                "catalog-service",
            ):
                self.assertNotIn(service_name, source)
        compose = (ROOT.parent / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertIn("traefik.http.routers.orders-root.service=orders", compose)
        self.assertIn("traefik.http.routers.catalog.service=catalog", compose)
        self.assertIn("traefik.http.routers.java-payment.rule=PathPrefix", compose)
        self.assertNotIn("traefik.http.routers.auth.rule=PathPrefix", compose)


if __name__ == "__main__":
    unittest.main()
