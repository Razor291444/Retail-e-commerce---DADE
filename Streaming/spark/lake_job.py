"""Traitement batch du Data Lake : raw -> staging -> curated -> consumption, au format Delta Lake.

  raw          copie fidèle des sources, relue seulement pour les lignes modifiées
  staging      types contrôlés, qualité vérifiée, email remplacé par un code
  curated      données croisées entre services, prêtes pour l'analyse
  consumption  petits tableaux lus par les tableaux de bord
  quarantine   lignes rejetées, avec la raison
"""
from __future__ import annotations

import argparse
import json
import os

import psycopg
from delta.tables import DeltaTable
from pymongo import MongoClient
from pyspark.sql import DataFrame
from pyspark.sql import functions as F
from pyspark.sql.utils import AnalysisException

from common_spark import LAKE, build_session
from lake_rules import CONSUMPTION, CURATED, PAID_STATUSES, SOURCES, Source, all_rules, reject_expression

DB_URL = os.environ["LAKE_DATABASE_URL"]
JDBC = {"url": os.environ["LAKE_JDBC_URL"], "user": os.environ["LAKE_DB_USER"], "password": os.environ["LAKE_DB_PASSWORD"],
        "driver": "org.postgresql.Driver", "fetchsize": "10000"}
TABLES = {"customers": "orders.customers", "orders": "orders.orders", "order_items": "orders.order_items",
          "payments": "payments.payments", "stock": "inventory.stock", "warehouses": "inventory.warehouse"}
PRODUCT_FIELDS = ("product_id", "barcode", "name", "brand", "category", "subcategory", "price_cents", "currency", "status")
PSEUDO_KEY = os.environ["LAKE_PSEUDO_KEY"]


class LakeRun:
    def __init__(self, run_id: str) -> None:
        self.run_id, self.spark = run_id, build_session("market-lake")
        self.db = psycopg.connect(DB_URL, autocommit=True)
        self.rows_read = self.rows_rejected = 0

    # ---------- lecture des sources ----------
    def jdbc(self, query: str) -> DataFrame:
        return self.spark.read.format("jdbc").options(**JDBC).option("query", query).load()

    def read_products(self) -> DataFrame:
        with MongoClient(os.environ["MONGO_URI"]) as client:
            documents = client.get_default_database()["catalog"].find({}, {"_id": 0})
            rows = [tuple(None if d.get(f) is None else str(d[f]) for f in PRODUCT_FIELDS)
                    + (json.dumps(d.get("attributes") or {}, ensure_ascii=False, default=str),) for d in documents]
        schema = ", ".join(f"{f} string" for f in (*PRODUCT_FIELDS, "attributes"))
        return (self.spark.createDataFrame(rows, schema)
                .withColumn("product_id", F.col("product_id").cast("int")).withColumn("price_cents", F.col("price_cents").cast("long")))

    def existing(self, path: str) -> DataFrame | None:
        try:
            return self.spark.read.format("delta").load(path)
        except AnalysisException:
            return None

    # ---------- raw ----------
    def ingest(self, source: Source) -> None:
        path, previous = f"{LAKE}/raw/{source.name}", None
        if source.name == "products":
            frame = self.read_products()
        else:
            previous = self.existing(path) if source.incremental else None
            table = TABLES[source.name]
            since = previous.agg(F.max(source.incremental)).first()[0] if previous is not None else None
            frame = self.jdbc(f"SELECT * FROM {table}" + (f" WHERE {source.incremental} >= '{since.isoformat()}+00'" if since else ""))
        frame = frame.withColumn("_run_id", F.lit(self.run_id)).withColumn("_ingested_at", F.current_timestamp()).cache()
        count = frame.count()
        self.rows_read += count
        if previous is None:
            self.save(frame, "raw", source.name, partition="status" if source.name == "orders" else None)
        elif count:
            (DeltaTable.forPath(self.spark, path).alias("old").merge(frame.alias("new"), f"old.{source.key} = new.{source.key}")
             .whenMatchedUpdateAll().whenNotMatchedInsertAll().execute())
        frame.unpersist()
        self.describe("raw", source.name, source.description, source.origin, source.owner, source.sensitivity)
        print(f"raw/{source.name} : {count} ligne(s) lues", flush=True)

    # ---------- staging et qualité ----------
    def validate(self, source: Source) -> None:
        raw = self.spark.read.format("delta").load(f"{LAKE}/raw/{source.name}")
        copies = raw.groupBy(F.expr(source.key).alias("_key")).agg(F.count("*").alias("_copies"))
        checked = (raw.withColumn("_key", F.expr(source.key)).join(copies, "_key", "left").fillna(1, ["_copies"])
                   .withColumn("_failed", F.expr(reject_expression(source))).drop("_key", "_copies").cache())
        rules = list(all_rules(source))
        totals = checked.agg(F.count("*"), F.sum((F.size("_failed") > 0).cast("int")),
                             *[F.sum(F.array_contains("_failed", rule).cast("int")) for rule in rules]).first()
        total, rejected = totals[0], totals[1] or 0
        self.rows_rejected += rejected
        for rule, failed in zip(rules, totals[2:]):
            self.db.execute("INSERT INTO lake.quality_results(run_id, dataset, rule, rows_checked, rows_failed, status) VALUES (%s,%s,%s,%s,%s,%s)",
                            (self.run_id, source.name, rule, total, failed or 0, "FAILED" if failed else "PASSED"))
        if rejected:
            bad = checked.filter(F.size("_failed") > 0)
            columns = [c for c in bad.columns if c not in ("_failed", "email", "name")]
            self.save(bad.select(F.to_json(F.struct(*columns)).alias("row"), F.col("_failed").alias("failed_rules"),
                                 F.lit(self.run_id).alias("run_id"), F.current_timestamp().alias("rejected_at")), "quarantine", source.name)
            self.describe("quarantine", source.name, f"Lignes rejetées de {source.name}", f"raw : {source.name}", source.owner)
        clean = checked.filter(F.size("_failed") == 0).drop("_failed", "_run_id", "_ingested_at")
        if source.name == "customers":       # RGPD : plus aucune donnée personnelle en clair après la zone raw
            clean = (clean.withColumn("email_code", F.sha2(F.concat(F.lit(PSEUDO_KEY), F.lower(F.trim("email"))), 256))
                     .drop("email", "name", "auth_subject"))
        if source.name == "orders":
            clean = clean.withColumn("order_month", F.date_format("created_at", "yyyy-MM"))
        self.save(clean, "staging", source.name, partition="order_month" if source.name == "orders" else None)
        checked.unpersist()
        self.describe("staging", source.name, f"{source.description} (contrôlé)", f"raw : {source.name}", source.owner,
                      "pseudonymisée" if source.name == "customers" else "interne")

    # ---------- curated et consumption ----------
    def build(self) -> None:
        load = {s.name: self.spark.read.format("delta").load(f"{LAKE}/staging/{s.name}") for s in SOURCES}
        for name, frame in load.items():
            frame.createOrReplaceTempView(name)
        paid = ", ".join(f"'{s}'" for s in PAID_STATUSES)
        self.publish("curated", "dim_products", """
            SELECT product_id, name, brand, category, subcategory, price_cents, status,
                   upper(get_json_object(attributes, '$.nutriscore_grade')) AS nutriscore FROM products""")
        self.publish("curated", "fact_sales", f"""
            SELECT o.id AS order_id, o.customer_id, o.created_at, to_date(from_utc_timestamp(o.created_at, 'Europe/Paris')) AS order_day,
                   o.order_month, o.status, i.product_id, i.product_name, p.category, p.brand,
                   i.quantity, i.unit_price_cents, cast(i.quantity AS bigint) * i.unit_price_cents AS revenue_cents
            FROM orders o JOIN order_items i ON i.order_id = o.id LEFT JOIN products p ON p.product_id = i.product_id
            WHERE o.status IN ({paid})""", partition="order_month")
        # Compactage + tri par produit : une recherche sur un produit ouvre beaucoup moins de fichiers.
        DeltaTable.forPath(self.spark, f"{LAKE}/curated/fact_sales").optimize().executeZOrderBy("product_id")
        self.publish("curated", "fact_stock", """
            SELECT s.product_id, s.warehouse_id, w.name AS warehouse, w.capacity_units, s.quantity, s.reserved_quantity,
                   s.quantity - s.reserved_quantity AS available, s.reorder_threshold
            FROM stock s JOIN warehouses w ON w.id = s.warehouse_id""")
        for name in CURATED:
            self.spark.read.format("delta").load(f"{LAKE}/curated/{name}").createOrReplaceTempView(name)
        self.publish("consumption", "daily_sales", f"""
            SELECT to_date(from_utc_timestamp(created_at, 'Europe/Paris')) AS day, count(*) AS orders,
                   count_if(status IN ({paid})) AS paid_orders, count_if(status = 'PAYMENT_FAILED') AS failed_orders,
                   sum(CASE WHEN status IN ({paid}) THEN total_cents ELSE 0 END) AS revenue_cents,
                   cast(avg(CASE WHEN status IN ({paid}) THEN total_cents END) AS bigint) AS average_basket_cents
            FROM orders GROUP BY 1 ORDER BY 1""")
        self.publish("consumption", "sales_by_category", """
            SELECT order_month, category, sum(quantity) AS units, sum(revenue_cents) AS revenue_cents, count(DISTINCT order_id) AS orders
            FROM fact_sales GROUP BY 1, 2""")
        self.publish("consumption", "top_products", """
            SELECT product_id, max(product_name) AS product_name, max(category) AS category, sum(quantity) AS units, sum(revenue_cents) AS revenue_cents
            FROM fact_sales WHERE order_day >= current_date() - INTERVAL 30 DAYS GROUP BY product_id ORDER BY units DESC LIMIT 100""")
        self.publish("consumption", "warehouse_fill", """
            SELECT warehouse_id, max(warehouse) AS warehouse, sum(quantity) AS stored_units, max(capacity_units) AS capacity_units,
                   round(100 * sum(quantity) / max(capacity_units), 1) AS fill_rate_pct FROM fact_stock GROUP BY warehouse_id""")

    def publish(self, zone: str, name: str, query: str, partition: str | None = None) -> None:
        self.save(self.spark.sql(query), zone, name, partition)
        description, origin = {**CURATED, **CONSUMPTION}[name]
        self.describe(zone, name, description, origin, "Équipe Données")
        print(f"{zone}/{name} : publié", flush=True)

    # ---------- écriture, catalogue et versions ----------
    def save(self, frame: DataFrame, zone: str, name: str, partition: str | None = None) -> None:
        writer = frame.coalesce(2).write.format("delta").mode("overwrite").option("overwriteSchema", "true")
        (writer.partitionBy(partition) if partition else writer).save(f"{LAKE}/{zone}/{name}")

    def describe(self, zone: str, name: str, description: str, origin: str, owner: str, sensitivity: str = "interne") -> None:
        path = f"{LAKE}/{zone}/{name}"
        frame = self.spark.read.format("delta").load(path)
        version = DeltaTable.forPath(self.spark, path).history(1).first()["version"]
        columns = json.dumps([{"name": f.name, "type": f.dataType.simpleString()} for f in frame.schema if not f.name.startswith("_")])
        self.db.execute(
            "INSERT INTO lake.datasets(name, zone, description, source, owner, sensitivity, path, columns, row_count, delta_version, updated_at) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s,now()) ON CONFLICT (name) DO UPDATE SET description=EXCLUDED.description, "
            "source=EXCLUDED.source, owner=EXCLUDED.owner, sensitivity=EXCLUDED.sensitivity, path=EXCLUDED.path, columns=EXCLUDED.columns, "
            "row_count=EXCLUDED.row_count, delta_version=EXCLUDED.delta_version, updated_at=now()",
            (f"{zone}.{name}", zone, description, origin, owner, sensitivity, path, columns, frame.count(), version))

    def describe_stream(self) -> None:
        if self.existing(f"{LAKE}/raw/events") is not None:
            self.describe("raw", "events", "Tous les événements Kafka, tels que reçus", "Kafka (6 topics), écrit en continu", "Équipe Données")

    def record_versions(self) -> None:
        """Time travel : chaque version garde ses propres chiffres, relus avec versionAsOf."""
        path = f"{LAKE}/consumption/daily_sales"
        known = {r[0] for r in self.db.execute("SELECT version FROM lake.versions WHERE dataset = 'consumption.daily_sales'").fetchall()}
        for entry in DeltaTable.forPath(self.spark, path).history(20).collect():
            if entry["version"] in known:
                continue
            old = self.spark.read.format("delta").option("versionAsOf", entry["version"]).load(path)
            rows, revenue = old.agg(F.count("*"), F.sum("revenue_cents")).first()
            self.db.execute("INSERT INTO lake.versions(dataset, version, committed_at, operation, row_count, revenue_cents) "
                            "VALUES ('consumption.daily_sales', %s, %s, %s, %s, %s)",
                            (entry["version"], entry["timestamp"].isoformat() + "+00", entry["operation"], rows, revenue))

    def run(self) -> None:
        for source in SOURCES:
            self.ingest(source)
        for source in SOURCES:
            self.validate(source)
        self.build()
        self.describe_stream()
        self.record_versions()
        self.db.execute("UPDATE lake.runs SET rows_read = %s, rows_rejected = %s WHERE run_id = %s",
                        (self.rows_read, self.rows_rejected, self.run_id))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", required=True)
    LakeRun(parser.parse_args().run_id).run()
