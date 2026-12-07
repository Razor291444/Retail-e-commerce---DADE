package com.market.catalog.service;

import com.market.catalog.dto.CreateProductInput;
import com.market.catalog.dto.ProductDto;
import com.market.catalog.dto.ProductFilterInput;
import com.market.catalog.dto.ProductPageDto;
import com.market.catalog.dto.ProductStatus;
import com.market.catalog.entity.ProductEntity;
import com.market.catalog.mapper.ProductMapper;
import com.market.catalog.repository.ProductIdGenerator;
import com.market.catalog.repository.ProductRepository;
import com.market.catalog.repository.ProductSearchRepository;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Optional;
import org.springframework.stereotype.Service;

@Service
public class ProductService {

    private static final int MAX_LIMIT = 100;

    private final ProductRepository repository;
    private final ProductSearchRepository searchRepository;
    private final ProductIdGenerator idGenerator;
    private final ProductValidator validator;
    private final ProductMapper mapper;

    public ProductService(ProductRepository repository,
                          ProductSearchRepository searchRepository,
                          ProductIdGenerator idGenerator,
                          ProductValidator validator,
                          ProductMapper mapper) {
        this.repository = repository;
        this.searchRepository = searchRepository;
        this.idGenerator = idGenerator;
        this.validator = validator;
        this.mapper = mapper;
    }

    // ---------- Lecture ----------

    public Optional<ProductDto> findByProductId(int productId) {
        return repository.findByProductId(productId).map(mapper::toDto);
    }

    public ProductPageDto search(ProductFilterInput filter, int limit, int offset) {
        int safeLimit = Math.max(1, Math.min(limit, MAX_LIMIT));
        int safeOffset = Math.max(0, offset);

        String text = filter == null ? null : filter.search();
        String category = filter == null ? null : filter.category();
        ProductStatus status = (filter == null || filter.status() == null)
                ? ProductStatus.ACTIVE
                : filter.status();
        String dbStatus = ProductMapper.toDbStatus(status);

        var items = searchRepository.search(text, category, dbStatus, safeLimit, safeOffset)
                .stream().map(mapper::toDto).toList();
        int total = (int) searchRepository.count(text, category, dbStatus);
        return new ProductPageDto(items, total);
    }

    // ---------- Création ----------

    public ProductDto create(CreateProductInput input) {
        // 1. Vérifier AVANT de consommer un numéro de produit
        validator.requireBarcode(input.barcode());
        validator.requireName(input.name());
        validator.requireCategory(input.category());
        validator.requirePrice(input.priceCents());

        // 2. Construire le document
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS); // MongoDB stocke à la milliseconde
        ProductEntity product = new ProductEntity();
        product.setProductId(idGenerator.next());
        product.setBarcode(input.barcode());
        product.setName(input.name().trim());
        product.setBrand(input.brand());
        product.setCategory(input.category());
        product.setSubcategory(input.subcategory());
        product.setPriceCents(input.priceCents());
        product.setCurrency("EUR");
        product.setStatus(ProductMapper.toDbStatus(ProductStatus.ACTIVE));
        product.setImageUrl(input.imageUrl());
        product.setAttributes(input.attributes() == null ? new HashMap<>() : input.attributes());
        product.setCreatedAt(now);
        product.setUpdatedAt(now);

        // 3. Enregistrer (un code-barres en double -> DuplicateKeyException -> CONFLICT)
        ProductEntity saved = repository.save(product);

        // Étape 6 : publier l'événement product_created dans Kafka
        return mapper.toDto(saved);
    }
}