-- =========================================================
-- SCHÉMA ANALYTICS : écrit par Spark Streaming, lu par l'API Dashboard
-- =========================================================
SET client_min_messages = warning;

CREATE TABLE IF NOT EXISTS analytics.sales_per_minute (
    window_start      TIMESTAMPTZ PRIMARY KEY,
    window_end        TIMESTAMPTZ NOT NULL,
    orders_created    INTEGER     NOT NULL,
    orders_confirmed  INTEGER     NOT NULL,
    orders_failed     INTEGER     NOT NULL,
    revenue_cents     BIGINT      NOT NULL,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS analytics.product_sales_per_hour (
    window_start   TIMESTAMPTZ NOT NULL,
    product_id     INTEGER     NOT NULL,
    units_sold     BIGINT      NOT NULL,
    revenue_cents  BIGINT      NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (product_id, window_start)
);
CREATE TABLE IF NOT EXISTS analytics.quarantine_events (
    topic            TEXT        NOT NULL,
    kafka_partition  INTEGER     NOT NULL,
    kafka_offset     BIGINT      NOT NULL,
    reason           TEXT        NOT NULL,
    raw_value        TEXT,
    received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (topic, kafka_partition, kafka_offset)
);
CREATE TABLE IF NOT EXISTS analytics.alert_events (
    event_id         UUID        PRIMARY KEY,
    topic            TEXT        NOT NULL,
    event_type       TEXT        NOT NULL,
    occurred_at      TIMESTAMPTZ NOT NULL,
    ingested_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_alert_events_type_time ON analytics.alert_events (event_type, occurred_at DESC);
CREATE TABLE IF NOT EXISTS analytics.alerts (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    dedupe_key   TEXT        NOT NULL UNIQUE,
    alert_type   TEXT        NOT NULL,
    severity     TEXT        NOT NULL CHECK (severity IN ('info','warning','critical')),
    title        TEXT        NOT NULL,
    message      TEXT        NOT NULL,
    source       TEXT        NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL,
    details      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_alerts_active ON analytics.alerts (occurred_at DESC) WHERE resolved_at IS NULL;
-- État des alertes qui s'ouvrent puis se ferment (stock, entrepôt).
CREATE TABLE IF NOT EXISTS analytics.alert_state (
    entity_key  TEXT        PRIMARY KEY,
    active      BOOLEAN     NOT NULL DEFAULT false,
    generation  INTEGER     NOT NULL DEFAULT 0,
    updated_at  TIMESTAMPTZ NOT NULL
);
-- Dernier remplissage connu de l'entrepôt : l'alerte est recalculée dès que le seuil change.
ALTER TABLE analytics.alert_state ADD COLUMN IF NOT EXISTS payload JSONB;
UPDATE analytics.alert_state s SET payload = jsonb_build_object('warehouse_id', v.warehouse_id, 'name', v.name, 'fill_rate_pct', v.fill_rate_pct)
FROM inventory.v_warehouse_fill v WHERE s.payload IS NULL AND s.entity_key = 'warehouse_saturation:' || v.warehouse_id;
CREATE TABLE IF NOT EXISTS analytics.alert_cart_sessions (
    session_id           TEXT        PRIMARY KEY,
    last_cart_at         TIMESTAMPTZ NOT NULL,
    source               TEXT        NOT NULL,
    checkout_started_at  TIMESTAMPTZ,
    abandonment_alerted  BOOLEAN     NOT NULL DEFAULT false,
    alert_dedupe_key     TEXT
);
ALTER TABLE analytics.alert_cart_sessions ADD COLUMN IF NOT EXISTS user_id TEXT;
-- Seuils des alertes : Spark les relit à chaque lot, l'administrateur les change depuis le site.
CREATE TABLE IF NOT EXISTS analytics.alert_settings (
    key         TEXT        PRIMARY KEY,
    value       INTEGER     NOT NULL CHECK (value > 0),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_user ON analytics.alerts ((details->>'user_id'), occurred_at DESC) WHERE details ? 'user_id';
CREATE TABLE IF NOT EXISTS analytics.clickstream_outbox (
    event_id        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    topic           TEXT        NOT NULL,
    message_key     TEXT        NOT NULL,
    event_type      TEXT        NOT NULL,
    correlation_id  TEXT,
    payload         JSONB       NOT NULL,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clickstream_outbox_pending
    ON analytics.clickstream_outbox (occurred_at, event_id) WHERE published_at IS NULL;
