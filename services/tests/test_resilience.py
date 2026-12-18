"""Timeout, retry et disjoncteur : sans réseau, avec un faux serveur."""
import sys
import unittest
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common.resilience import CLOSED, HALF_OPEN, OPEN, CircuitBreaker, Dependency, DependencyUnavailable  # noqa: E402


class CircuitBreakerTests(unittest.TestCase):
    def setUp(self):
        self.now = 0.0
        self.breaker = CircuitBreaker("test", threshold=3, recovery=15, clock=lambda: self.now)

    def open(self):
        for _ in range(3):
            self.breaker.failure()

    def test_opens_after_three_failures(self):
        self.breaker.failure()
        self.breaker.failure()
        self.assertEqual(self.breaker.state, CLOSED)
        self.breaker.failure()
        self.assertEqual(self.breaker.state, OPEN)
        self.assertFalse(self.breaker.allow())

    def test_one_probe_after_recovery_then_closes(self):
        self.open()
        self.now = 15
        self.assertEqual(self.breaker.state, HALF_OPEN)
        self.assertTrue(self.breaker.allow())
        self.assertFalse(self.breaker.allow())
        self.breaker.success()
        self.assertEqual(self.breaker.state, CLOSED)

    def test_failed_probe_reopens(self):
        self.open()
        self.now = 15
        self.assertTrue(self.breaker.allow())
        self.breaker.failure()
        self.assertEqual(self.breaker.state, OPEN)


class DependencyTests(unittest.IsolatedAsyncioTestCase):
    def dependency(self, handler):
        self.calls = 0

        def counted(request):
            self.calls += 1
            return handler(self.calls, request)
        return Dependency("test", "http://test", transport=httpx.MockTransport(counted),
                          breaker=CircuitBreaker("test", threshold=10))

    async def test_retries_then_succeeds(self):
        dep = self.dependency(lambda n, r: httpx.Response(503 if n < 3 else 200))
        self.assertEqual((await dep.call("GET", "/")).status_code, 200)
        self.assertEqual(self.calls, 3)

    async def test_client_error_is_not_retried(self):
        dep = self.dependency(lambda n, r: httpx.Response(409))
        self.assertEqual((await dep.call("GET", "/")).status_code, 409)
        self.assertEqual(self.calls, 1)

    async def test_refused_connection_was_never_applied(self):
        def refuse(n, request):
            raise httpx.ConnectError("refus", request=request)
        with self.assertRaises(DependencyUnavailable) as caught:
            await self.dependency(refuse).call("POST", "/")
        self.assertFalse(caught.exception.maybe_applied)

    async def test_timeout_may_have_been_applied(self):
        def slow(n, request):
            raise httpx.ReadTimeout("lent", request=request)
        with self.assertRaises(DependencyUnavailable) as caught:
            await self.dependency(slow).call("POST", "/")
        self.assertTrue(caught.exception.maybe_applied)


if __name__ == "__main__":
    unittest.main()
