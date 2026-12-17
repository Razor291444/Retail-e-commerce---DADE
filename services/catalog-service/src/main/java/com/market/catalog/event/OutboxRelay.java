package com.market.catalog.event;

import com.market.catalog.entity.OutboxEventEntity;
import com.market.catalog.repository.OutboxRepository;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Envoie dans Kafka les événements de l'outbox pas encore publiés. */
@Component
@ConditionalOnProperty(name = "catalog.outbox.relay-enabled", havingValue = "true", matchIfMissing = true)
public class OutboxRelay {

    private static final Logger log = LoggerFactory.getLogger(OutboxRelay.class);

    private final OutboxRepository outbox;
    private final KafkaTemplate<String, String> kafka;

    public OutboxRelay(OutboxRepository outbox, KafkaTemplate<String, String> kafka) {
        this.outbox = outbox;
        this.kafka = kafka;
    }

    @Scheduled(fixedDelayString = "${catalog.outbox.poll-interval-ms:1000}")
    public void publishPending() {
        for (OutboxEventEntity event : outbox.findTop50ByPublishedAtIsNullOrderByCreatedAtAsc()) {
            try {
                // On attend la confirmation de Kafka (acks=all) avant de marquer l'événement comme publié
                kafka.send(event.getTopic(), event.getPartitionKey(), event.getPayload())
                        .get(10, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            } catch (Exception e) {
                // Kafka indisponible : on s'arrête là pour garder l'ordre, on réessaiera au prochain passage
                log.warn("Kafka indisponible, événement {} renvoyé plus tard : {}", event.getEventId(), e.getMessage());
                return;
            }
            event.setPublishedAt(Instant.now());
            outbox.save(event);
        }
    }
}