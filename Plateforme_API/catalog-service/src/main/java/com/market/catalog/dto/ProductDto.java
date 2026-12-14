package com.market.catalog.dto;

import java.time.OffsetDateTime;
import java.util.Map;

/** Le type "Product" du contrat. Les noms de champs doivent être identiques au schéma. */
public record ProductDto(
        Integer productId,
        String barcode,
        String name,
        String brand,
        String category,
        String subcategory,
        Integer priceCents,
        String currency,
        ProductStatus status,
        String imageUrl,
        Map<String, Object> attributes,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt) {
}