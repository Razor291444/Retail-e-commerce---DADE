package com.market.catalog.dto;

/** L'input "ProductFilter" du contrat. */
public record ProductFilterInput(String search, String category, ProductStatus status) {
}
