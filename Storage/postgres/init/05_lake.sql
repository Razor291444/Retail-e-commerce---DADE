-- =========================================================
-- SCHÉMA LAKE : catalogue de données, qualité et exécutions du Data Lake
-- Les données elles-mêmes sont en Delta Lake dans RustFS (S3).
-- =========================================================
SET client_min_messages = warning;

CREATE TABLE IF NOT EXISTS lake.runs (
    run_id        UUID        PRIMARY KEY,
    trigger       TEXT        NOT NULL,
    started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at   TIMESTAMPTZ,
    status        TEXT        NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','SUCCEEDED','FAILED')),
    rows_read     BIGINT      NOT NULL DEFAULT 0,
    rows_rejected BIGINT      NOT NULL DEFAULT 0,
    error         TEXT
);
CREATE TABLE IF NOT EXISTS lake.run_requests (
    id            BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    requested_by  TEXT        NOT NULL,
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    taken_at      TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS lake.datasets (
    name            TEXT        PRIMARY KEY,
    zone            TEXT        NOT NULL CHECK (zone IN ('raw','staging','curated','consumption','quarantine')),
    description     TEXT        NOT NULL,
    source          TEXT        NOT NULL,
    owner           TEXT        NOT NULL,
    sensitivity     TEXT        NOT NULL,
    path            TEXT        NOT NULL,
    columns         JSONB       NOT NULL,
    row_count       BIGINT      NOT NULL,
    delta_version   BIGINT      NOT NULL,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS lake.quality_results (
    run_id        UUID        NOT NULL REFERENCES lake.runs(run_id) ON DELETE CASCADE,
    dataset       TEXT        NOT NULL,
    rule          TEXT        NOT NULL,
    rows_checked  BIGINT      NOT NULL,
    rows_failed   BIGINT      NOT NULL,
    status        TEXT        NOT NULL CHECK (status IN ('PASSED','FAILED')),
    PRIMARY KEY (run_id, dataset, rule)
);
-- Historique des versions Delta (time travel).
CREATE TABLE IF NOT EXISTS lake.versions (
    dataset        TEXT        NOT NULL,
    version        BIGINT      NOT NULL,
    committed_at   TIMESTAMPTZ NOT NULL,
    operation      TEXT        NOT NULL,
    row_count      BIGINT,
    revenue_cents  BIGINT,
    PRIMARY KEY (dataset, version)
);
