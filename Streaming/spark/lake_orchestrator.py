"""Lance le batch à intervalle régulier, ou tout de suite si l'administrateur le demande.

Spark n'occupe la mémoire que pendant le traitement : le processus démarre puis s'arrête.
"""
from __future__ import annotations

import os
import subprocess
import time
import uuid

import psycopg
from prometheus_client import Counter, Gauge, start_http_server

DB_URL = os.environ["LAKE_DATABASE_URL"]
INTERVAL = int(os.environ.get("BATCH_INTERVAL_SECONDS", "900"))
RUNS = Counter("remarket_datalake_runs_total", "Traitements batch terminés.", ("status",))
LAST_SUCCESS = Gauge("remarket_datalake_last_success_timestamp_seconds", "Date du dernier traitement réussi.")
DURATION = Gauge("remarket_datalake_run_duration_seconds", "Durée du dernier traitement.")
REJECTED = Gauge("remarket_datalake_rows_rejected", "Lignes mises en quarantaine au dernier traitement.")


def take_request() -> str | None:
    with psycopg.connect(DB_URL) as conn:
        row = conn.execute("UPDATE lake.run_requests SET taken_at = now() WHERE taken_at IS NULL RETURNING requested_by").fetchone()
    return row[0] if row else None


def run(trigger: str) -> None:
    run_id, started = str(uuid.uuid4()), time.time()
    with psycopg.connect(DB_URL) as conn:
        conn.execute("INSERT INTO lake.runs(run_id, trigger) VALUES (%s, %s)", (run_id, trigger))
    process = subprocess.run(
        ["/opt/spark/bin/spark-submit", "--master", "local[2]", "--driver-memory", os.environ.get("LAKE_DRIVER_MEMORY", "1g"),
         "/app/lake_job.py", "--run-id", run_id],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    succeeded = process.returncode == 0
    lines = process.stdout.splitlines()
    print("\n".join(lines if not succeeded else [line for line in lines if " : " in line and "WARN" not in line]), flush=True)
    error = None if succeeded else next((line for line in reversed(lines) if "Error" in line or "Exception" in line), "échec")[:500]
    with psycopg.connect(DB_URL) as conn:
        rejected = conn.execute("UPDATE lake.runs SET status = %s, finished_at = now(), error = %s WHERE run_id = %s RETURNING rows_rejected",
                                ("SUCCEEDED" if succeeded else "FAILED", error, run_id)).fetchone()[0]
    RUNS.labels("success" if succeeded else "failure").inc()
    DURATION.set(time.time() - started)
    if succeeded:
        LAST_SUCCESS.set_to_current_time()
        REJECTED.set(rejected)
    print(f"Traitement {run_id} : {'réussi' if succeeded else 'échoué'} en {time.time() - started:.0f} s", flush=True)


def main() -> None:
    start_http_server(int(os.environ.get("PROMETHEUS_PORT", "9101")))
    with psycopg.connect(DB_URL) as conn:      # un arrêt brutal laisse un traitement « en cours »
        conn.execute("UPDATE lake.runs SET status = 'FAILED', finished_at = now(), error = 'Arrêt du conteneur' WHERE status = 'RUNNING'")
    next_run = 0.0
    while True:
        try:
            requested = take_request()
            if requested or time.time() >= next_run:
                run("demande manuelle" if requested else "planifié")
                next_run = time.time() + INTERVAL
        except psycopg.Error as error:
            print(f"PostgreSQL indisponible : {error}", flush=True)
        time.sleep(3)


if __name__ == "__main__":
    main()
