package com.market.catalog.entity;

import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;
import org.springframework.data.mongodb.core.mapping.Field;

/** Un événement en attente d'envoi dans Kafka (pattern outbox). */
@Document("outbox")
public class OutboxEventEntity {

    @Id
    private String eventId;            // = event_id de l'enveloppe
    private String topic;
    @Field("partition_key")
    private String partitionKey;       // = product_id (clé Kafka)
    @Field("event_type")
    private String eventType;
    private String payload;            // enveloppe JSON complète, prête à envoyer
    @Field("created_at")
    private Instant createdAt;
    @Field("published_at")
    private Instant publishedAt;       // null tant que pas envoyé

    public String getEventId() { return eventId; }
    public void setEventId(String eventId) { this.eventId = eventId; }
    public String getTopic() { return topic; }
    public void setTopic(String topic) { this.topic = topic; }
    public String getPartitionKey() { return partitionKey; }
    public void setPartitionKey(String partitionKey) { this.partitionKey = partitionKey; }
    public String getEventType() { return eventType; }
    public void setEventType(String eventType) { this.eventType = eventType; }
    public String getPayload() { return payload; }
    public void setPayload(String payload) { this.payload = payload; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getPublishedAt() { return publishedAt; }
    public void setPublishedAt(Instant publishedAt) { this.publishedAt = publishedAt; }
}