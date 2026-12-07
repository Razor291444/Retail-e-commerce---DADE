package com.market.catalog.dto;

import java.util.List;

public record ProductPageDto(List<ProductDto> items, int totalCount) {
}