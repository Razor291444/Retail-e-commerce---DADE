CREATE SCHEMA IF NOT EXISTS analytics;

CREATE TABLE IF NOT EXISTS analytics.alert_events (
    event_id        UUID PRIMARY KEY,
    topic           TEXT NOT NULL,
    event_type      TEXT NOT NULL,
    source          TEXT NOT NULL,
    occurred_at     TIMESTAMPTZ NOT NULL,
    payload         JSONB NOT NULL,
    kafka_partition INTEGER NOT NULL,
    kafka_offset    BIGINT NOT NULL,
    ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (topic, kafka_partition, kafka_offset)
);

CREATE INDEX IF NOT EXISTS idx_alert_events_topic_type_time
    ON analytics.alert_events (topic, event_type, occurred_at DESC);

CREATE TABLE IF NOT EXISTS analytics.alerts (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dedupe_key  TEXT NOT NULL UNIQUE,
    alert_type  TEXT NOT NULL,
    severity    TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    title       TEXT NOT NULL,
    message     TEXT NOT NULL,
    source      TEXT NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    details     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_alerts_active_time
    ON analytics.alerts (occurred_at DESC) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS analytics.alert_quarantine (
    topic           TEXT NOT NULL,
    kafka_partition INTEGER NOT NULL,
    kafka_offset    BIGINT NOT NULL,
    reason          TEXT NOT NULL,
    raw_value       TEXT,
    received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (topic, kafka_partition, kafka_offset)
);

CREATE TABLE IF NOT EXISTS analytics.alert_stock_state (
    product_id   INTEGER NOT NULL,
    warehouse_id INTEGER NOT NULL,
    active       BOOLEAN NOT NULL DEFAULT false,
    generation   INTEGER NOT NULL DEFAULT 0,
    dedupe_key   TEXT,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (product_id, warehouse_id)
);

CREATE TABLE IF NOT EXISTS analytics.alert_cart_sessions (
    session_id          TEXT PRIMARY KEY,
    last_cart_at        TIMESTAMPTZ NOT NULL,
    source              TEXT NOT NULL,
    details             JSONB NOT NULL DEFAULT '{}'::jsonb,
    checkout_started_at TIMESTAMPTZ,
    abandonment_alerted BOOLEAN NOT NULL DEFAULT false,
    alert_dedupe_key    TEXT
);

CREATE TABLE IF NOT EXISTS orders.kafka_outbox (
    event_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    topic        TEXT NOT NULL,
    message_key  TEXT NOT NULL,
    event_type   TEXT NOT NULL,
    payload      JSONB NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_orders_kafka_outbox_pending
    ON orders.kafka_outbox (occurred_at, event_id) WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS payments.kafka_outbox (
    event_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    topic        TEXT NOT NULL,
    message_key  TEXT NOT NULL,
    event_type   TEXT NOT NULL,
    payload      JSONB NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_payments_kafka_outbox_pending
    ON payments.kafka_outbox (occurred_at, event_id) WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS inventory.kafka_outbox (
    event_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    topic        TEXT NOT NULL,
    message_key  TEXT NOT NULL,
    event_type   TEXT NOT NULL,
    payload      JSONB NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_inventory_kafka_outbox_pending
    ON inventory.kafka_outbox (occurred_at, event_id) WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS analytics.clickstream_outbox (
    event_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    topic        TEXT NOT NULL,
    message_key  TEXT NOT NULL,
    event_type   TEXT NOT NULL,
    payload      JSONB NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clickstream_kafka_outbox_pending
    ON analytics.clickstream_outbox (occurred_at, event_id) WHERE published_at IS NULL;