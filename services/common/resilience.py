"""Résilience des appels entre services : timeout, retry, circuit breaker et bulkhead."""
from __future__ import annotations

import asyncio
import logging
import random
import time
from typing import Any

import httpx
from prometheus_client import Counter, Gauge

LOG = logging.getLogger("resilience")
STATE = Gauge("circuit_breaker_state", "0 = fermé, 1 = semi-ouvert, 2 = ouvert.", ("dependency",))
RETRIES = Counter("dependency_retries_total", "Nouveaux essais après un échec.", ("dependency",))
FAILURES = Counter("dependency_failures_total", "Appels en échec vers une dépendance.", ("dependency", "reason"))

CLOSED, HALF_OPEN, OPEN = "CLOSED", "HALF_OPEN", "OPEN"
_STATE_VALUE = {CLOSED: 0, HALF_OPEN: 1, OPEN: 2}


class DependencyUnavailable(Exception):
    """La dépendance n'a pas répondu. `maybe_applied` : l'appel a peut-être été traité quand même."""

    def __init__(self, dependency: str, reason: str, maybe_applied: bool) -> None:
        super().__init__(f"{dependency} indisponible ({reason})")
        self.dependency, self.reason, self.maybe_applied = dependency, reason, maybe_applied


class CircuitBreaker:
    """Après `threshold` échecs de suite, les appels sont coupés pendant `recovery` secondes."""

    def __init__(self, name: str, threshold: int = 3, recovery: float = 15.0, clock=time.monotonic) -> None:
        self.name, self.threshold, self.recovery, self.clock = name, threshold, recovery, clock
        self.failures, self.opened_at, self._state, self._probing = 0, 0.0, CLOSED, False
        STATE.labels(name).set(0)

    def _set(self, state: str) -> None:
        if state != self._state:
            LOG.warning("circuit_breaker_%s", state.lower(), extra={"dependency": self.name})
        self._state = state
        STATE.labels(self.name).set(_STATE_VALUE[state])

    @property
    def state(self) -> str:
        if self._state == OPEN and self.clock() - self.opened_at >= self.recovery:
            self._set(HALF_OPEN)
            self._probing = False
        return self._state

    def allow(self) -> bool:
        state = self.state
        if state == CLOSED:
            return True
        if state == HALF_OPEN and not self._probing:
            self._probing = True          # un seul appel d'essai
            return True
        return False

    def success(self) -> None:
        self.failures, self._probing = 0, False
        self._set(CLOSED)

    def failure(self) -> None:
        self.failures += 1
        if self._state == HALF_OPEN or self.failures >= self.threshold:
            self.opened_at, self._probing = self.clock(), False
            self._set(OPEN)


class Dependency:
    """Client HTTP d'un service. Les appels envoyés deux fois doivent être idempotents."""

    def __init__(self, name: str, base_url: str, timeout: float = 2.0, retries: int = 2,
                 max_concurrent: int = 20, breaker: CircuitBreaker | None = None,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.name, self.retries = name, retries
        self.breaker = breaker or CircuitBreaker(name)
        self.bulkhead = asyncio.Semaphore(max_concurrent)   # une dépendance lente ne bloque pas les autres
        self.client = httpx.AsyncClient(base_url=base_url, timeout=httpx.Timeout(timeout, connect=1.0), transport=transport)

    async def call(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        maybe_applied = False
        for attempt in range(self.retries + 1):
            if not self.breaker.allow():
                FAILURES.labels(self.name, "circuit_open").inc()
                raise DependencyUnavailable(self.name, "circuit ouvert", maybe_applied)
            try:
                async with self.bulkhead:
                    response = await self.client.request(method, path, **kwargs)
                if response.status_code < 500:
                    self.breaker.success()
                    return response
                reason, maybe_applied = f"HTTP {response.status_code}", True
            except (httpx.ConnectError, httpx.ConnectTimeout):
                reason = "connexion impossible"
            except httpx.TimeoutException:
                reason, maybe_applied = "délai dépassé", True
            except httpx.HTTPError as exc:
                reason, maybe_applied = type(exc).__name__, True
            self.breaker.failure()
            FAILURES.labels(self.name, reason).inc()
            if attempt < self.retries:
                RETRIES.labels(self.name).inc()
                await asyncio.sleep(0.1 * 2 ** attempt + random.uniform(0, 0.05))
        raise DependencyUnavailable(self.name, reason, maybe_applied)

    async def close(self) -> None:
        await self.client.aclose()
