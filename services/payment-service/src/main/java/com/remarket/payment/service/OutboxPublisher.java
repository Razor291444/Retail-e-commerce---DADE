package com.remarket.payment.service;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class OutboxPublisher {
    private final JdbcTemplate jdbc;
    private final KafkaTemplate<String, String> kafka;
    private final TransactionTemplate transactions;
    private final String topic;

    public OutboxPublisher(
            JdbcTemplate jdbc,
            KafkaTemplate<String, String> kafka,
            TransactionTemplate transactions,
            @Value("${outbox.topic:payments-events}") String topic) {
        this.jdbc = jdbc;
        this.kafka = kafka;
        this.transactions = transactions;
        this.topic = topic;
    }

    @Scheduled(fixedDelayString = "${outbox.poll-interval-ms:1000}")
    public void publishPending() {
        transactions.executeWithoutResult(status -> {
            List<OutboxEvent> events = jdbc.query(
                    "SELECT id, COALESCE(aggregate_id, id::text) AS message_key, payload::text AS payload FROM payments.outbox "
                            + "WHERE published_at IS NULL ORDER BY created_at "
                            + "LIMIT 50 FOR UPDATE SKIP LOCKED",
                    (result, row) -> new OutboxEvent(
                            result.getObject("id", UUID.class), result.getString("message_key"),
                            result.getString("payload")));
            for (OutboxEvent event : events) {
                try {
                    kafka.send(topic, event.messageKey(), event.payload())
                            .get(10, TimeUnit.SECONDS);
                } catch (Exception exception) {
                    throw new IllegalStateException("Unable to publish payment outbox event", exception);
                }
                jdbc.update("UPDATE payments.outbox SET published_at = now() WHERE id = ?", event.id());
            }
        });
    }

    private record OutboxEvent(UUID id, String messageKey, String payload) {
    }
}
