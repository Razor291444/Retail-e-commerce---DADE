package com.market.catalog.dto;

/** Stock de départ, transmis au service Stock par Kafka. */
public record InitialStockInput(Integer quantity, Integer warehouseId, Integer reorderThreshold) {
}
