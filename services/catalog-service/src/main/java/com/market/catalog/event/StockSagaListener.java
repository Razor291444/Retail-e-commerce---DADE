package com.market.catalog.event;

import com.market.catalog.service.ProductService;
import java.util.ArrayList;
import java.util.List;
import org.bson.Document;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Saga « création de produit », en chorégraphie : le Catalogue et le Stock ne s'appellent pas,
 * chacun réagit aux événements de l'autre. Toutes les réactions sont rejouables sans risque.
 */
@Component
@ConditionalOnProperty(name = "catalog.stock-saga.enabled", havingValue = "true", matchIfMissing = true)
public class StockSagaListener {

    private static final Logger log = LoggerFactory.getLogger(StockSagaListener.class);

    private final ProductService products;

    public StockSagaListener(ProductService products) {
        this.products = products;
    }

    @KafkaListener(topics = {"inventory-events", "orders-events"}, groupId = "catalog-service")
    public void onEvent(String json) {
        Document event;
        try {
            event = Document.parse(json);
        } catch (RuntimeException e) {
            log.warn("Événement illisible ignoré : {}", e.getMessage());
            return;
        }
        Document payload = event.get("payload", Document.class);
        String type = event.getString("event_type");
        if (payload == null || type == null) {
            return;
        }
        switch (type) {
            case "stock_initialized" -> products.activate(payload.getInteger("product_id"));
            case "stock_initialization_failed" ->
                    products.cancelCreation(payload.getInteger("product_id"), payload.getString("reason"));
            case "order_created" -> {
                List<Integer> ids = new ArrayList<>();
                payload.getList("items", Document.class, List.of()).forEach(item -> ids.add(item.getInteger("product_id")));
                products.markOrdered(ids);
            }
            default -> { /* les autres événements ne concernent pas le Catalogue */ }
        }
    }

    /** Reprise : si un événement s'est perdu dans un arrêt brutal, on redemande la ligne de stock. */
    @Scheduled(fixedDelay = 30_000)
    public void retryPending() {
        products.retryPendingCreations();
    }
}
