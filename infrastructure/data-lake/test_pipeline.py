import unittest
import uuid

from transformations import consumption_rows, curate_rows, parquet_rows, safe_dataset_path


class PipelineTransformTests(unittest.TestCase):
    def test_curated_rows_normalize_email_and_currency(self):
        customer = curate_rows("orders.customers", [{"id": 7, "email": "  Buyer@Example.COM  "}])
        payment = curate_rows("payments.payments", [{"id": 3, "currency": " eur "}])

        self.assertEqual(customer[0]["email"], "buyer@example.com")
        self.assertEqual(payment[0]["currency"], "EUR")

    def test_curated_rows_reject_missing_or_duplicate_keys(self):
        with self.assertRaisesRegex(ValueError, "clé primaire incomplète"):
            curate_rows("orders.customers", [{"email": "buyer@example.com"}])
        with self.assertRaisesRegex(ValueError, "clé primaire dupliquée"):
            curate_rows("orders.customers", [{"id": 7}, {"id": 7}])

    def test_consumption_projection_removes_direct_customer_contact_data(self):
        rows = consumption_rows(
            "orders.customers",
            [{"id": 7, "name": "Buyer", "email": "buyer@example.com", "created_at": "2026-01-01"}],
        )

        self.assertEqual(rows, [{"id": 7, "created_at": "2026-01-01"}])

    def test_parquet_rows_serializes_nested_values_without_losing_json(self):
        rows = parquet_rows([{"payload": {"items": [1, 2]}}])

        self.assertEqual(rows[0]["payload"], '{"items": [1, 2]}')

    def test_parquet_rows_serializes_uuid_values(self):
        value = uuid.uuid4()

        self.assertEqual(parquet_rows([{"event_id": value}]), [{"event_id": str(value)}])

    def test_dataset_paths_are_s3_key_safe(self):
        self.assertEqual(safe_dataset_path("orders.order_items"), "orders/order_items")


if __name__ == "__main__":
    unittest.main()
