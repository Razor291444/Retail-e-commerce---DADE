package com.market.catalog.dto;

import java.util.Map;

/** L'input "UpdateProductInput" du contrat : un champ absent (null) = inchangé. */
public record UpdateProductInput(
        String name,
        String brand,
        String category,
        String subcategory,
        Integer priceCents,
        String imageUrl,
        Map<String, Object> attributes) {
}