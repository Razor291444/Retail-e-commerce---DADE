package com.market.catalog.dto;

import java.util.Map;

/** L'input "CreateProductInput" du contrat. */
public record CreateProductInput(
        String barcode,
        String name,
        String brand,
        String category,
        String subcategory,
        Integer priceCents,
        String imageUrl,
        Map<String, Object> attributes,
        InitialStockInput initialStock) {
}
