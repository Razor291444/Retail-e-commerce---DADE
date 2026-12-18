"""Réserve de connexions PostgreSQL : bornée, pour qu'un service ne puisse pas saturer la base."""
from __future__ import annotations

import os

from psycopg_pool import ConnectionPool

DATABASE_URL = os.getenv("DATABASE_URL", "")
pool = ConnectionPool(
    DATABASE_URL or "postgresql://invalid",
    min_size=1,
    max_size=int(os.getenv("DB_POOL_SIZE", "10")),
    timeout=5,
    open=False,
    check=ConnectionPool.check_connection,
    kwargs={"options": "-c statement_timeout=5000 -c timezone=UTC"},
)
