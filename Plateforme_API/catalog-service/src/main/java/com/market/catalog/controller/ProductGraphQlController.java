package com.market.catalog.controller;

import com.market.catalog.dto.ProductDto;
import com.market.catalog.dto.ProductFilterInput;
import com.market.catalog.dto.ProductPageDto;
import com.market.catalog.service.ProductService;
import org.springframework.graphql.data.method.annotation.Argument;
import org.springframework.graphql.data.method.annotation.QueryMapping;
import org.springframework.stereotype.Controller;
import com.market.catalog.dto.CreateProductInput;
import org.springframework.graphql.data.method.annotation.MutationMapping;
import com.market.catalog.dto.UpdateProductInput;

/** Pas de logique ici : on reçoit, on délègue au service, on renvoie. */
@Controller
public class ProductGraphQlController {

    private final ProductService service;

    public ProductGraphQlController(ProductService service) {
        this.service = service;
    }

    /** Relié au champ "product" du type Query (même nom de méthode). */
    @QueryMapping
    public ProductDto product(@Argument int productId) {
        return service.findByProductId(productId).orElse(null);
    }

    /** Relié au champ "products" ; limit et offset ont leurs valeurs par défaut dans le contrat. */
    @QueryMapping
    public ProductPageDto products(@Argument ProductFilterInput filter,
                                   @Argument int limit,
                                   @Argument int offset) {
        return service.search(filter, limit, offset);
    }

        /** Relié au champ "createProduct" du type Mutation. */
    @MutationMapping
    public ProductDto createProduct(@Argument CreateProductInput input) {
        return service.create(input);
    }

        @MutationMapping
    public ProductDto updateProduct(@Argument int productId, @Argument UpdateProductInput input) {
        return service.update(productId, input);
    }

    @MutationMapping
    public ProductDto archiveProduct(@Argument int productId) {
        return service.archive(productId);
    }

    @MutationMapping
    public boolean deleteProduct(@Argument int productId) {
        return service.delete(productId);
    }
}