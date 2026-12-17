import unittest
from datetime import datetime, timedelta, timezone

from alert_rules import (
    AlertPolicy,
    cart_abandonment_alert,
    cart_is_abandoned,
    is_late_event,
    order_spike_alert,
    parse_occurred_at,
    payment_alert,
    stock_alert,
    warehouse_alert,
)


class AlertRuleTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)

    def test_dates_from_java_and_python(self):
        for text in ("2026-12-12T12:00:00Z", "2026-12-12T12:00:00.000000678Z", "2026-12-12T12:00:00.0+00:00"):
            self.assertEqual(parse_occurred_at(text), self.now)

    def test_stock_alert_uses_threshold_from_event(self):
        event = {
            "event_type": "stock_updated",
            "source": "inventory-service",
            "occurred_at": self.now,
            "payload": {
                "product_id": 42,
                "warehouse_id": 3,
                "quantity": 10,
                "reserved_quantity": 8,
                "reorder_threshold": 2,
            },
        }

        alert = stock_alert(event)

        self.assertEqual(alert["type"], "stock_nearout")
        self.assertEqual(alert["details"]["available_quantity"], 2)

    def test_stock_above_payload_threshold_does_not_alert(self):
        event = {
            "event_type": "stock_updated",
            "source": "inventory-service",
            "occurred_at": self.now,
            "payload": {
                "product_id": 42,
                "warehouse_id": 3,
                "available_quantity": 3,
                "reorder_threshold": 2,
            },
        }

        self.assertIsNone(stock_alert(event))

    def test_payment_failure_creates_alert_from_event(self):
        event = {
            "event_type": "payment_failed",
            "source": "payments-events",
            "occurred_at": self.now,
            "payload": {"payment_id": "p-1", "order_id": "o-1", "failure_reason": "declined"},
        }

        alert = payment_alert(event)

        self.assertEqual(alert["type"], "payment_failed")
        self.assertEqual(alert["details"]["failure_reason"], "declined")

    def test_order_spike_only_alerts_at_configured_threshold(self):
        below = order_spike_alert("order-service", 4, 5, self.now)
        at_threshold = order_spike_alert("order-service", 5, 5, self.now)

        self.assertIsNone(below)
        self.assertEqual(at_threshold["details"]["orders_created"], 5)

    def test_late_event_is_rejected_against_watermark(self):
        watermark = self.now

        self.assertTrue(is_late_event(self.now - timedelta(seconds=1), watermark))
        self.assertFalse(is_late_event(self.now, watermark))

    def test_cart_abandonment_requires_timeout_and_no_checkout(self):
        cart_at = self.now - timedelta(minutes=31)

        self.assertTrue(cart_is_abandoned(cart_at, None, self.now, 30))
        self.assertFalse(cart_is_abandoned(cart_at, self.now, self.now, 30))
        self.assertFalse(
            cart_is_abandoned(self.now - timedelta(minutes=5), None, self.now, 30)
        )
        alert = cart_abandonment_alert("session-1", "clickstream", cart_at)
        self.assertEqual(alert["dedupe_key"], f"cart_abandoned:session-1:{cart_at.isoformat()}")

    def test_out_of_stock_is_critical(self):
        event = {"event_type": "stock_updated", "source": "inventory-service", "occurred_at": self.now,
                 "payload": {"product_id": 1, "warehouse_id": 1, "available_quantity": 0, "reorder_threshold": 5}}
        self.assertEqual((stock_alert(event)["title"], stock_alert(event)["severity"]), ("Rupture de stock", "critical"))

    def test_warehouse_alert_uses_the_configured_limit(self):
        event = {"source": "inventory-service", "occurred_at": self.now, "payload": {"warehouse_id": 1, "fill_rate_pct": 85}}
        self.assertIsNone(warehouse_alert(event, 90))
        self.assertEqual(warehouse_alert(event, 80)["details"]["threshold"], 80)
        self.assertIsNotNone(warehouse_alert(event, 85))       # seuil atteint : déjà en alerte

    def test_customer_is_attached_to_personal_alerts(self):
        event = {"event_type": "payment_failed", "source": "payment-service", "occurred_at": self.now,
                 "payload": {"payment_id": "p", "order_id": "o", "user_id": "u-1"}}
        self.assertEqual(payment_alert(event)["details"]["user_id"], "u-1")
        self.assertEqual(cart_abandonment_alert("s", "clickstream-api", self.now, "u-1", 30)["details"]["user_id"], "u-1")

    def test_policy_rejects_non_positive_thresholds(self):
        with self.assertRaises(ValueError):
            AlertPolicy(order_spike_count=0, cart_abandoned_minutes=1)


if __name__ == "__main__":
    unittest.main()