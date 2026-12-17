import asyncio
import os
import unittest

from fastapi import FastAPI

from Plateforme_API.common.observability import configure_observability


async def call_asgi(app: FastAPI, path: str) -> tuple[int, dict[bytes, bytes], bytes]:
    sent = []

    async def receive() -> dict:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: dict) -> None:
        sent.append(message)

    encoded_path = path.encode()
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": encoded_path,
        "query_string": b"",
        "headers": [],
        "client": ("127.0.0.1", 12345),
        "server": ("testserver", 80),
        "state": {},
        "extensions": {},
    }
    await app(scope, receive, send)
    start = next(message for message in sent if message["type"] == "http.response.start")
    body = b"".join(
        message.get("body", b"")
        for message in sent
        if message["type"] == "http.response.body"
    )
    return start["status"], dict(start["headers"]), body


class ObservabilityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.previous_sampler = os.environ.get("OTEL_TRACES_SAMPLER_ARG")
        os.environ["OTEL_TRACES_SAMPLER_ARG"] = "0"

    def tearDown(self) -> None:
        if self.previous_sampler is None:
            os.environ.pop("OTEL_TRACES_SAMPLER_ARG", None)
        else:
            os.environ["OTEL_TRACES_SAMPLER_ARG"] = self.previous_sampler

    def test_request_metrics_and_correlation_id_are_exposed(self) -> None:
        app = FastAPI()

        @app.get("/health")
        async def health() -> dict[str, str]:
            return {"status": "ok"}

        configure_observability(app, "test-observability")
        status, headers, _ = asyncio.run(call_asgi(app, "/health"))

        self.assertEqual(status, 200)
        request_id = dict(headers).get(b"x-request-id")
        self.assertIsNotNone(request_id)

        metrics_status, _, metrics_body = asyncio.run(call_asgi(app, "/metrics"))
        self.assertEqual(metrics_status, 200)
        self.assertIn(b"http_server_requests_total", metrics_body)
        self.assertIn(b'service="test-observability"', metrics_body)
        self.assertIn(b'route="/health"', metrics_body)


if __name__ == "__main__":
    unittest.main()
