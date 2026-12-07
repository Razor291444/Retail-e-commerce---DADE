package com.market.catalog.mapper;

import com.market.catalog.dto.ProductDto;
import com.market.catalog.dto.ProductStatus;
import com.market.catalog.entity.ProductEntity;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.springframework.stereotype.Component;

@Component
public class ProductMapper {

    public ProductDto toDto(ProductEntity e) {
        return new ProductDto(
                e.getProductId(),
                e.getBarcode(),
                e.getName(),
                e.getBrand(),
                e.getCategory(),
                e.getSubcategory(),
                e.getPriceCents(),
                e.getCurrency(),
                toStatus(e.getStatus()),
                e.getImageUrl(),
                e.getAttributes(),
                toDateTime(e.getCreatedAt()),
                toDateTime(e.getUpdatedAt()));
    }

    /** "active" (MongoDB) -> ACTIVE (GraphQL) */
    public static ProductStatus toStatus(String value) {
        return value == null ? null : ProductStatus.valueOf(value.toUpperCase());
    }

    /** ACTIVE (GraphQL) -> "active" (MongoDB) */
    public static String toDbStatus(ProductStatus status) {
        return status.name().toLowerCase();
    }

    private static OffsetDateTime toDateTime(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }
}