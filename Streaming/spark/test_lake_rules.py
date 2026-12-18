"""Contrôles de qualité du Data Lake : une mauvaise ligne est rejetée avec la bonne raison."""
import unittest

from pyspark.sql import SparkSession
from pyspark.sql import functions as F

from lake_rules import SOURCES, reject_expression

ORDERS = next(s for s in SOURCES if s.name == "orders")


class LakeRulesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spark = SparkSession.builder.master("local[1]").config("spark.ui.enabled", "false").getOrCreate()

    @classmethod
    def tearDownClass(cls):
        cls.spark.stop()

    def failed(self, order_id=1, total=100, currency="EUR", status="PAID", date="2026-01-01", copies=1):
        rows = self.spark.createDataFrame([(order_id, total, currency, status, date, copies)],
                                          "id int, total_cents int, currency string, status string, created_at string, _copies int")
        return rows.withColumn("created_at", F.to_timestamp("created_at")).select(F.expr(reject_expression(ORDERS))).first()[0]

    def test_rules(self):
        self.assertEqual(self.failed(), [])
        self.assertEqual(self.failed(order_id=None), ["clé présente"])
        self.assertEqual(self.failed(copies=2), ["clé unique"])
        self.assertEqual(self.failed(total=None), ["total positif"])
        self.assertEqual(self.failed(date="2099-01-01"), ["date plausible"])
        self.assertEqual(self.failed(total=-1, currency="USD", status="???"), ["total positif", "devise EUR", "statut connu"])


if __name__ == "__main__":
    unittest.main()
