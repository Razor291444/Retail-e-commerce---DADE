"""Saga de commande : chaque échec doit déclencher la bonne annulation."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "order-service")]
import saga as saga_module  # noqa: E402
from common.resilience import DependencyUnavailable  # noqa: E402
from saga import OrderSaga, SagaError  # noqa: E402


class FakeRepository:
    """Garde le statut et les étapes en mémoire."""

    def __init__(self):
        self.status, self.reason, self.steps = "PENDING", None, []

    def get(self, order_id, subject=None, with_saga=True):
        return {"id": order_id, "total_cents": 500, "payment_reference": "ref-1", "customer_subject": "u-1", "items": [{"product_id": 1, "quantity": 2}]}

    def log_step(self, order_id, step, outcome, detail=None):
        self.steps.append((step, outcome))

    def change_status(self, order_id, expected, new, reason=None, request_id=None):
        if self.status != expected:
            return False
        self.status, self.reason = new, reason
        return True


class FakeService:
    def __init__(self, answers):
        self.answers, self.calls, self.bodies = answers, [], []

    async def call(self, method, path, **kwargs):
        action = path.rsplit("/", 1)[-1] if method == "POST" else "read"
        self.calls.append((action, kwargs.get("headers", {})))
        self.bodies.append(kwargs.get("json"))
        answer = self.answers[action]
        if isinstance(answer, Exception):
            raise answer
        return httpx.Response(answer[0], json=answer[1])


class SagaTests(unittest.IsolatedAsyncioTestCase):
    def build(self, stock=None, payment=None):
        self.repo = FakeRepository()
        self.stock = FakeService({"reservations": (200, {}), "confirm": (200, {}), "release": (200, {}), **(stock or {})})
        self.payment = FakeService({"payments": (201, {"status": "paid"}), "read": (200, []), **(payment or {})})

        async def token():
            return "jeton"
        patcher = patch.object(saga_module, "repository", self.repo)
        patcher.start()
        self.addCleanup(patcher.stop)
        return OrderSaga(SimpleNamespace(inventory=self.stock, payment=self.payment), SimpleNamespace(get=token))

    def actions(self, service):
        return [action for action, _ in service.calls]

    async def order_and_pay(self, saga, outcome="accepted"):
        await saga.reserve(1, "req")
        await saga.pay(1, outcome, "req")

    async def fails_with(self, saga, code):
        with self.assertRaises(SagaError) as caught:
            await self.order_and_pay(saga)
        self.assertEqual(caught.exception.code, code)

    async def test_success(self):
        await self.order_and_pay(self.build())
        self.assertEqual(self.repo.status, "PAID")
        self.assertEqual(self.actions(self.stock), ["reservations", "confirm"])
        self.assertEqual(self.payment.calls[0][1]["Idempotency-Key"], "ref-1")

    async def test_ordering_does_not_charge(self):
        await self.build().reserve(1, "req")
        self.assertEqual(self.repo.status, "AWAITING_PAYMENT")
        self.assertEqual(self.payment.calls, [])

    async def test_cancelled_order_gives_stock_back_and_cannot_be_paid(self):
        saga = self.build()
        await saga.reserve(1, "req")
        await saga.cancel(1, "CUSTOMER_CANCELLED", "req")
        self.assertEqual((self.repo.status, self.repo.reason), ("CANCELLED", "CUSTOMER_CANCELLED"))
        self.assertEqual(self.actions(self.stock), ["reservations", "release"])
        with self.assertRaises(SagaError) as caught:
            await saga.pay(1, "accepted", "req")
        self.assertEqual(caught.exception.code, "ORDER_NOT_PAYABLE")
        self.assertEqual(self.payment.calls, [])

    async def test_second_payment_is_refused(self):
        saga = self.build()
        await self.order_and_pay(saga)
        with self.assertRaises(SagaError):
            await saga.pay(1, "accepted", "req")
        self.assertEqual(len(self.payment.calls), 1)

    async def test_refused_card_and_customer_reach_the_payment_service(self):
        saga = self.build(payment={"payments": (422, {"failure_reason": "SIMULATION_REFUSED"})})
        with self.assertRaises(SagaError):
            await self.order_and_pay(saga, "refused")
        self.assertEqual(self.payment.bodies[0]["simulation_outcome"], "refused")
        self.assertEqual(self.payment.bodies[0]["user_id"], "u-1")
        self.assertEqual(self.repo.status, "PAYMENT_FAILED")

    async def test_no_stock_means_no_payment(self):
        await self.fails_with(self.build(stock={"reservations": (409, {"code": "INSUFFICIENT_STOCK"})}), "INSUFFICIENT_STOCK")
        self.assertEqual(self.repo.status, "CANCELLED")
        self.assertEqual(self.payment.calls, [])

    async def test_refused_payment_gives_stock_back(self):
        await self.fails_with(self.build(payment={"payments": (422, {"failure_reason": "LIMIT"})}), "PAYMENT_REFUSED")
        self.assertEqual((self.repo.status, self.repo.reason), ("PAYMENT_FAILED", "LIMIT"))
        self.assertEqual(self.actions(self.stock), ["reservations", "release"])

    async def test_payment_down_gives_stock_back(self):
        down = DependencyUnavailable("payment", "connexion impossible", False)
        await self.fails_with(self.build(payment={"payments": down}), "PAYMENT_UNAVAILABLE")
        self.assertEqual(self.repo.status, "CANCELLED")
        self.assertIn("release", self.actions(self.stock))

    async def test_unknown_payment_result_is_never_guessed(self):
        slow = DependencyUnavailable("payment", "délai dépassé", True)
        await self.fails_with(self.build(payment={"payments": slow}), "ORDER_PENDING")
        self.assertEqual(self.repo.status, "PENDING")
        self.assertNotIn("release", self.actions(self.stock))

    async def test_recovery_confirms_a_paid_order(self):
        await self.build(payment={"read": (200, [{"status": "paid"}])}).recover(1, "req")
        self.assertEqual(self.repo.status, "PAID")
        self.assertEqual(self.actions(self.stock), ["confirm"])

    async def test_recovery_cancels_an_unpaid_order(self):
        await self.build().recover(1, "req")
        self.assertEqual((self.repo.status, self.repo.reason), ("CANCELLED", "RECOVERED"))
        self.assertEqual(self.actions(self.stock), ["release"])


if __name__ == "__main__":
    unittest.main()
