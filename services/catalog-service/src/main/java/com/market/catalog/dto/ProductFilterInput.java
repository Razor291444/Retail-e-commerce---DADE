package com.market.catalog.dto;

import java.util.List;

/** L'input "ProductFilter" du contrat. */
public record ProductFilterInput(String search, String category, ProductStatus status, List<Integer> productIds) {
}
