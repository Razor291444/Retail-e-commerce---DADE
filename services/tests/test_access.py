"""Contrôle d'accès : 401 sans jeton, 403 sans le bon rôle, refus par défaut."""
import importlib.util
import sys
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import jwt
import yaml
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from common import security  # noqa: E402
from common.permissions import ADMIN, ANALYST, CATALOG, CUSTOMER, KNOWN_ROLES, LOGISTICS, RULES, SERVICE, find_rule, matrix  # noqa: E402

spec = importlib.util.spec_from_file_location("gateway_app", ROOT / "gateway-authz" / "app.py")
gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
CONTRACT = ROOT.parent / "contracts" / "openapi.yaml"


def token(*roles, key=KEY, lifetime=900):
    now = int(time.time())
    return jwt.encode({"sub": "u1", "roles": list(roles), "iat": now, "exp": now + lifetime}, key, algorithm="RS256")


class GatewayTests(unittest.TestCase):
    def setUp(self):
        keys = SimpleNamespace(get_signing_key_from_jwt=lambda _: SimpleNamespace(key=KEY.public_key()))
        patcher = patch.object(security, "_jwks_client", lambda uri: keys)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = TestClient(gateway.app)

    def ask(self, method, path, bearer=None):
        headers = {"X-Forwarded-Method": method, "X-Forwarded-Uri": path}
        if bearer:
            headers["Authorization"] = f"Bearer {bearer}"
        return self.client.get("/authorize", headers=headers).status_code

    def test_identity(self):
        self.assertEqual(self.ask("GET", "/v1/orders"), 401)
        self.assertEqual(self.ask("GET", "/v1/orders", token(ADMIN, key=OTHER_KEY)), 401)
        self.assertEqual(self.ask("GET", "/v1/orders", token(ADMIN, lifetime=-5)), 401)
        self.assertEqual(self.ask("GET", "/v1/orders", token("inventé")), 401)

    def test_every_rule_for_every_role(self):
        for rule in RULES:
            path = rule.path.replace("{id}", "1")
            for role in KNOWN_ROLES:
                expected = 204 if role in find_rule(rule.method, path).roles else 403
                with self.subTest(route=f"{rule.method} {path}", role=role):
                    self.assertEqual(self.ask(rule.method, path, token(role)), expected)

    def test_the_shop_is_open_without_an_account(self):
        for rule in RULES:
            with self.subTest(route=f"{rule.method} {rule.path}"):
                self.assertEqual(self.ask(rule.method, rule.path.replace("{id}", "1")), 204 if find_rule(rule.method, rule.path).public else 401)
        self.assertEqual(self.ask("POST", "/v1/graphql", token(CUSTOMER, lifetime=-5)), 401)     # un mauvais jeton reste refusé

    def test_unknown_route_is_refused_even_for_admin(self):
        self.assertEqual(self.ask("GET", "/v1/secret", token(ADMIN)), 404)
        self.assertEqual(self.ask("DELETE", "/v1/orders/1", token(ADMIN)), 404)


class MatrixTests(unittest.TestCase):
    def test_sensitive_rules(self):
        self.assertEqual(find_rule("POST", "/v1/payments").roles, {ADMIN, SERVICE})
        self.assertEqual(find_rule("POST", "/v1/orders/1/payment").roles, {CUSTOMER, SERVICE})     # l'équipe ne paie pas
        self.assertEqual({r.path for r in RULES if r.public}, {"/v1/graphql", "/v1/inventory/availability", "/v1/clickstream-events"})
        self.assertEqual(find_rule("GET", "/v1/admin/users").roles, {ADMIN})
        self.assertNotIn(CUSTOMER, find_rule("GET", "/v1/inventory").roles)
        self.assertNotIn(ANALYST, find_rule("PATCH", "/v1/orders/1/status").roles)
        self.assertIn(LOGISTICS, find_rule("PUT", "/v1/inventory/1").roles)
        mutation = next(row for row in matrix() if "mutations" in row["endpoint"])
        self.assertEqual({r for r, access in mutation["access"].items() if access}, {ADMIN, CATALOG})

    def test_contract_describes_exactly_the_same_routes(self):
        paths = yaml.safe_load(CONTRACT.read_text())["paths"]
        public = {"POST /v1/auth/login", "POST /v1/auth/register", "POST /v1/auth/refresh", "POST /v1/auth/otp/request", "POST /v1/auth/otp/verify"}
        documented = {f"{verb.upper()} {path}" for path, verbs in paths.items() for verb in verbs if verb != "parameters"}
        self.assertEqual(documented - public, {f"{r.method} {r.path}" for r in RULES})


if __name__ == "__main__":
    unittest.main()
