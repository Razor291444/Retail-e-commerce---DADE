package com.market.catalog.event;

import com.market.catalog.entity.OutboxEventEntity;
import com.market.catalog.entity.ProductEntity;
import com.market.catalog.repository.OutboxRepository;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.bson.Document;
import org.bson.json.JsonMode;
import org.bson.json.JsonWriterSettings;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Écrit les événements du Catalogue dans l'outbox, au format de contracts/events/README.md. */
@Component
public class CatalogEventWriter {

    private static final JsonWriterSettings JSON =
            JsonWriterSettings.builder().outputMode(JsonMode.RELAXED).build();

    private final OutboxRepository outbox;
    private final String topic;

    public CatalogEventWriter(OutboxRepository outbox,
                              @Value("${catalog.outbox.topic:catalog-events}") String topic) {
        this.outbox = outbox;
        this.topic = topic;
    }

    public void productCreated(ProductEntity product) {
        Document payload = productPayload(product);
        if (product.getInitialStock() != null) {
            payload.append("initial_stock", new Document(product.getInitialStock()));
        }
        record("product_created", product.getProductId(), payload);
    }

    public void productDeleted(ProductEntity product) {
        record("product_deleted", product.getProductId(), new Document("product_id", product.getProductId()));
    }

    public void productUpdated(ProductEntity product) {
        record("product_updated", product.getProductId(), productPayload(product));
    }

    public void productPriceUpdated(ProductEntity product, int oldPriceCents) {
        Document payload = new Document("product_id", product.getProductId())
                .append("old_price_cents", oldPriceCents)
                .append("new_price_cents", product.getPriceCents())
                .append("currency", product.getCurrency());
        record("product_price_updated", product.getProductId(), payload);
    }

    private Document productPayload(ProductEntity p) {
        return new Document("product_id", p.getProductId())
                .append("barcode", p.getBarcode())
                .append("name", p.getName())
                .append("brand", p.getBrand())
                .append("category", p.getCategory())
                .append("subcategory", p.getSubcategory())
                .append("price_cents", p.getPriceCents())
                .append("currency", p.getCurrency())
                .append("status", p.getStatus());
    }

    private void record(String eventType, int productId, Document payload) {
        String eventId = UUID.randomUUID().toString();
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);

        // Enveloppe commune du contrat
        Document envelope = new Document("event_id", eventId)
                .append("event_type", eventType)
                .append("event_version", 1)
                .append("occurred_at", now.toString())
                .append("source", "catalog-service")
                .append("correlation_id", "product-" + productId)
                .append("payload", payload);

        OutboxEventEntity event = new OutboxEventEntity();
        event.setEventId(eventId);
        event.setTopic(topic);
        event.setPartitionKey(String.valueOf(productId));   // clé = product_id
        event.setEventType(eventType);
        event.setPayload(envelope.toJson(JSON));
        event.setCreatedAt(now);
        outbox.save(event);
    }
}
