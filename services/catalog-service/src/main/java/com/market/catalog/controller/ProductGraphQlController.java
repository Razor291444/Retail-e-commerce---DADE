package com.market.catalog.controller;

import com.market.catalog.dto.CreateProductInput;
import com.market.catalog.dto.ProductDto;
import com.market.catalog.dto.ProductFilterInput;
import com.market.catalog.dto.ProductPageDto;
import com.market.catalog.dto.UpdateProductInput;
import com.market.catalog.service.ProductService;
import java.util.List;
import org.springframework.graphql.data.method.annotation.Argument;
import org.springframework.graphql.data.method.annotation.MutationMapping;
import org.springframework.graphql.data.method.annotation.QueryMapping;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Controller;

/** Pas de logique ici : on vérifie le rôle, on délègue au service, on renvoie. */
@Controller
public class ProductGraphQlController {

    private static final String CAN_WRITE = "hasAnyRole('ADMIN', 'CATALOG_MANAGER')";

    private final ProductService service;

    public ProductGraphQlController(ProductService service) {
        this.service = service;
    }

    @QueryMapping
    public ProductDto product(@Argument int productId) {
        return service.findByProductId(productId).orElse(null);
    }

    @QueryMapping
    public ProductPageDto products(@Argument ProductFilterInput filter, @Argument int limit, @Argument int offset) {
        return service.search(filter, limit, offset);
    }

    @QueryMapping
    public List<String> categories() {
        return service.categories();
    }

    @MutationMapping
    @PreAuthorize(CAN_WRITE)
    public ProductDto createProduct(@Argument CreateProductInput input) {
        return service.create(input);
    }

    @MutationMapping
    @PreAuthorize(CAN_WRITE)
    public ProductDto updateProduct(@Argument int productId, @Argument UpdateProductInput input) {
        return service.update(productId, input);
    }

    @MutationMapping
    @PreAuthorize(CAN_WRITE)
    public ProductDto archiveProduct(@Argument int productId) {
        return service.archive(productId);
    }

    @MutationMapping
    @PreAuthorize(CAN_WRITE)
    public ProductDto restoreProduct(@Argument int productId) {
        return service.restore(productId);
    }

    @MutationMapping
    @PreAuthorize(CAN_WRITE)
    public boolean deleteProduct(@Argument int productId) {
        return service.delete(productId);
    }
}
