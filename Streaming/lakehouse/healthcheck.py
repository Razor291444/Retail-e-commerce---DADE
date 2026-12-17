import os

import psycopg

with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=3) as connection:
    ready = connection.execute(
        """
        SELECT to_regclass('orders.lake_outbox') IS NOT NULL
           AND to_regclass('lake_catalog.datasets') IS NOT NULL
        """
    ).fetchone()[0]
    if not ready:
        raise SystemExit("Data lake database initialization is incomplete")
