"""Relit une ancienne version d'un jeu de données.

docker compose exec lakehouse /opt/spark/bin/spark-submit --master "local[1]" --driver-memory 512m /app/time_travel.py consumption/daily_sales 0
"""
import sys

from delta.tables import DeltaTable

from common_spark import LAKE, build_session

dataset, version = sys.argv[1], int(sys.argv[2])
spark = build_session("market-time-travel")
path = f"{LAKE}/{dataset}"
DeltaTable.forPath(spark, path).history().select("version", "timestamp", "operation").show(20, False)
print(f"Version {version} de {dataset} :")
spark.read.format("delta").option("versionAsOf", version).load(path).show(20, False)
