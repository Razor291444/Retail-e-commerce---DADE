"""Job Spark Structured Streaming : ventes par minute (issue #13).

Lit orders-events, valide chaque événement (contracts/events/README.md),
met les invalides en quarantaine, retire les doublons (event_id),
applique un watermark de 2 minutes et agrège par fenêtre d'1 minute.
Sorties PostgreSQL : analytics.sales_per_minute et analytics.quarantine_events.
"""
import os
from datetime import timezone

import psycopg
from pyspark.sql import SparkSession
from pyspark.sql import functions as F
from pyspark.sql.types import IntegerType, LongType, StringType, StructField, StructType

KAFKA = os.environ.get("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092")
DB_URL = os.environ["ANALYTICS_DATABASE_URL"]
CHECKPOINTS = os.environ.get("CHECKPOINT_DIR", "/checkpoints")
TOPIC = "orders-events"
WATERMARK = "2 minutes"   # règle du contrat : au-delà, l'événement n'est pas compté
WINDOW = "1 minute"

# Enveloppe du contrat. Le payload est lu comme du texte puis analysé à part,
# pour savoir précisément ce qui est invalide.
ENVELOPE = StructType([
    StructField("event_id", StringType()),
    StructField("event_type", StringType()),
    StructField("event_version", IntegerType()),
    StructField("occurred_at", StringType()),
    StructField("source", StringType()),
    StructField("payload", StringType()),
])
ORDER_PAYLOAD = StructType([
    StructField("order_id", LongType()),
    StructField("total_cents", LongType()),
    StructField("currency", StringType()),
])

DDL = """
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE TABLE IF NOT EXISTS analytics.sales_per_minute (
    window_start     timestamptz PRIMARY KEY,
    window_end       timestamptz NOT NULL,
    orders_created   integer     NOT NULL,
    orders_confirmed integer     NOT NULL,
    orders_failed    integer     NOT NULL,
    revenue_cents    bigint      NOT NULL,
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS analytics.quarantine_events (
    topic           text        NOT NULL,
    kafka_partition integer     NOT NULL,
    kafka_offset    bigint      NOT NULL,
    reason          text        NOT NULL,
    raw_value       text,
    received_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (topic, kafka_partition, kafka_offset)
);
"""

# On REMPLACE la ligne de la minute par son total à jour (idempotent => exactly-once).
UPSERT_SALES = """
INSERT INTO analytics.sales_per_minute
    (window_start, window_end, orders_created, orders_confirmed, orders_failed, revenue_cents, updated_at)
VALUES (%s, %s, %s, %s, %s, %s, now())
ON CONFLICT (window_start) DO UPDATE SET
    orders_created   = EXCLUDED.orders_created,
    orders_confirmed = EXCLUDED.orders_confirmed,
    orders_failed    = EXCLUDED.orders_failed,
    revenue_cents    = EXCLUDED.revenue_cents,
    updated_at       = now()
"""
# Un message Kafka est identifié par (topic, partition, offset) : rejoué, il n'est pas inséré deux fois.
INSERT_QUARANTINE = """
INSERT INTO analytics.quarantine_events (topic, kafka_partition, kafka_offset, reason, raw_value)
VALUES (%s, %s, %s, %s, %s)
ON CONFLICT DO NOTHING
"""


def utc(dt):
    return dt.replace(tzinfo=timezone.utc)


def write_sales(batch, batch_id):
    rows = batch.collect()
    if not rows:
        return
    with psycopg.connect(DB_URL) as conn:
        conn.cursor().executemany(UPSERT_SALES, [
            (utc(r.window_start), utc(r.window_end), r.orders_created,
             r.orders_confirmed, r.orders_failed, r.revenue_cents) for r in rows])
    print(f"[ventes] lot {batch_id} : {len(rows)} minute(s) mise(s) à jour", flush=True)


def write_quarantine(batch, batch_id):
    rows = batch.collect()
    if not rows:
        return
    with psycopg.connect(DB_URL) as conn:
        conn.cursor().executemany(INSERT_QUARANTINE, [
            (r.topic, r.partition, r.offset, r.reason, r.json) for r in rows])
    print(f"[quarantaine] lot {batch_id} : {len(rows)} événement(s) rejeté(s)", flush=True)


def log_progress(spark):
    """Mesure du lag : combien de messages Spark a encore à lire, et combien ont été ignorés car trop tardifs."""
    for q in spark.streams.active:
        p = q.lastProgress
        if not p:
            continue
        lag = (p["sources"][0].get("metrics") or {}).get("maxOffsetsBehindLatest")
        dropped = sum(op.get("numRowsDroppedByWatermark", 0)
                      for prog in q.recentProgress for op in prog.get("stateOperators", []))
        watermark = p.get("eventTime", {}).get("watermark")
        print(f"[suivi] {q.name} : lag={lag} message(s), ignorés car en retard (lots récents)={dropped}, watermark={watermark}",
              flush=True)


def main():
    spark = (SparkSession.builder.appName("market-sales-stream")
             .config("spark.sql.session.timeZone", "UTC")
             .config("spark.sql.shuffle.partitions", "3")   # 3 au lieu de 200 : on a 3 partitions Kafka
             .getOrCreate())
    spark.sparkContext.setLogLevel("WARN")

    with psycopg.connect(DB_URL) as conn:
        conn.execute(DDL)

    raw = (spark.readStream.format("kafka")
           .option("kafka.bootstrap.servers", KAFKA)
           .option("subscribe", TOPIC)
           .option("startingOffsets", "earliest")   # 1er démarrage ; ensuite c'est le checkpoint qui décide
           .option("failOnDataLoss", "false")
           .option("maxOffsetsPerTrigger", "100")   # au plus 100 messages par lot : Spark n'est jamais submergé
           .load())
    

    parsed = (raw
              .select("topic", "partition", "offset", F.col("value").cast("string").alias("json"))
              .withColumn("e", F.from_json("json", ENVELOPE))
              .withColumn("occurred_ts", F.to_timestamp("e.occurred_at"))
              .withColumn("p", F.from_json("e.payload", ORDER_PAYLOAD)))

    # 1) Validation du schéma : la première règle non respectée donne la raison du rejet.
    needs_amount = F.col("e.event_type").isin("order_created", "order_confirmed")
    reason = (F.when(~F.col("json").rlike(r"^\s*\{"), "JSON illisible")
              .when(F.col("e.event_id").isNull(), "event_id manquant")
              .when(F.col("e.event_type").isNull(), "event_type manquant")
              .when(~F.coalesce(F.col("e.event_version") == 1, F.lit(False)), "event_version absente ou non supportée")
              .when(F.col("occurred_ts").isNull(), "occurred_at invalide")
              .when(needs_amount & F.col("p.total_cents").isNull(), "total_cents manquant ou invalide"))
    checked = parsed.withColumn("reason", reason)

    quarantine = (checked.filter(F.col("reason").isNotNull())
                  .select("topic", "partition", "offset", "reason", "json"))

    # 2) Doublons + 3) retard + 4) fenêtres
    is_type = lambda t: F.col("event_type") == t
    sales = (checked.filter(F.col("reason").isNull())
             .select(F.col("e.event_id").alias("event_id"),
                     F.col("e.event_type").alias("event_type"),
                     F.col("occurred_ts").alias("occurred_at"),
                     F.col("p.total_cents").alias("total_cents"))
             .withWatermark("occurred_at", WATERMARK)
             .dropDuplicates(["event_id", "occurred_at"])
             .groupBy(F.window("occurred_at", WINDOW))
             .agg(F.sum(F.when(is_type("order_created"), 1).otherwise(0)).alias("orders_created"),
                  F.sum(F.when(is_type("order_confirmed"), 1).otherwise(0)).alias("orders_confirmed"),
                  F.sum(F.when(is_type("order_failed"), 1).otherwise(0)).alias("orders_failed"),
                  F.sum(F.when(is_type("order_confirmed"), F.col("total_cents")).otherwise(0)).alias("revenue_cents"))
             .select(F.col("window.start").alias("window_start"), F.col("window.end").alias("window_end"),
                     "orders_created", "orders_confirmed", "orders_failed", "revenue_cents"))

    (sales.writeStream.queryName("ventes_par_minute").outputMode("update")
     .foreachBatch(write_sales)
     .option("checkpointLocation", f"{CHECKPOINTS}/sales")
     .trigger(processingTime="10 seconds").start())

    (quarantine.writeStream.queryName("quarantaine").outputMode("append")
     .foreachBatch(write_quarantine)
     .option("checkpointLocation", f"{CHECKPOINTS}/quarantine")
     .trigger(processingTime="10 seconds").start())

    while not spark.streams.awaitAnyTermination(10):
        log_progress(spark)


if __name__ == "__main__":
    main()